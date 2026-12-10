-- Migration : Identifiant joueur configurable (opt-in) & édition atomique du roster (#153)
-- 1. Ajoute la configuration opt-in d'identifiant joueur sur `tournaments` (défaut NONE, rétrocompatible).
-- 2. Élargit `team_members.friend_code` à VARCHAR(50) avec valeur par défaut '' (identifiants multi-jeux / optionnels).
-- 3. Ajoute la RPC transactionnelle `replace_team_members` (SEC-07 / REG-12) pour remplacer un roster atomiquement.

ALTER TABLE tournaments
  ADD COLUMN IF NOT EXISTS player_id_type TEXT NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS player_id_label VARCHAR(50) NULL,
  ADD COLUMN IF NOT EXISTS player_id_required BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE tournaments
  DROP CONSTRAINT IF EXISTS tournaments_player_id_type_check,
  ADD CONSTRAINT tournaments_player_id_type_check
    CHECK (player_id_type IN ('NONE', 'SWITCH_FC', 'RIOT_ID', 'EPIC_ID', 'STEAM_ID', 'PSN', 'XBOX_GT', 'CUSTOM'));

ALTER TABLE tournaments
  DROP CONSTRAINT IF EXISTS tournaments_player_id_label_check,
  ADD CONSTRAINT tournaments_player_id_label_check
    CHECK (
      (player_id_type = 'CUSTOM' AND player_id_label IS NOT NULL AND length(btrim(player_id_label)) > 0)
      OR (player_id_type <> 'CUSTOM' AND player_id_label IS NULL)
    );

ALTER TABLE tournaments
  DROP CONSTRAINT IF EXISTS tournaments_player_id_required_check,
  ADD CONSTRAINT tournaments_player_id_required_check
    CHECK (player_id_type <> 'NONE' OR player_id_required = FALSE);

ALTER TABLE team_members
  ALTER COLUMN friend_code TYPE VARCHAR(50),
  ALTER COLUMN friend_code SET DEFAULT '';

CREATE OR REPLACE FUNCTION public.replace_team_members(
  p_team_id UUID,
  p_members JSONB,
  p_invalidate_checkin BOOLEAN DEFAULT FALSE,
  p_team_name VARCHAR(32) DEFAULT NULL
)
RETURNS SETOF public.team_members
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tournament_id UUID;
  v_tournament_status tournament_status;
BEGIN
  -- Verrou exclusif sur l'équipe pour sérialiser les éditions concurrentes (REG-12 / AUD-DAT-01)
  SELECT tournament_id INTO v_tournament_id
  FROM public.teams
  WHERE id = p_team_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Team % not found', p_team_id USING ERRCODE = 'P0002';
  END IF;

  -- Vérification atomique du statut du tournoi sous verrou (bloque l'édition concurrente au lancement)
  SELECT status INTO v_tournament_status
  FROM public.tournaments
  WHERE id = v_tournament_id;

  IF v_tournament_status IS NULL OR v_tournament_status NOT IN ('DRAFT', 'REGISTRATION') THEN
    RAISE EXCEPTION 'Tournament % roster is locked', v_tournament_id USING ERRCODE = 'P0001';
  END IF;

  IF p_members IS NULL OR jsonb_typeof(p_members) <> 'array' OR jsonb_array_length(p_members) = 0 THEN
    RAISE EXCEPTION 'Members array must be non-empty' USING ERRCODE = '22023';
  END IF;

  UPDATE public.teams
  SET
    is_checked_in = CASE WHEN p_invalidate_checkin THEN FALSE ELSE is_checked_in END,
    name = COALESCE(NULLIF(btrim(p_team_name), ''), name),
    updated_at = NOW()
  WHERE id = p_team_id;

  DELETE FROM public.team_members WHERE team_id = p_team_id;

  RETURN QUERY
  INSERT INTO public.team_members (id, team_id, user_id, ingame_name, friend_code, is_captain, created_at)
  SELECT
    COALESCE((elem->>'id')::UUID, gen_random_uuid()),
    p_team_id,
    NULLIF(elem->>'user_id', ''),
    elem->>'ingame_name',
    COALESCE(elem->>'friend_code', ''),
    COALESCE((elem->>'is_captain')::BOOLEAN, FALSE),
    COALESCE((elem->>'created_at')::TIMESTAMPTZ, NOW())
  FROM jsonb_array_elements(p_members) AS elem
  RETURNING *;
END;
$$;

REVOKE ALL ON FUNCTION public.replace_team_members(UUID, JSONB, BOOLEAN, VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.replace_team_members(UUID, JSONB, BOOLEAN, VARCHAR) TO service_role;
