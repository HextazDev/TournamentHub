-- Migration : Mutations multi-tables atomiques par RPC (#157)
-- 1. `create_team_with_members` (REG-06) : revérifie l'ouverture des inscriptions sous verrou (AUTO-02) puis crée une équipe
--    et ses membres dans une transaction unique (zéro équipe orpheline).
-- 2. `purge_absent_teams` (AUTO-03 / LCH-04) : supprime atomiquement les équipes non check-in absentes de `phase_teams`.
-- 3. `regenerate_round_robin_groups` (RR-01) : valide le contrat du payload (types, UUID, doublons), l'appartenance à la phase
--    et l'absence de match commencé (SCR-09) AVANT toute suppression, puis régénère groupes, `phase_teams` et `matches` atomiquement.

-- 1. REG-06 : Création atomique d'une équipe et de son roster (Discord)
CREATE OR REPLACE FUNCTION public.create_team_with_members(
  p_tournament_id UUID,
  p_name VARCHAR(32),
  p_captain_discord_id VARCHAR(50),
  p_is_checked_in BOOLEAN DEFAULT FALSE,
  p_members JSONB DEFAULT '[]'::jsonb
)
RETURNS SETOF public.teams
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_team public.teams;
  v_trimmed_name VARCHAR(32);
  v_trimmed_captain VARCHAR(50);
  v_tournament public.tournaments;
  v_start TIMESTAMPTZ;
BEGIN
  -- AUTO-02 : FOR SHARE bloque une fermeture concurrente (UPDATE du tournoi) sans sérialiser les inscriptions entre elles.
  SELECT t.* INTO v_tournament
  FROM public.tournaments AS t
  WHERE t.id = p_tournament_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tournament % not found', p_tournament_id USING ERRCODE = 'P0002';
  END IF;

  -- Miroir SQL de isTournamentRegistrationOpen (@hub/shared) : fail-closed.
  v_start := COALESCE(v_tournament.start_at, v_tournament.start_date);
  IF v_tournament.status NOT IN ('DRAFT', 'REGISTRATION')
     OR v_tournament.is_registration_open IS NOT TRUE
     OR (
       COALESCE(v_tournament.automation_settings->>'registration_mode', 'AUTO') <> 'MANUAL'
       AND (
         (v_tournament.checkin_start_at IS NOT NULL AND now() >= v_tournament.checkin_start_at)
         OR (v_start IS NOT NULL AND now() >= v_start)
       )
     ) THEN
    RAISE EXCEPTION 'REGISTRATION_CLOSED' USING ERRCODE = 'P0001';
  END IF;

  v_trimmed_name := btrim(COALESCE(p_name, ''));
  IF length(v_trimmed_name) = 0 THEN
    RAISE EXCEPTION 'Team name must be non-empty' USING ERRCODE = '22023';
  END IF;

  v_trimmed_captain := btrim(COALESCE(p_captain_discord_id, ''));
  IF length(v_trimmed_captain) = 0 THEN
    RAISE EXCEPTION 'Captain Discord ID must be non-empty' USING ERRCODE = '22023';
  END IF;

  IF p_members IS NULL OR jsonb_typeof(p_members) <> 'array' OR jsonb_array_length(p_members) = 0 THEN
    RAISE EXCEPTION 'Members array must be non-empty' USING ERRCODE = '22023';
  END IF;

  -- Contrat du payload validé avant tout cast : une entrée mal formée lève 22023, jamais 22P02.
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_members) AS elem
    WHERE jsonb_typeof(elem) <> 'object'
       OR jsonb_typeof(elem->'ingame_name') IS DISTINCT FROM 'string'
       OR (elem ? 'is_captain' AND jsonb_typeof(elem->'is_captain') NOT IN ('boolean', 'null'))
       OR (elem ? 'user_id' AND jsonb_typeof(elem->'user_id') NOT IN ('string', 'null'))
       OR (elem ? 'friend_code' AND jsonb_typeof(elem->'friend_code') NOT IN ('string', 'null'))
  ) THEN
    RAISE EXCEPTION 'Invalid member specification' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.teams (tournament_id, name, captain_discord_id, is_checked_in)
  VALUES (
    p_tournament_id,
    v_trimmed_name,
    v_trimmed_captain,
    COALESCE(p_is_checked_in, FALSE)
  )
  RETURNING * INTO v_team;

  INSERT INTO public.team_members (team_id, user_id, ingame_name, friend_code, is_captain)
  SELECT
    v_team.id,
    NULLIF(elem->>'user_id', ''),
    elem->>'ingame_name',
    COALESCE(elem->>'friend_code', ''),
    COALESCE((elem->>'is_captain')::BOOLEAN, FALSE)
  FROM jsonb_array_elements(p_members) AS elem;

  RETURN NEXT v_team;
END;
$$;

REVOKE ALL ON FUNCTION public.create_team_with_members(UUID, VARCHAR, VARCHAR, BOOLEAN, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_team_with_members(UUID, VARCHAR, VARCHAR, BOOLEAN, JSONB) TO service_role;

-- 2. AUTO-03 / LCH-04 : Purge atomique des équipes absentes non placées dans `phase_teams`
CREATE OR REPLACE FUNCTION public.purge_absent_teams(
  p_tournament_id UUID
)
RETURNS TABLE(purged_count INT, skipped_placed_count INT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status tournament_status;
  v_purged INT := 0;
  v_skipped_placed INT := 0;
BEGIN
  SELECT t.status INTO v_status
  FROM public.tournaments AS t
  WHERE t.id = p_tournament_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tournament % not found', p_tournament_id USING ERRCODE = 'P0002';
  END IF;

  -- Ne purge jamais hors phase REGISTRATION (protège contre une course avec launchTournament)
  IF v_status <> 'REGISTRATION' THEN
    RETURN QUERY SELECT 0::INT, 0::INT;
    RETURN;
  END IF;

  SELECT count(*)::INT INTO v_skipped_placed
  FROM public.teams AS t
  WHERE t.tournament_id = p_tournament_id
    AND COALESCE(t.is_checked_in, FALSE) = FALSE
    AND EXISTS (
      SELECT 1 FROM public.phase_teams AS pt WHERE pt.team_id = t.id
    );

  DELETE FROM public.teams AS t
  WHERE t.tournament_id = p_tournament_id
    AND COALESCE(t.is_checked_in, FALSE) = FALSE
    AND NOT EXISTS (
      SELECT 1 FROM public.phase_teams AS pt WHERE pt.team_id = t.id
    );

  GET DIAGNOSTICS v_purged = ROW_COUNT;

  RETURN QUERY SELECT v_purged, v_skipped_placed;
END;
$$;

REVOKE ALL ON FUNCTION public.purge_absent_teams(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_absent_teams(UUID) TO service_role;

-- 3. RR-01 : Validation préalable + régénération atomique des groupes, affectations phase_teams et matchs de poule
CREATE OR REPLACE FUNCTION public.regenerate_round_robin_groups(
  p_phase_id UUID,
  p_groups JSONB,
  p_matches JSONB DEFAULT '[]'::jsonb
)
RETURNS TABLE(group_id UUID, group_name VARCHAR(50), group_index INT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tournament_id UUID;
  v_group_count INT;
  v_phase_team_count INT;
  v_group JSONB;
  v_match JSONB;
  v_group_index INT;
  v_group_name VARCHAR(50);
  v_seen_indexes INT[] := ARRAY[]::INT[];
  v_foreign_count INT;
  v_group_id_map JSONB := '{}'::jsonb;
  v_new_group_id UUID;
  v_match_group_index INT;
  v_team1_id UUID;
  v_team2_id UUID;
  v_uuid_regex CONSTANT TEXT := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_int_regex CONSTANT TEXT := '^-?[0-9]{1,9}$';
BEGIN
  SELECT p.tournament_id INTO v_tournament_id
  FROM public.phases AS p
  WHERE p.id = p_phase_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Phase % not found', p_phase_id USING ERRCODE = 'P0002';
  END IF;

  IF p_groups IS NULL OR jsonb_typeof(p_groups) <> 'array' OR jsonb_array_length(p_groups) = 0 THEN
    RAISE EXCEPTION 'Groups array must be non-empty' USING ERRCODE = '22023';
  END IF;

  IF p_matches IS NULL OR jsonb_typeof(p_matches) <> 'array' THEN
    RAISE EXCEPTION 'Matches payload must be a JSON array' USING ERRCODE = '22023';
  END IF;

  -- SCR-09 (défense en profondeur) : jamais de régénération une fois un match réel commencé (même à 0-0).
  IF EXISTS (
    SELECT 1
    FROM public.matches AS m
    WHERE m.phase_id = p_phase_id
      AND m.team1_id IS NOT NULL
      AND m.team2_id IS NOT NULL
      AND (COALESCE(m.status, 'PENDING') <> 'PENDING' OR COALESCE(m.team1_score, 0) > 0 OR COALESCE(m.team2_score, 0) > 0)
  ) THEN
    RAISE EXCEPTION 'Cannot regenerate groups: some matches have already started.' USING ERRCODE = 'P0001';
  END IF;

  v_group_count := jsonb_array_length(p_groups);

  SELECT count(*)::INT INTO v_phase_team_count
  FROM public.phase_teams AS pt
  WHERE pt.phase_id = p_phase_id;

  IF v_phase_team_count < v_group_count THEN
    RAISE EXCEPTION 'Cannot create % groups with only % teams. Reduce the number of groups or add more teams.', v_group_count, v_phase_team_count
      USING ERRCODE = 'P0001';
  END IF;

  -- Valider chaque groupe et l'appartenance de toutes ses équipes à la phase AVANT toute suppression
  FOR v_group IN SELECT value FROM jsonb_array_elements(p_groups) LOOP
    IF jsonb_typeof(v_group) <> 'object'
       OR jsonb_typeof(v_group->'index') IS DISTINCT FROM 'number'
       OR (v_group->>'index') !~ v_int_regex
       OR jsonb_typeof(v_group->'name') IS DISTINCT FROM 'string'
       OR jsonb_typeof(v_group->'team_ids') IS DISTINCT FROM 'array'
       OR EXISTS (
         SELECT 1
         FROM jsonb_array_elements(v_group->'team_ids') AS tid
         WHERE jsonb_typeof(tid) <> 'string' OR (tid #>> '{}') !~ v_uuid_regex
       ) THEN
      RAISE EXCEPTION 'Invalid group specification' USING ERRCODE = '22023';
    END IF;

    v_group_index := (v_group->>'index')::INT;
    v_group_name := btrim(COALESCE(v_group->>'name', ''));

    IF v_group_index IS NULL OR v_group_index < 1 OR v_group_index = ANY(v_seen_indexes) THEN
      RAISE EXCEPTION 'Invalid or duplicate group index %', v_group_index USING ERRCODE = '22023';
    END IF;

    IF length(v_group_name) = 0 THEN
      RAISE EXCEPTION 'Group name must be non-empty' USING ERRCODE = '22023';
    END IF;

    v_seen_indexes := array_append(v_seen_indexes, v_group_index);

    SELECT count(*)::INT INTO v_foreign_count
    FROM jsonb_array_elements_text(v_group->'team_ids') AS tid
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.phase_teams AS pt
      WHERE pt.phase_id = p_phase_id
        AND pt.team_id = tid::UUID
    );

    IF v_foreign_count > 0 THEN
      RAISE EXCEPTION 'One or more teams do not belong to phase %', p_phase_id USING ERRCODE = 'P0001';
    END IF;
  END LOOP;

  -- Une équipe appartient à un seul groupe : aucun doublon intra- ou inter-groupes.
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_groups) AS g, jsonb_array_elements_text(g->'team_ids') AS tid
    GROUP BY tid::UUID
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'A team cannot be assigned to more than one group' USING ERRCODE = '22023';
  END IF;

  -- Valider chaque match AVANT toute suppression
  FOR v_match IN SELECT value FROM jsonb_array_elements(p_matches) LOOP
    IF jsonb_typeof(v_match) <> 'object'
       OR jsonb_typeof(v_match->'group_index') IS DISTINCT FROM 'number'
       OR (v_match->>'group_index') !~ v_int_regex
       OR jsonb_typeof(v_match->'team1_id') IS DISTINCT FROM 'string'
       OR (v_match->>'team1_id') !~ v_uuid_regex
       OR (v_match ? 'team2_id' AND jsonb_typeof(v_match->'team2_id') <> 'null'
           AND (jsonb_typeof(v_match->'team2_id') <> 'string' OR (v_match->>'team2_id') !~ v_uuid_regex))
       OR jsonb_typeof(v_match->'round_number') IS DISTINCT FROM 'number'
       OR (v_match->>'round_number') !~ v_int_regex
       OR jsonb_typeof(v_match->'match_number') IS DISTINCT FROM 'number'
       OR (v_match->>'match_number') !~ v_int_regex
       OR (v_match ? 'status' AND (v_match->>'status') NOT IN ('PENDING', 'COMPLETED'))
       OR (v_match ? 'team1_score' AND (jsonb_typeof(v_match->'team1_score') <> 'number' OR (v_match->>'team1_score') !~ v_int_regex))
       OR (v_match ? 'team2_score' AND (jsonb_typeof(v_match->'team2_score') <> 'number' OR (v_match->>'team2_score') !~ v_int_regex)) THEN
      RAISE EXCEPTION 'Invalid match specification' USING ERRCODE = '22023';
    END IF;

    v_match_group_index := (v_match->>'group_index')::INT;
    IF v_match_group_index IS NULL OR NOT (v_match_group_index = ANY(v_seen_indexes)) THEN
      RAISE EXCEPTION 'Match references unknown group index %', v_match_group_index USING ERRCODE = '22023';
    END IF;

    v_team1_id := NULLIF(v_match->>'team1_id', '')::UUID;
    v_team2_id := NULLIF(v_match->>'team2_id', '')::UUID;

    IF v_team1_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.phase_teams AS pt WHERE pt.phase_id = p_phase_id AND pt.team_id = v_team1_id
    ) THEN
      RAISE EXCEPTION 'Match team1 does not belong to phase %', p_phase_id USING ERRCODE = 'P0001';
    END IF;

    IF v_team2_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.phase_teams AS pt WHERE pt.phase_id = p_phase_id AND pt.team_id = v_team2_id
    ) THEN
      RAISE EXCEPTION 'Match team2 does not belong to phase %', p_phase_id USING ERRCODE = 'P0001';
    END IF;
  END LOOP;

  -- Toutes les préconditions sont validées : remplacement atomique
  DELETE FROM public.matches AS m WHERE m.phase_id = p_phase_id;
  UPDATE public.phase_teams AS pt SET group_id = NULL, group_name = NULL WHERE pt.phase_id = p_phase_id;
  DELETE FROM public.groups AS g WHERE g.phase_id = p_phase_id;

  FOR v_group IN SELECT value FROM jsonb_array_elements(p_groups) LOOP
    v_group_index := (v_group->>'index')::INT;
    v_group_name := btrim(v_group->>'name');

    INSERT INTO public.groups (phase_id, name)
    VALUES (p_phase_id, v_group_name)
    RETURNING public.groups.id INTO v_new_group_id;

    v_group_id_map := v_group_id_map || jsonb_build_object(v_group_index::TEXT, v_new_group_id::TEXT);

    UPDATE public.phase_teams AS pt
    SET group_id = v_new_group_id, group_name = v_group_name
    WHERE pt.phase_id = p_phase_id
      AND pt.team_id IN (
        SELECT tid::UUID FROM jsonb_array_elements_text(v_group->'team_ids') AS tid
      );

    RETURN QUERY SELECT v_new_group_id, v_group_name, v_group_index;
  END LOOP;

  IF jsonb_array_length(p_matches) > 0 THEN
    INSERT INTO public.matches (
      phase_id,
      group_id,
      team1_id,
      team2_id,
      round_number,
      match_number,
      status,
      team1_score,
      team2_score
    )
    SELECT
      p_phase_id,
      (v_group_id_map->>(elem->>'group_index'))::UUID,
      (elem->>'team1_id')::UUID,
      NULLIF(elem->>'team2_id', '')::UUID,
      (elem->>'round_number')::INT,
      (elem->>'match_number')::INT,
      COALESCE(NULLIF(elem->>'status', ''), 'PENDING'),
      COALESCE((elem->>'team1_score')::INT, 0),
      COALESCE((elem->>'team2_score')::INT, 0)
    FROM jsonb_array_elements(p_matches) AS elem;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.regenerate_round_robin_groups(UUID, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.regenerate_round_robin_groups(UUID, JSONB, JSONB) TO service_role;
