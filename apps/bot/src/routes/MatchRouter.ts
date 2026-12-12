import { Router } from "express";
import { supabase } from "../lib/supabase";
import { PhaseAdvancementService } from "../services/PhaseAdvancementService";
import type { MatchCompletionSource } from "../services/MatchAnnouncementService";
import { LeaderboardService } from "../services/LeaderboardService";
import { IntegrationBus } from "../services/IntegrationBus";
import { getAuthenticatedGuildId, resolveOrganization, verifyMatchOrganization } from "../utils/tenant";
import { BRACKET_PROGRESSION_FAILED, ForceScoreSchema, STANDINGS_RECALC_FAILED, STANDINGS_UPDATED } from "@hub/shared";
import { sendServerError } from "../utils/serverError";
import { requireTournamentScope, tournamentFrom } from "../middleware/auth";

export const matchRouter = Router();

matchRouter.put("/:id/force-score", requireTournamentScope(tournamentFrom.match("id"), { action: "SCORE_MATCH" }), async (req, res) => {
  try {
    const matchId = req.params.id;
    const authGuildId = getAuthenticatedGuildId(req);
    if (!authGuildId || !(await verifyMatchOrganization(matchId, authGuildId))) {
      return res.status(403).json({ error: "Accès refusé : ce match n'appartient pas à votre serveur." });
    }

    // SCR-01 / SCR-10 : corps validé (scores entiers 0-99, statut COMPLETED | FF) avant toute écriture.
    const parsed = ForceScoreSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" });
    }
    const { team1_score, team2_score, status } = parsed.data;

    // SEC-31 : un match dont l'affiche est incomplète (TBD, BYE) ne se score pas.
    const { data: currentMatch, error: currentErr } = await supabase
      .from("matches")
      .select("team1_id, team2_id")
      .eq("id", matchId)
      .maybeSingle();
    if (currentErr) throw currentErr;
    if (!currentMatch) return res.status(404).json({ error: "Match not found" });
    if (!currentMatch.team1_id || !currentMatch.team2_id) {
      return res.status(400).json({ error: "Ce match n'a pas encore ses deux équipes.", code: "MATCH_NOT_READY" });
    }

    // Un forfait (FF) suit la même progression et le même recalcul qu'un COMPLETED ;
    // computeStandings lui applique la sémantique « forfait exclusif » (LB-05, LB-07).
    const { data: updatedMatch, error: updateError } = await supabase
      .from("matches")
      .update({
        team1_score,
        team2_score,
        status
      })
      .eq("id", matchId)
      .select()
      .single();

    if (updateError) throw updateError;
    if (!updatedMatch) return res.status(404).json({ error: "Match not found" });

    // SEC-26 : aucun effet Discord (salon, annonce) quand l'intégration de l'organisation est coupée.
    const org = await resolveOrganization(authGuildId);
    const activeGuildId = org?.discordEnabled ? org.discordGuildId : null;
    const discordClient = activeGuildId ? req.app.locals.discordClient : undefined;

    let winnerId: string | null = null;
    let loserId: string | null = null;
    if (team1_score > team2_score) {
      winnerId = updatedMatch.team1_id;
      loserId = updatedMatch.team2_id;
    } else if (team2_score > team1_score) {
      winnerId = updatedMatch.team2_id;
      loserId = updatedMatch.team1_id;
    }

    // Poules : le classement persisté (phase_teams, embeds Discord) suit le score forcé (LB-06).
    // La Suisse est recalculée par progressTeams. LB-10 (#191) : un recalcul en échec garde l'ancien classement
    // et devient un avertissement additif, le score restant enregistré.
    const standings = updatedMatch.group_id
      ? await LeaderboardService.calculateGroupStandings(updatedMatch.group_id)
      : STANDINGS_UPDATED;

    // DISC-18 (#102) : annoncer d'abord le score arbitré dans le salon de phase/groupe via IntegrationBus (fail-safe).
    const integrationWarnings = org
      ? await IntegrationBus.emit("onMatchCompleted", {
          organizationId: org.id,
          ...(typeof updatedMatch.phase_id === "string" ? { phaseId: updatedMatch.phase_id } : {}),
          matchId,
          ...(activeGuildId ? { guildId: activeGuildId } : {}),
          ...(discordClient ? { discordClient } : {}),
          data: {
            source: "TO_FORCE" satisfies MatchCompletionSource,
            status,
            team1_score,
            team2_score,
            match: updatedMatch,
          },
        })
      : [];

    // SCR-07 (#179) : le score est déjà enregistré ; un échec de progression devient un avertissement additif.
    const progression = await PhaseAdvancementService.progressAfterScore(updatedMatch, undefined, winnerId, loserId, discordClient, {
      expectedGuildId: activeGuildId,
    });

    const progressionFailed = progression === BRACKET_PROGRESSION_FAILED;
    res.status(200).json({
      message: progressionFailed ? "Score forced; bracket progression failed" : "Score forced and bracket updated",
      match: updatedMatch,
      integrationWarnings,
      ...(progressionFailed ? { progressionWarning: BRACKET_PROGRESSION_FAILED } : {}),
      ...(standings === STANDINGS_RECALC_FAILED ? { standingsWarning: STANDINGS_RECALC_FAILED } : {}),
    });
  } catch (error: unknown) {
    sendServerError(res, error, "MatchRouter.forceScore");
  }
});
