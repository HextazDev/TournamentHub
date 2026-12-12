import type { Client } from "discord.js";
import {
  BRACKET_PROGRESSION_FAILED,
  STANDINGS_RECALC_FAILED,
  STANDINGS_UPDATED,
  canPerform,
  readTournamentAutomationSettings,
  type IntegrationWarning,
  type WebReportScoreInput,
} from "@hub/shared";
import { supabase } from "../lib/supabase";
import { DomainError } from "../utils/serverError";
import { resolveActiveDiscordGuild } from "../utils/tenant";
import { IntegrationBus } from "./IntegrationBus";
import { LeaderboardService } from "./LeaderboardService";
import type { MatchCompletionSource } from "./MatchAnnouncementService";
import { resolveMemberAccess } from "./MemberAccessService";
import { UNAVAILABLE_DISCORD_CLIENT } from "../utils/unavailableDiscordClient";
import { PhaseAdvancementService, type ProgressMatchRef } from "./PhaseAdvancementService";
import type { PlayerCaller } from "./PlayerCaller";

// Saisie, validation et contestation des scores sur le Web par les capitaines et le staff (SEC-30 / SEC-31 / SCR-05 / SCR-11 / SCR-12).

type MatchRecord = Record<string, unknown>;
/** Ligne `matches` validée à la frontière de `reportScore` : identifiant et phase garantis. */
type ReportedMatch = MatchRecord & { id: string; phase_id: string };

const isReportedMatch = (row: MatchRecord): row is ReportedMatch =>
  typeof row.id === "string" && typeof row.phase_id === "string";

const stringOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);
const numberOrNull = (value: unknown): number | null => (typeof value === "number" ? value : null);

/** Ligne `matches` brute (`select("*")`) ➜ référence typée attendue par la progression du bracket. */
function toProgressMatchRef(match: ReportedMatch): ProgressMatchRef {
  return {
    id: match.id,
    status: stringOrNull(match.status),
    phase_id: match.phase_id,
    group_id: stringOrNull(match.group_id),
    discord_channel_id: stringOrNull(match.discord_channel_id),
    round_number: numberOrNull(match.round_number),
    match_number: numberOrNull(match.match_number),
    next_match_winner_id: stringOrNull(match.next_match_winner_id),
    next_match_loser_id: stringOrNull(match.next_match_loser_id),
  };
}

/**
 * Résultat des effets d'un match terminé : avertissements d'intégration, `progressionWarning` si la progression
 * a échoué (SCR-07) et `standingsWarning` si le recalcul du classement de poule a échoué (LB-10).
 */
interface CompletionEffects {
  integrationWarnings: IntegrationWarning[];
  progressionWarning?: typeof BRACKET_PROGRESSION_FAILED;
  standingsWarning?: typeof STANDINGS_RECALC_FAILED;
}

/** Effets communs d'un match terminé : classement de poule, annonce Discord fail-safe puis progression. */
async function completeMatch(
  discordClient: Client | undefined,
  organizationId: string | null | undefined,
  match: ReportedMatch,
  team1Score: number,
  team2Score: number,
  source: MatchCompletionSource,
): Promise<CompletionEffects> {
  const team1 = typeof match.team1_id === "string" ? match.team1_id : null;
  const team2 = typeof match.team2_id === "string" ? match.team2_id : null;
  const team1Won = team1Score > team2Score;
  const isDraw = team1Score === team2Score;

  // LB-10 (#191) : un recalcul en échec garde l'ancien classement ; le score reste validé et l'échec est signalé.
  const standings =
    typeof match.group_id === "string" ? await LeaderboardService.calculateGroupStandings(match.group_id) : STANDINGS_UPDATED;

  // SEC-26 : la progression reste 100 % en base quand l'intégration Discord est coupée.
  const activeGuildId = await resolveActiveDiscordGuild(organizationId);
  const activeClient = activeGuildId ? discordClient : undefined;

  const integrationWarnings =
    typeof organizationId === "string"
      ? await IntegrationBus.emit("onMatchCompleted", {
          organizationId,
          phaseId: match.phase_id,
          matchId: match.id,
          ...(activeGuildId ? { guildId: activeGuildId } : {}),
          ...(activeClient ? { discordClient: activeClient } : {}),
          data: {
            source,
            status: "COMPLETED",
            team1_score: team1Score,
            team2_score: team2Score,
            match,
          },
        })
      : [];

  // SCR-07 (#179) : score déjà persisté ➜ un échec de progression est renvoyé en avertissement, jamais en 500.
  const progression = await PhaseAdvancementService.progressAfterScore(
    toProgressMatchRef(match),
    undefined,
    isDraw ? null : team1Won ? team1 : team2,
    isDraw ? null : team1Won ? team2 : team1,
    activeClient,
    { expectedGuildId: activeGuildId },
  );

  return {
    integrationWarnings,
    ...(progression === BRACKET_PROGRESSION_FAILED ? { progressionWarning: BRACKET_PROGRESSION_FAILED } : {}),
    ...(standings === STANDINGS_RECALC_FAILED ? { standingsWarning: STANDINGS_RECALC_FAILED } : {}),
  };
}

/** POST /api/player/matches/:matchId/report-score : capitaine déclarant / adverse ou staff arbitre (SEC-30). */
export async function reportScore({ callerId, discordClient }: PlayerCaller, matchId: string, input: WebReportScoreInput) {
  const { data: matchData, error: matchErr } = await supabase
    .from("matches")
    .select("*")
    .eq("id", matchId)
    .maybeSingle();
  if (matchErr) throw matchErr;
  const row = matchData as MatchRecord | null;
  if (!row || !isReportedMatch(row)) {
    throw new DomainError(404, "Match not found");
  }
  const match = row;

  if (match.status === "COMPLETED" || match.status === "FF" || match.status === "BYE") {
    throw new DomainError(400, "Ce match est déjà terminé.", { code: "MATCH_FINISHED" });
  }

  const { data: phaseData, error: phaseErr } = await supabase
    .from("phases")
    .select("tournament_id, format")
    .eq("id", match.phase_id)
    .maybeSingle();
  if (phaseErr) throw phaseErr;
  const phase = phaseData as { tournament_id?: string; format?: string } | null;
  if (!phase?.tournament_id) {
    throw new DomainError(404, "Phase not found");
  }

  // SEC-02: Contrôle obligatoire que le tournoi est ACTIVE
  const { data: tourney, error: tourneyErr } = await supabase
    .from("tournaments")
    .select("status, organization_id, checkin_mode, automation_settings")
    .eq("id", phase.tournament_id)
    .maybeSingle();
  if (tourneyErr) throw tourneyErr;
  const tObj = tourney as {
    status?: string;
    organization_id?: string | null;
    checkin_mode?: string | null;
    automation_settings?: unknown;
  } | null;
  if (!tObj || tObj.status !== "ACTIVE") {
    throw new DomainError(400, "Le tournoi n'est pas actif.", { code: "TOURNAMENT_NOT_ACTIVE" });
  }
  const automation = readTournamentAutomationSettings(tObj);

  // SEC-30 : vérifier que l'appelant est capitaine de team1 ou team2, ou staff autorisé (SCORE_MATCH)
  const teamIds = [match.team1_id, match.team2_id].filter((id): id is string => typeof id === "string");
  const teamsRes =
    teamIds.length > 0
      ? await supabase.from("teams").select("id, captain_discord_id").in("id", teamIds)
      : { data: [], error: null };
  if (teamsRes.error) throw teamsRes.error;
  const matchTeams = (teamsRes.data ?? []) as { id: string; captain_discord_id: string }[];
  const callerTeam = matchTeams.find((t) => t.captain_discord_id === callerId);

  let isStaff = false;
  const tenantKey = tObj.organization_id;
  if (tenantKey) {
    const client = discordClient ?? UNAVAILABLE_DISCORD_CLIENT;
    const decision = await resolveMemberAccess(client, tenantKey, callerId);
    if (decision.allowed && canPerform(decision.access, "SCORE_MATCH", phase.tournament_id)) {
      isStaff = true;
    }
  }

  if (!callerTeam && !isStaff) {
    throw new DomainError(403, "Seul un capitaine participant au match ou un membre du staff peut déclarer le score.", { code: "NOT_MATCH_PARTICIPANT" });
  }

  // SEC-31 : un score ne se saisit que sur une affiche complète (ni TBD, ni BYE).
  if (typeof match.team1_id !== "string" || typeof match.team2_id !== "string") {
    throw new DomainError(400, "Ce match n'a pas encore ses deux équipes.", { code: "MATCH_NOT_READY" });
  }

  const { team1_score, team2_score } = input;
  if (
    team1_score === team2_score &&
    (phase.format === "SINGLE_ELIM" || phase.format === "DOUBLE_ELIM")
  ) {
    throw new DomainError(400, "Une égalité n'est pas autorisée en phase à élimination.", { code: "DRAW_NOT_ALLOWED" });
  }

  // 1. Staff arbitre (SCORE_MATCH) : validation directe, y compris pour résoudre une contestation (SEC-31)
  if (isStaff && !callerTeam) {
    const { data: updated, error: updateErr } = await supabase
      .from("matches")
      .update({
        team1_score,
        team2_score,
        status: "COMPLETED",
        reported_by_team_id: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", matchId)
      .in("status", ["PENDING", "IN_PROGRESS", "WAITING_VALIDATION", "CONTESTED"])
      .select();

    if (updateErr) throw updateErr;
    if (!updated || updated.length === 0) {
      throw new DomainError(400, "Ce match est déjà terminé.", { code: "MATCH_FINISHED" });
    }

    const effects = await completeMatch(
      discordClient,
      tObj.organization_id,
      { ...match, team1_score, team2_score, status: "COMPLETED" },
      team1_score,
      team2_score,
      "WEB_STAFF",
    );
    return { message: "Score validé par le staff", match: updated[0], ...effects };
  }

  if (!callerTeam) {
    throw new DomainError(403, "Accès refusé", { code: "NO_RIGHTS" });
  }

  // 2. Capitaine déclarant : passage en WAITING_VALIDATION atomique si PENDING / IN_PROGRESS
  if (match.status === "PENDING" || match.status === "IN_PROGRESS") {
    const { data: updated, error: updateErr } = await supabase
      .from("matches")
      .update({
        team1_score,
        team2_score,
        status: "WAITING_VALIDATION",
        reported_by_team_id: callerTeam.id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", matchId)
      .in("status", ["PENDING", "IN_PROGRESS"])
      .select();

    if (updateErr) throw updateErr;
    if (!updated || updated.length === 0) {
      throw new DomainError(400, "Ce match est déjà en cours de validation ou terminé.", { code: "MATCH_ALREADY_REPORTED" });
    }

    return {
      message:
        automation.score_validation === "TO_APPROVAL_ONLY"
          ? "Score soumis, en attente de validation par un arbitre / TO."
          : "Score soumis, en attente de validation par le capitaine adverse.",
      match: updated[0],
    };
  }

  // 3. Match déjà en WAITING_VALIDATION
  if (match.status === "WAITING_VALIDATION") {
    // AUTO-04 (#21) : en mode TO_APPROVAL_ONLY, les capitaines ne peuvent jamais valider directement le match.
    if (automation.score_validation === "TO_APPROVAL_ONLY") {
      throw new DomainError(403, "La validation des scores est réservée aux arbitres / TO pour ce tournoi.", { code: "TO_APPROVAL_ONLY" });
    }

    // Interdiction de s'auto-valider son propre score
    if (callerTeam.id === match.reported_by_team_id) {
      throw new DomainError(400, "En attente de confirmation par le capitaine adverse.", { code: "AWAITING_OPPONENT" });
    }

    // SCR-11 : le capitaine adverse valide le score enregistré ; tout autre score relève de la contestation.
    if (match.team1_score !== team1_score || match.team2_score !== team2_score) {
      throw new DomainError(409, "Ce score diffère de celui déclaré par l'adversaire : validez-le tel quel ou contestez-le.", { code: "SCORE_MISMATCH" });
    }

    // Transition atomique WAITING_VALIDATION ➜ COMPLETED (SCR-05)
    const { data: updated, error: updateErr } = await supabase
      .from("matches")
      .update({
        status: "COMPLETED",
        updated_at: new Date().toISOString(),
      })
      .eq("id", matchId)
      .eq("status", "WAITING_VALIDATION")
      .select();

    if (updateErr) throw updateErr;
    if (!updated || updated.length === 0) {
      throw new DomainError(400, "Ce match est déjà terminé.", { code: "MATCH_FINISHED" });
    }

    const completedMatch = { ...match, status: "COMPLETED" };
    const effects = await completeMatch(discordClient, tObj.organization_id, completedMatch, team1_score, team2_score, "WEB_CAPTAIN");
    return { message: "Score validé avec succès", match: completedMatch, ...effects };
  }

  // 4. Match contesté : seul le staff peut encore trancher (branche 1).
  if (match.status === "CONTESTED") {
    throw new DomainError(409, "Ce match est contesté : un organisateur doit trancher.", { code: "MATCH_CONTESTED" });
  }

  throw new DomainError(400, "Ce match est déjà terminé.", { code: "MATCH_FINISHED" });
}

/** POST /api/player/matches/:matchId/contest-score : contestation par le capitaine adverse (SCR-12). */
export async function contestScore({ callerId }: Pick<PlayerCaller, "callerId">, matchId: string) {
  const { data: matchData, error: matchErr } = await supabase
    .from("matches")
    .select("id, phase_id, status, team1_id, team2_id, reported_by_team_id")
    .eq("id", matchId)
    .maybeSingle();
  if (matchErr) throw matchErr;
  const match = matchData as {
    phase_id?: string | null;
    status: string;
    team1_id: string | null;
    team2_id: string | null;
    reported_by_team_id: string | null;
  } | null;
  if (!match) throw new DomainError(404, "Match not found");

  // AUTO-04 (#21) : parité Discord/Web — en mode TO_APPROVAL_ONLY, aucun bouton/action capitaine sur un score en attente.
  if (typeof match.phase_id === "string") {
    const { data: phaseData, error: phaseErr } = await supabase
      .from("phases")
      .select("tournament_id")
      .eq("id", match.phase_id)
      .maybeSingle();
    if (phaseErr) throw phaseErr;
    const tournamentId = (phaseData as { tournament_id?: string } | null)?.tournament_id;
    if (tournamentId) {
      const { data: tourneyData, error: tourneyErr } = await supabase
        .from("tournaments")
        .select("checkin_mode, automation_settings")
        .eq("id", tournamentId)
        .maybeSingle();
      if (tourneyErr) throw tourneyErr;
      if (tourneyData && readTournamentAutomationSettings(tourneyData).score_validation === "TO_APPROVAL_ONLY") {
        throw new DomainError(403, "La validation des scores est réservée aux arbitres / TO pour ce tournoi.", { code: "TO_APPROVAL_ONLY" });
      }
    }
  }

  const opponentTeamId = match.team1_id === match.reported_by_team_id ? match.team2_id : match.team1_id;
  const { data: opponent, error: opponentErr } = opponentTeamId
    ? await supabase.from("teams").select("captain_discord_id").eq("id", opponentTeamId).maybeSingle()
    : { data: null, error: null };
  if (opponentErr) throw opponentErr;
  if ((opponent as { captain_discord_id?: string } | null)?.captain_discord_id !== callerId) {
    throw new DomainError(403, "Seul le capitaine adverse peut contester ce score.", { code: "NOT_OPPONENT" });
  }

  const { data: updated, error: updateErr } = await supabase
    .from("matches")
    .update({ status: "CONTESTED", updated_at: new Date().toISOString() })
    .eq("id", matchId)
    .eq("status", "WAITING_VALIDATION")
    .select();
  if (updateErr) throw updateErr;
  if (!updated || updated.length === 0) {
    throw new DomainError(400, "Aucun score en attente de validation sur ce match.", { code: "NOT_WAITING_VALIDATION" });
  }

  return { message: "Score contesté : un organisateur va trancher.", match: updated[0] };
}
