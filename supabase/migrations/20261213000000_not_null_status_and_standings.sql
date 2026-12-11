-- Migration : Colonnes de statut et de classement NOT NULL (#187)
-- Le typage généré (#184) a révélé des colonnes nullables (défaut SQL sans NOT NULL) que le code traite comme toujours
-- renseignées. Chaque colonne est d'abord remplie (lignes NULL déjà présentes), puis verrouillée, dans la même transaction.

-- 1. CHK-07 : statut du tournoi (défaut DRAFT).
UPDATE public.tournaments SET status = 'DRAFT' WHERE status IS NULL;
ALTER TABLE public.tournaments ALTER COLUMN status SET NOT NULL;

-- 2. LB-09 / SCR-09 : statut du match (défaut PENDING).
UPDATE public.matches SET status = 'PENDING' WHERE status IS NULL;
ALTER TABLE public.matches ALTER COLUMN status SET NOT NULL;

-- 3. SWS-08 : statistiques de classement (défaut 0).
UPDATE public.phase_teams SET played = 0 WHERE played IS NULL;
UPDATE public.phase_teams SET wins = 0 WHERE wins IS NULL;
UPDATE public.phase_teams SET draws = 0 WHERE draws IS NULL;
UPDATE public.phase_teams SET losses = 0 WHERE losses IS NULL;
UPDATE public.phase_teams SET forfeits = 0 WHERE forfeits IS NULL;
UPDATE public.phase_teams SET score_for = 0 WHERE score_for IS NULL;
UPDATE public.phase_teams SET score_against = 0 WHERE score_against IS NULL;
UPDATE public.phase_teams SET differential = 0 WHERE differential IS NULL;
UPDATE public.phase_teams SET points = 0 WHERE points IS NULL;

ALTER TABLE public.phase_teams
  ALTER COLUMN played SET NOT NULL,
  ALTER COLUMN wins SET NOT NULL,
  ALTER COLUMN draws SET NOT NULL,
  ALTER COLUMN losses SET NOT NULL,
  ALTER COLUMN forfeits SET NOT NULL,
  ALTER COLUMN score_for SET NOT NULL,
  ALTER COLUMN score_against SET NOT NULL,
  ALTER COLUMN differential SET NOT NULL,
  ALTER COLUMN points SET NOT NULL;

-- 4. BRK-09 : seed de placement. Le seul chemin d'écriture (`regenerate_phase_seeding`, via `PUT /api/phases/:id/seeding`)
--    exige déjà un seed non nul. Une équipe sans seed est placée après le plus grand |seed| de sa phase, dans l'ordre
--    d'inscription, ce qui évite toute collision avec `unique_seed_per_phase`.
WITH unseeded AS (
  SELECT
    pt.phase_id,
    pt.team_id,
    row_number() OVER (PARTITION BY pt.phase_id ORDER BY t.created_at, pt.team_id) AS rank_in_phase
  FROM public.phase_teams AS pt
  JOIN public.teams AS t ON t.id = pt.team_id
  WHERE pt.seed IS NULL
),
max_seed AS (
  SELECT pt.phase_id, COALESCE(max(abs(pt.seed)), 0) AS max_abs_seed
  FROM public.phase_teams AS pt
  GROUP BY pt.phase_id
)
UPDATE public.phase_teams AS pt
SET seed = m.max_abs_seed + u.rank_in_phase
FROM unseeded AS u
JOIN max_seed AS m ON m.phase_id = u.phase_id
WHERE pt.phase_id = u.phase_id AND pt.team_id = u.team_id;

ALTER TABLE public.phase_teams ALTER COLUMN seed SET NOT NULL;
