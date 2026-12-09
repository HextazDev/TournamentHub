-- Migration : Métadonnées compétitives des tournois (#20)
-- Ajoute le mode de participation (TEAM / FFA), la taille minimale d'équipe (optionnelle),
-- la plateforme et le résumé court du format de match, de façon purement additive et rétrocompatible.

ALTER TABLE tournaments
  ADD COLUMN IF NOT EXISTS participation_mode TEXT NOT NULL DEFAULT 'TEAM',
  ADD COLUMN IF NOT EXISTS team_size SMALLINT NULL,
  ADD COLUMN IF NOT EXISTS platform TEXT NOT NULL DEFAULT 'CROSSPLAY',
  ADD COLUMN IF NOT EXISTS match_format_summary VARCHAR(120) NULL;

ALTER TABLE tournaments
  DROP CONSTRAINT IF EXISTS tournaments_participation_mode_check,
  ADD CONSTRAINT tournaments_participation_mode_check
    CHECK (participation_mode IN ('TEAM', 'FFA'));

ALTER TABLE tournaments
  DROP CONSTRAINT IF EXISTS tournaments_team_size_check,
  ADD CONSTRAINT tournaments_team_size_check
    CHECK (team_size IS NULL OR (team_size >= 1 AND team_size <= 20));

ALTER TABLE tournaments
  DROP CONSTRAINT IF EXISTS tournaments_ffa_no_team_size_check,
  ADD CONSTRAINT tournaments_ffa_no_team_size_check
    CHECK (participation_mode <> 'FFA' OR team_size IS NULL);

ALTER TABLE tournaments
  DROP CONSTRAINT IF EXISTS tournaments_platform_check,
  ADD CONSTRAINT tournaments_platform_check
    CHECK (platform IN ('CROSSPLAY', 'PC', 'SWITCH', 'PLAYSTATION', 'XBOX'));

ALTER TABLE tournaments
  DROP CONSTRAINT IF EXISTS tournaments_match_format_summary_check,
  ADD CONSTRAINT tournaments_match_format_summary_check
    CHECK (match_format_summary IS NULL OR length(btrim(match_format_summary)) > 0);
