-- Migration : Moteur de configuration granulaire des modes automatique vs manuel (#21)
-- Ajoute la colonne JSONB automation_settings sur tournaments avec défaut 100% Automatique
-- et synchronise les tournois existants configurés en checkin_mode = 'DISABLED' (#15).

ALTER TABLE tournaments
  ADD COLUMN IF NOT EXISTS automation_settings JSONB NOT NULL
  DEFAULT '{"registration_mode":"AUTO","checkin_mode":"REQUIRED_AUTO","score_validation":"CAPTAINS_REPORT","bracket_progression":"AUTO"}'::jsonb;

-- Rétrocompatibilité : un tournoi existant sans check-in reçoit checkin_mode = 'DISABLED' dans automation_settings.
UPDATE tournaments
SET automation_settings = jsonb_set(automation_settings, '{checkin_mode}', '"DISABLED"'::jsonb, true)
WHERE checkin_mode = 'DISABLED'
  AND COALESCE(automation_settings->>'checkin_mode', '') <> 'DISABLED';

ALTER TABLE tournaments
  DROP CONSTRAINT IF EXISTS tournaments_automation_settings_check,
  ADD CONSTRAINT tournaments_automation_settings_check
    CHECK (
      jsonb_typeof(automation_settings) = 'object'
      AND (automation_settings->>'registration_mode') IN ('AUTO', 'MANUAL')
      AND (automation_settings->>'checkin_mode') IN ('REQUIRED_AUTO', 'REQUIRED_MANUAL', 'DISABLED')
      AND (automation_settings->>'score_validation') IN ('CAPTAINS_REPORT', 'TO_APPROVAL_ONLY')
      AND (automation_settings->>'bracket_progression') IN ('AUTO', 'MANUAL')
    );
