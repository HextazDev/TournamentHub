import { supabase } from "../lib/supabase";
import { DomainError } from "../utils/serverError";
import { isCheckinWindowOpen } from "../utils/manualTeamCheckin";
import { IntegrationBus } from "./IntegrationBus";
import type { PlayerCaller } from "./PlayerCaller";
import { verifyTeamRosterForCheckin } from "./RosterCheckinService";

/** POST /api/player/tournaments/:tournamentId/checkin : check-in autonome du capitaine (SEC-30 / INT-02, fenêtre ARC-01 / AUTO-03). */
export async function checkInTeam({ callerId, discordClient }: PlayerCaller, tournamentId: string) {
  const { data: tournament, error: tourneyErr } = await supabase
    .from("tournaments")
    .select("*")
    .eq("id", tournamentId)
    .maybeSingle();
  if (tourneyErr) throw tourneyErr;
  if (!tournament) throw new DomainError(404, "Tournament not found");

  // ARC-01 / AUTO-03: Validation stricte de la fenêtre de check-in (parité Web & Discord)
  const windowCheck = isCheckinWindowOpen(tournament);

  if (!windowCheck.open) {
    if (windowCheck.reason === "DISABLED") {
      throw new DomainError(400, "Le check-in est désactivé pour ce tournoi.", { code: "CHECKIN_DISABLED" });
    }
    if (windowCheck.reason === "MANUAL_ONLY") {
      throw new DomainError(400, "Le check-in est contrôlé manuellement par les organisateurs pour ce tournoi.", { code: "CHECKIN_MANUAL_ONLY" });
    }
    if (windowCheck.reason === "NOT_STARTED") {
      throw new DomainError(400, "La fenêtre de check-in n'est pas encore ouverte.", { code: "CHECKIN_NOT_STARTED" });
    }
    if (windowCheck.reason === "ENDED") {
      throw new DomainError(400, "La fenêtre de check-in est terminée.", { code: "CHECKIN_ENDED" });
    }
    throw new DomainError(400, "Le check-in n'est pas ouvert pour ce tournoi.", { code: "CHECKIN_NOT_OPEN" });
  }

  // SEC-30 : seul le capitaine inscrit pour ce tournoi peut valider son check-in
  const { data: team, error: teamErr } = await supabase
    .from("teams")
    .select("*")
    .eq("tournament_id", tournamentId)
    .eq("captain_discord_id", callerId)
    .maybeSingle();
  if (teamErr) throw teamErr;
  if (!team) {
    throw new DomainError(403, "Seul le capitaine d'une équipe inscrite peut effectuer le check-in.", { code: "NOT_CAPTAIN" });
  }

  // CHK-06 (#20) : en mode TEAM avec taille minimale définie, bloquer le check-in si l'effectif est incomplet (remplaçants autorisés au-delà).
  const rosterCheck = await verifyTeamRosterForCheckin(tournament, team.id);
  if (!rosterCheck.ok) {
    throw new DomainError(400, `Effectif incomplet : ${rosterCheck.current}/${rosterCheck.required} joueurs minimum requis pour le check-in.`, { code: "ROSTER_TOO_SMALL", required: rosterCheck.required, current: rosterCheck.current });
  }

  const { error: updateErr } = await supabase
    .from("teams")
    .update({ is_checked_in: true, updated_at: new Date().toISOString() })
    .eq("id", team.id);
  if (updateErr) throw updateErr;

  const integrationWarnings =
    tournament.organization_id !== null
      ? await IntegrationBus.emit("onCheckinCompleted", {
          organizationId: tournament.organization_id,
          tournamentId,
          teamId: team.id,
          ...(discordClient ? { discordClient } : {}),
        })
      : [];

  return { ...team, is_checked_in: true, integrationWarnings };
}
