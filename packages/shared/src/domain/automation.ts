import { z } from "zod";
import type { CheckinMode } from "./constants";

// Moteur d'automatisation granulaire par tournoi (tournaments.automation_settings, #21)
export const AUTOMATION_REGISTRATION_MODES = ["AUTO", "MANUAL"] as const;
export const AutomationRegistrationModeSchema = z.enum(AUTOMATION_REGISTRATION_MODES);
export type AutomationRegistrationMode = z.infer<typeof AutomationRegistrationModeSchema>;

export const AUTOMATION_CHECKIN_MODES = ["REQUIRED_AUTO", "REQUIRED_MANUAL", "DISABLED"] as const;
export const AutomationCheckinModeSchema = z.enum(AUTOMATION_CHECKIN_MODES);
export type AutomationCheckinMode = z.infer<typeof AutomationCheckinModeSchema>;

export const AUTOMATION_SCORE_VALIDATION_MODES = ["CAPTAINS_REPORT", "TO_APPROVAL_ONLY"] as const;
export const AutomationScoreValidationSchema = z.enum(AUTOMATION_SCORE_VALIDATION_MODES);
export type AutomationScoreValidation = z.infer<typeof AutomationScoreValidationSchema>;

export const AUTOMATION_BRACKET_PROGRESSION_MODES = ["AUTO", "MANUAL"] as const;
export const AutomationBracketProgressionSchema = z.enum(AUTOMATION_BRACKET_PROGRESSION_MODES);
export type AutomationBracketProgression = z.infer<typeof AutomationBracketProgressionSchema>;

export const TournamentAutomationSettingsSchema = z
  .object({
    registration_mode: AutomationRegistrationModeSchema,
    checkin_mode: AutomationCheckinModeSchema,
    score_validation: AutomationScoreValidationSchema,
    bracket_progression: AutomationBracketProgressionSchema,
  })
  .strict();

export const TournamentAutomationSettingsPatchSchema = TournamentAutomationSettingsSchema.partial().strict();

export type TournamentAutomationSettings = z.infer<typeof TournamentAutomationSettingsSchema>;
export type TournamentAutomationSettingsPatch = z.infer<typeof TournamentAutomationSettingsPatchSchema>;

export const AUTOMATION_PRESET_AUTO: Readonly<TournamentAutomationSettings> = Object.freeze({
  registration_mode: "AUTO",
  checkin_mode: "REQUIRED_AUTO",
  score_validation: "CAPTAINS_REPORT",
  bracket_progression: "AUTO",
});

export const AUTOMATION_PRESET_MANUAL: Readonly<TournamentAutomationSettings> = Object.freeze({
  registration_mode: "MANUAL",
  checkin_mode: "REQUIRED_MANUAL",
  score_validation: "TO_APPROVAL_ONLY",
  bracket_progression: "MANUAL",
});

export const DEFAULT_TOURNAMENT_AUTOMATION_SETTINGS: Readonly<TournamentAutomationSettings> = AUTOMATION_PRESET_AUTO;

export type AutomationPreset = "AUTO" | "MANUAL" | "CUSTOM";

/** Détermine si une configuration d'automatisation correspond à un preset rapide ou personnalisé (#21). */
export function detectAutomationPreset(settings: TournamentAutomationSettings): AutomationPreset {
  if (
    settings.registration_mode === AUTOMATION_PRESET_AUTO.registration_mode &&
    settings.checkin_mode === AUTOMATION_PRESET_AUTO.checkin_mode &&
    settings.score_validation === AUTOMATION_PRESET_AUTO.score_validation &&
    settings.bracket_progression === AUTOMATION_PRESET_AUTO.bracket_progression
  ) {
    return "AUTO";
  }
  if (
    settings.registration_mode === AUTOMATION_PRESET_MANUAL.registration_mode &&
    settings.checkin_mode === AUTOMATION_PRESET_MANUAL.checkin_mode &&
    settings.score_validation === AUTOMATION_PRESET_MANUAL.score_validation &&
    settings.bracket_progression === AUTOMATION_PRESET_MANUAL.bracket_progression
  ) {
    return "MANUAL";
  }
  return "CUSTOM";
}

/**
 * AUTO-01 (#21) : Lecture défensive et rétrocompatible de `tournaments.automation_settings`.
 * Toute clé absente ou invalide retombe sur le preset 100% Automatique, tout en respectant
 * la colonne historique `tournaments.checkin_mode === "DISABLED"` (#15).
 */
export function readTournamentAutomationSettings(tournament: {
  automation_settings?: unknown;
  checkin_mode?: unknown;
}): TournamentAutomationSettings {
  const raw = tournament.automation_settings;
  const record = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const fallbackCheckinMode: AutomationCheckinMode =
    tournament.checkin_mode === "DISABLED" ? "DISABLED" : AUTOMATION_PRESET_AUTO.checkin_mode;

  const reg = AutomationRegistrationModeSchema.safeParse(record.registration_mode);
  const chk = AutomationCheckinModeSchema.safeParse(record.checkin_mode);
  const score = AutomationScoreValidationSchema.safeParse(record.score_validation);
  const bracket = AutomationBracketProgressionSchema.safeParse(record.bracket_progression);

  return {
    registration_mode: reg.success ? reg.data : AUTOMATION_PRESET_AUTO.registration_mode,
    checkin_mode: chk.success ? chk.data : fallbackCheckinMode,
    score_validation: score.success ? score.data : AUTOMATION_PRESET_AUTO.score_validation,
    bracket_progression: bracket.success ? bracket.data : AUTOMATION_PRESET_AUTO.bracket_progression,
  };
}

/** Convertit un mode de check-in granulaire en colonne historique `tournaments.checkin_mode` (#15). */
export function toLegacyCheckinMode(mode: AutomationCheckinMode): CheckinMode {
  return mode === "DISABLED" ? "DISABLED" : "ENABLED";
}

/**
 * AUTO-01 (#21) : Fusionne un patch `automation_settings` et/ou un `checkin_mode` historique,
 * garantissant une synchronisation bidirectionnelle entre les deux colonnes.
 */
export function mergeTournamentAutomationSettings(
  current: { automation_settings?: unknown; checkin_mode?: unknown },
  patch?: TournamentAutomationSettingsPatch,
  legacyCheckinMode?: CheckinMode,
): { automation_settings: TournamentAutomationSettings; checkin_mode: CheckinMode } {
  const base = readTournamentAutomationSettings(current);
  let nextCheckinMode: AutomationCheckinMode = base.checkin_mode;

  if (patch?.checkin_mode !== undefined) {
    nextCheckinMode = patch.checkin_mode;
  } else if (legacyCheckinMode === "DISABLED") {
    nextCheckinMode = "DISABLED";
  } else if (legacyCheckinMode === "ENABLED" && base.checkin_mode === "DISABLED") {
    nextCheckinMode = "REQUIRED_AUTO";
  }

  const nextSettings: TournamentAutomationSettings = {
    registration_mode: patch?.registration_mode ?? base.registration_mode,
    checkin_mode: nextCheckinMode,
    score_validation: patch?.score_validation ?? base.score_validation,
    bracket_progression: patch?.bracket_progression ?? base.bracket_progression,
  };

  return {
    automation_settings: nextSettings,
    checkin_mode: toLegacyCheckinMode(nextSettings.checkin_mode),
  };
}

export interface RegistrationOpenTournament {
  status?: string | null;
  is_registration_open?: boolean | null;
  start_at?: string | null;
  start_date?: string | null;
  checkin_start_at?: string | null;
  checkin_mode?: unknown;
  automation_settings?: unknown;
}

/**
 * AUTO-02 (#21) : Règle canonique unique d'ouverture des inscriptions (Discord, API Web et UI).
 * - Un tournoi hors `DRAFT`/`REGISTRATION` est toujours fermé.
 * - `is_registration_open` doit être explicitement `true` (fail-closed : `false` ou `null` = fermé,
 *   y compris en mode `AUTO` lorsqu'un TO ferme manuellement les inscriptions).
 * - En mode `registration_mode = AUTO`, l'arrivée de `checkin_start_at` ou `start_at`/`start_date`
 *   clôt automatiquement les inscriptions. En `MANUAL`, les dates ne bloquent pas.
 */
export function isTournamentRegistrationOpen(
  tournament: RegistrationOpenTournament,
  now: Date = new Date(),
): boolean {
  if (tournament.status !== "DRAFT" && tournament.status !== "REGISTRATION") {
    return false;
  }
  if (tournament.is_registration_open !== true) {
    return false;
  }
  const automation = readTournamentAutomationSettings(tournament);
  if (automation.registration_mode === "MANUAL") {
    return true;
  }
  const nowMs = now.getTime();
  const checkinStartMs = tournament.checkin_start_at ? new Date(tournament.checkin_start_at).getTime() : Number.NaN;
  if (!Number.isNaN(checkinStartMs) && nowMs >= checkinStartMs) {
    return false;
  }
  const startRaw = tournament.start_at ?? tournament.start_date;
  const startMs = startRaw ? new Date(startRaw).getTime() : Number.NaN;
  if (!Number.isNaN(startMs) && nowMs >= startMs) {
    return false;
  }
  return true;
}
