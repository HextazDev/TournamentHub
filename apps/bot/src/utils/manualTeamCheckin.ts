import { readTournamentAutomationSettings, type Tournament } from "@hub/shared";

export type ManualAddTournament = Pick<Tournament, "status"> & {
  checkin_start_at: string | null;
  checkin_mode?: Tournament["checkin_mode"];
  automation_settings?: Tournament["automation_settings"];
};

const STARTED_STATUSES: ReadonlySet<Tournament["status"]> = new Set(["ACTIVE", "COMPLETED", "ARCHIVED"]);

/**
 * REG-09 / AUTO-03 : état de check-in par défaut d'une équipe ajoutée à la main par un TO.
 * Si checkin_mode === "DISABLED", l'équipe est toujours check-in (#15, #21).
 * En REQUIRED_MANUAL, seule une équipe ajoutée sur tournoi déjà lancé est auto check-in.
 * En REQUIRED_AUTO, check-in si le tournoi est lancé ou si la fenêtre de check-in est ouverte.
 */
export function defaultCheckedInOnManualAdd(tournament: ManualAddTournament, now: Date): boolean {
  const automation = readTournamentAutomationSettings(tournament);
  if (automation.checkin_mode === "DISABLED") return true;
  if (STARTED_STATUSES.has(tournament.status)) return true;
  if (automation.checkin_mode === "REQUIRED_MANUAL") return false;
  if (!tournament.checkin_start_at) return false;
  const checkinStart = new Date(tournament.checkin_start_at).getTime();
  return !Number.isNaN(checkinStart) && now.getTime() >= checkinStart;
}

export type CheckinWindowResult =
  | { open: true }
  | { open: false; reason: "DISABLED" | "MANUAL_ONLY" | "NOT_REGISTRATION" | "NOT_STARTED" | "ENDED" };

/**
 * ARC-01 / AUTO-03: Règle unifiée d'ouverture de la fenêtre de check-in (Discord & Web).
 */
export function isCheckinWindowOpen(
  tournament: {
    status: Tournament["status"] | string;
    checkin_mode?: Tournament["checkin_mode"] | null;
    automation_settings?: unknown;
    checkin_start_at?: string | null;
    checkin_end_at?: string | null;
  },
  now: Date = new Date(),
): CheckinWindowResult {
  const automation = readTournamentAutomationSettings(tournament);
  if (automation.checkin_mode === "DISABLED") {
    return { open: false, reason: "DISABLED" };
  }
  if (automation.checkin_mode === "REQUIRED_MANUAL") {
    return { open: false, reason: "MANUAL_ONLY" };
  }
  if (tournament.status !== "REGISTRATION") {
    return { open: false, reason: "NOT_REGISTRATION" };
  }
  const nowMs = now.getTime();
  if (tournament.checkin_start_at) {
    const startMs = new Date(tournament.checkin_start_at).getTime();
    if (!Number.isNaN(startMs) && nowMs < startMs) {
      return { open: false, reason: "NOT_STARTED" };
    }
  }
  if (tournament.checkin_end_at) {
    const endMs = new Date(tournament.checkin_end_at).getTime();
    if (!Number.isNaN(endMs) && nowMs > endMs) {
      return { open: false, reason: "ENDED" };
    }
  }
  return { open: true };
}
