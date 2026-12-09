import { checkRosterMinimum, getRequiredTeamSize, type ParticipationMode } from "@hub/shared";
import { supabase } from "../lib/supabase";

export type RosterCheckinResult =
  | { ok: true }
  | { ok: false; required: number; current: number };

export interface RosterCheckinTournament {
  participation_mode?: unknown;
  team_size?: unknown;
}

/**
 * CHK-06 (#20) : Source unique (Web & Discord) vérifiant que l'effectif (`team_members`)
 * atteint `team_size` avant d'autoriser le check-in autonome d'une équipe.
 * Court-circuite sans requête SQL en mode `FFA` ou sans taille minimale définie.
 */
export async function verifyTeamRosterForCheckin(
  tournament: RosterCheckinTournament,
  teamId: string,
): Promise<RosterCheckinResult> {
  const participationMode: ParticipationMode = tournament.participation_mode === "FFA" ? "FFA" : "TEAM";
  const teamSize = typeof tournament.team_size === "number" ? tournament.team_size : null;

  if (getRequiredTeamSize({ participation_mode: participationMode, team_size: teamSize }) === null) {
    return { ok: true };
  }

  const { count: memberCount, error: memberCountErr } = await supabase
    .from("team_members")
    .select("id", { count: "exact", head: true })
    .eq("team_id", teamId);

  if (memberCountErr) throw memberCountErr;

  return checkRosterMinimum({ participation_mode: participationMode, team_size: teamSize }, memberCount ?? 0);
}
