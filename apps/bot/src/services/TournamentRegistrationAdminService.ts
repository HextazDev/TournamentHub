import { isTournamentRegistrationOpen, readTournamentAutomationSettings, type TournamentRegistrationActionInput } from "@hub/shared";
import type { Tables } from "../lib/database";
import { supabase } from "../lib/supabase";
import { logger } from "../utils/logger";
import { DomainError } from "../utils/serverError";
import { SchedulerService } from "./SchedulerService";

// Pilotage des inscriptions et du check-in par le TO (#182). L'appelant (TournamentRouter) a déjà vérifié
// que le tournoi appartient à l'organisation authentifiée (SEC-21) ; les intégrations sont notifiées par lui.

type TournamentRow = Tables<"tournaments">;

const STARTED_STATUSES: ReadonlySet<TournamentRow["status"]> = new Set(["ACTIVE", "COMPLETED", "ARCHIVED"]);

/** POST /api/tournaments/:id/registrations : ouvre ou ferme les inscriptions Web (REG-08 / AUTO-02). */
export async function setRegistrationOpen(
  tournamentId: string,
  action: TournamentRegistrationActionInput["action"],
): Promise<void> {
  const { data: tournament, error: fetchError } = await supabase
    .from("tournaments")
    .select("start_at, start_date, checkin_start_at, status, checkin_mode, automation_settings")
    .eq("id", tournamentId)
    .single();
  if (fetchError || !tournament) throw new DomainError(404, "Tournament not found");

  if (STARTED_STATUSES.has(tournament.status)) {
    throw new DomainError(400, "Cannot modify registrations: The tournament has already started or ended.");
  }

  // REG-08 / AUTO-02 : en mode registration_mode = MANUAL, le TO ouvre librement sans blocage sur les dates.
  if (action === "open" && !isTournamentRegistrationOpen({ ...tournament, is_registration_open: true })) {
    throw new DomainError(
      400,
      "Cannot open registrations: The tournament has already reached the check-in phase or has already started.",
    );
  }

  const { error } = await supabase
    .from("tournaments")
    .update({ is_registration_open: action === "open" })
    .eq("id", tournamentId);
  if (error) throw error;
}

/** POST /api/tournaments/:id/checkin/stop : kill switch du check-in automatique (AUTO-03). */
export async function stopCheckin(tournamentId: string): Promise<TournamentRow> {
  const { data: tournament, error: fetchErr } = await supabase
    .from("tournaments")
    .select("*")
    .eq("id", tournamentId)
    .single();
  if (fetchErr || !tournament) throw new DomainError(404, "Tournament not found");

  if (tournament.status !== "REGISTRATION") {
    throw new DomainError(400, "Check-in is not active (status is not REGISTRATION).");
  }

  const automation = readTournamentAutomationSettings(tournament);
  if (automation.checkin_mode !== "REQUIRED_AUTO") {
    throw new DomainError(400, "Check-in kill switch is only available when automatic check-in is enabled.", {
      code: automation.checkin_mode === "DISABLED" ? "CHECKIN_DISABLED" : "CHECKIN_MANUAL_ONLY",
    });
  }

  // Les effets (tâches planifiées, message Discord) ne bloquent jamais la clôture enregistrée en base.
  try {
    SchedulerService.cancelTournamentJobs(tournamentId);
  } catch (schedErr: unknown) {
    logger.error("[TournamentRegistrationAdmin] Failed to cancel scheduled jobs:", schedErr);
  }

  // Sans purge automatique : le TO décide au lancement (LCH-01 / AUTO-03).
  try {
    await SchedulerService.handleCloseCheckin(tournamentId, { purgeAbsent: false });
  } catch (discErr: unknown) {
    logger.error("[TournamentRegistrationAdmin] Failed to update Discord check-in message:", discErr);
  }

  const now = new Date().toISOString();
  const { data: updated, error: updateErr } = await supabase
    .from("tournaments")
    .update({ checkin_end_at: now, updated_at: now })
    .eq("id", tournamentId)
    .select()
    .single();
  if (updateErr || !updated) {
    throw updateErr || new Error("Failed to update tournament");
  }
  return updated;
}
