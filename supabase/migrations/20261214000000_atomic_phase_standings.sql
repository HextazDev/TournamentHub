-- Migration : Écriture atomique du classement d'une phase (#191, LB-10)
-- `update_phase_standings` remplace les N `UPDATE phase_teams` parallèles de `LeaderboardService` : le classement
-- d'une poule ou d'une phase suisse est écrit en tout ou rien. Le contrat du payload (types, UUID, doublons) et
-- l'appartenance de chaque équipe à la phase sont validés AVANT toute écriture ; une seule entrée invalide annule tout.

CREATE OR REPLACE FUNCTION public.update_phase_standings(
  p_phase_id UUID,
  p_standings JSONB
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uuid_regex CONSTANT TEXT := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_stat_keys CONSTANT TEXT[] := ARRAY[
    'played', 'wins', 'draws', 'losses', 'forfeits', 'score_for', 'score_against', 'differential', 'points'
  ];
  v_count INT;
  v_updated INT;
BEGIN
  IF p_standings IS NULL OR jsonb_typeof(p_standings) <> 'array' OR jsonb_array_length(p_standings) = 0 THEN
    RAISE EXCEPTION 'Standings array must be non-empty' USING ERRCODE = '22023';
  END IF;

  -- Contrat du payload validé avant tout cast : une entrée mal formée lève 22023, jamais 22P02.
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_standings) AS elem
    WHERE jsonb_typeof(elem) <> 'object'
       OR jsonb_typeof(elem->'team_id') IS DISTINCT FROM 'string'
       OR (elem->>'team_id') !~ v_uuid_regex
       OR EXISTS (
         SELECT 1
         FROM unnest(v_stat_keys) AS k
         WHERE jsonb_typeof(elem->k) IS DISTINCT FROM 'number'
            OR (elem->>k) !~ '^-?[0-9]{1,9}$'
       )
  ) THEN
    RAISE EXCEPTION 'Invalid standings specification' USING ERRCODE = '22023';
  END IF;

  v_count := jsonb_array_length(p_standings);

  IF (SELECT count(DISTINCT elem->>'team_id') FROM jsonb_array_elements(p_standings) AS elem) <> v_count THEN
    RAISE EXCEPTION 'Duplicate team in standings' USING ERRCODE = '22023';
  END IF;

  -- Cloisonnement : chaque équipe doit déjà appartenir à la phase ; les lignes sont verrouillées jusqu'à la fin.
  PERFORM 1
  FROM public.phase_teams AS pt
  WHERE pt.phase_id = p_phase_id
    AND pt.team_id IN (SELECT (elem->>'team_id')::UUID FROM jsonb_array_elements(p_standings) AS elem)
  FOR UPDATE;

  IF (
    SELECT count(*)
    FROM public.phase_teams AS pt
    WHERE pt.phase_id = p_phase_id
      AND pt.team_id IN (SELECT (elem->>'team_id')::UUID FROM jsonb_array_elements(p_standings) AS elem)
  ) <> v_count THEN
    RAISE EXCEPTION 'Team not in phase %', p_phase_id USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.phase_teams AS pt
  SET played = s.played,
      wins = s.wins,
      draws = s.draws,
      losses = s.losses,
      forfeits = s.forfeits,
      score_for = s.score_for,
      score_against = s.score_against,
      differential = s.differential,
      points = s.points
  FROM jsonb_to_recordset(p_standings) AS s(
    team_id UUID,
    played INT,
    wins INT,
    draws INT,
    losses INT,
    forfeits INT,
    score_for INT,
    score_against INT,
    differential INT,
    points INT
  )
  WHERE pt.phase_id = p_phase_id
    AND pt.team_id = s.team_id;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.update_phase_standings(UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_phase_standings(UUID, JSONB) TO service_role;
