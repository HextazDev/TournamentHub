import type { Client, TextChannel } from "discord.js";
import { supabase } from "../lib/supabase";
import { LeaderboardService } from "./LeaderboardService";
import { SwissGeneratorService } from "./SwissGeneratorService";
import { LifecycleService } from "./LifecycleService";
import { MatchAnnouncementService, type MatchChannelRef } from "./MatchAnnouncementService";
import { logger } from "../utils/logger";
import {
  BRACKET_PROGRESSED,
  BRACKET_PROGRESSION_FAILED,
  STANDINGS_RECALC_FAILED,
  isFinishedMatchStatus,
  readTournamentAutomationSettings,
  type PhaseSettings,
  type ProgressionOutcome,
} from "@hub/shared";
import { resolveActiveDiscordGuild } from "../utils/tenant";
import { DomainError } from "../utils/serverError";
import { assignTeamToNextMatch } from "./BracketSlotAssigner";
import { announceNextSwissRound, announceSwissFinalStandings } from "./SwissRoundAnnouncer";


interface ProgressPhaseRow {
  id?: string;
  name?: string | null;
  format?: string | null;
  tournament_id?: string | null;
  discord_channel_id?: string | null;
  settings?: PhaseSettings | null;
}

/** Match terminé dont les équipes doivent être propagées (bracket) ou dont la ronde est à clore (Suisse). */
export interface ProgressMatchRef extends MatchChannelRef {
  id: string;
  status?: string | null;
  round_number?: number | null;
  match_number?: number | null;
  next_match_winner_id?: string | null;
  next_match_loser_id?: string | null;
}

interface ProgressOptions {
  expectedGuildId?: string | null;
  manualAdvance?: boolean;
  preloadedPhase?: ProgressPhaseRow;
}

/**
 * Progression des phases après un score : placement des équipes au match suivant (bracket),
 * génération et annonce de la ronde suisse suivante, avancement manuel (`POST /phases/:id/advance`).
 */
export class PhaseAdvancementService {
  public static async advancePhase(
    phaseId: string,
    options: { expectedGuildId?: string | null; discordClient?: Client } = {},
  ): Promise<{
    message: string;
    advancedCount: number;
    nextRoundGenerated: boolean;
    nextRound?: number;
  }> {
    const { data: phase, error: phaseErr } = await supabase
      .from("phases")
      .select("id, tournament_id, format, name, settings, discord_channel_id")
      .eq("id", phaseId)
      .maybeSingle();
    if (phaseErr) throw phaseErr;
    if (!phase) {
      throw new DomainError(404, "Phase not found");
    }

    const typedPhase = phase as ProgressPhaseRow & { id: string; tournament_id: string };

    if (typedPhase.format === "ROUND_ROBIN") {
      throw new DomainError(400, "L'avancement manuel n'est pas applicable aux phases de poules.", {
        code: "ADVANCE_NOT_APPLICABLE",
      });
    }

    const { data: tournament, error: tourneyErr } = await supabase
      .from("tournaments")
      .select("status")
      .eq("id", typedPhase.tournament_id)
      .maybeSingle();
    if (tourneyErr) throw tourneyErr;
    if (!tournament || (tournament as { status?: string | null }).status !== "ACTIVE") {
      throw new DomainError(400, "Le tournoi n'est pas actif.", { code: "TOURNAMENT_NOT_ACTIVE" });
    }

    const { data: matchRows, error: matchesErr } = await supabase
      .from("matches")
      .select(
        "id, phase_id, round_number, match_number, status, team1_id, team2_id, team1_score, team2_score, next_match_winner_id, next_match_loser_id, discord_channel_id, group_id",
      )
      .eq("phase_id", phaseId);
    if (matchesErr) throw matchesErr;

    interface AdvanceMatchRow {
      id: string;
      phase_id: string | null;
      round_number: number | null;
      match_number: number | null;
      status: string;
      team1_id: string | null;
      team2_id: string | null;
      team1_score: number | null;
      team2_score: number | null;
      next_match_winner_id: string | null;
      next_match_loser_id: string | null;
      discord_channel_id?: string | null;
      group_id?: string | null;
    }

    const matches = (matchRows ?? []) as AdvanceMatchRow[];
    if (matches.length === 0) {
      throw new DomainError(400, "Aucun match n'existe dans cette phase.", { code: "NO_MATCHES" });
    }

    const progressOpts = {
      ...(options.expectedGuildId !== undefined ? { expectedGuildId: options.expectedGuildId } : {}),
      manualAdvance: true,
      preloadedPhase: typedPhase,
    };

    if (typedPhase.format === "SWISS") {
      const currentRound = Math.max(...matches.map((m) => m.round_number ?? 0));
      const currentRoundMatches = matches.filter((m) => (m.round_number ?? 0) === currentRound);
      if (currentRound <= 0 || !currentRoundMatches.every((m) => isFinishedMatchStatus(m.status))) {
        throw new DomainError(400, "La ronde suisse en cours n'est pas encore terminée.", {
          code: "ROUND_NOT_FINISHED",
        });
      }

      const maxRounds = typedPhase.settings?.swiss_rounds_count || 3;
      if (currentRound >= maxRounds) {
        throw new DomainError(400, "Toutes les rondes suisses ont déjà été jouées.", {
          code: "SWISS_COMPLETED",
        });
      }

      const sampleMatch = currentRoundMatches[0];
      if (!sampleMatch) {
        throw new DomainError(400, "Aucun match dans la ronde courante.", { code: "NO_MATCHES" });
      }

      const progressRes = await this.executeProgressTeams(
        sampleMatch,
        undefined,
        null,
        null,
        options.discordClient,
        progressOpts,
      );

      if (!progressRes.nextRoundGenerated) {
        return {
          message: "Aucune nouvelle ronde suisse à générer.",
          advancedCount: 0,
          nextRoundGenerated: false,
        };
      }

      return {
        message: "Ronde suisse suivante générée avec succès.",
        advancedCount: 1,
        nextRoundGenerated: true,
        nextRound: currentRound + 1,
      };
    }

    // SINGLE_ELIM / DOUBLE_ELIM : avancer de manière idempotente tous les matchs terminés non encore propagés.
    const matchById = new Map(matches.map((m) => [m.id, { ...m }]));
    const needsSlot = (targetId: string | null, teamId: string): boolean => {
      if (!targetId) return false;
      const target = matchById.get(targetId);
      if (!target) return false;
      if (target.team1_id === teamId || target.team2_id === teamId) return false;
      return !target.team1_id || !target.team2_id;
    };
    const trackAssigned = (targetId: string | null, teamId: string) => {
      if (!targetId) return;
      const target = matchById.get(targetId);
      if (!target || target.team1_id === teamId || target.team2_id === teamId) return;
      if (!target.team1_id) target.team1_id = teamId;
      else if (!target.team2_id) target.team2_id = teamId;
    };

    let advancedCount = 0;
    const sortedMatches = [...matches].sort(
      (a, b) => (a.round_number ?? 0) - (b.round_number ?? 0) || (a.match_number ?? 0) - (b.match_number ?? 0),
    );

    for (const match of sortedMatches) {
      if (match.status !== "COMPLETED" && match.status !== "FF") continue;
      if (!match.team1_id || !match.team2_id) continue;
      const s1 = match.team1_score ?? 0;
      const s2 = match.team2_score ?? 0;
      if (s1 === s2) continue;

      const winnerId = s1 > s2 ? match.team1_id : match.team2_id;
      const loserId = s1 > s2 ? match.team2_id : match.team1_id;

      const advanceWinner = needsSlot(match.next_match_winner_id, winnerId);
      const advanceLoser = needsSlot(match.next_match_loser_id, loserId);
      if (!advanceWinner && !advanceLoser) continue;

      const progressRes = await this.executeProgressTeams(
        match,
        undefined,
        winnerId,
        loserId,
        options.discordClient,
        progressOpts,
      );
      if (progressRes.assignedCount > 0) {
        if (advanceWinner) trackAssigned(match.next_match_winner_id, winnerId);
        if (advanceLoser) trackAssigned(match.next_match_loser_id, loserId);
        advancedCount += 1;
      }
    }

    return {
      message: "Avancement manuel effectué.",
      advancedCount,
      nextRoundGenerated: false,
    };
  }

  public static async progressTeams(
    match: ProgressMatchRef,
    channel: TextChannel | undefined,
    winnerId: string | null,
    loserId: string | null,
    discordClient?: Client,
    options: ProgressOptions = {},
  ): Promise<void> {
    await this.executeProgressTeams(match, channel, winnerId, loserId, discordClient, options);
  }

  /**
   * SCR-07 (#179) : progression exécutée APRÈS la persistance d'un score (force-score, report-score, bouton Discord).
   * Le score étant déjà enregistré, un échec (RPC `assign_team_to_match`, génération suisse…) ne doit ni lever
   * ni être passé sous silence : il est journalisé, les TO sont alertés dans le salon du match (SEC-26 : jamais si
   * l'intégration est coupée) et l'appelant reçoit `BRACKET_PROGRESSION_FAILED` pour avertir l'utilisateur.
   * Re-forcer le score rejoue la progression sans doublon (RPC idempotente, SWS-06).
   */
  public static async progressAfterScore(
    match: ProgressMatchRef,
    channel: TextChannel | undefined,
    winnerId: string | null,
    loserId: string | null,
    discordClient?: Client,
    options: ProgressOptions = {},
  ): Promise<ProgressionOutcome> {
    try {
      await this.progressTeams(match, channel, winnerId, loserId, discordClient, options);
      return BRACKET_PROGRESSED;
    } catch (error: unknown) {
      logger.error(`[PhaseAdvancementService] Score du match ${match.id} enregistré mais progression du bracket en échec :`, error);
      await MatchAnnouncementService.announceProgressionFailure(match, channel, discordClient, options.expectedGuildId).catch((err: unknown) => {
        logger.warn(`[PhaseAdvancementService] Échec de l'alerte TO de progression bloquée pour le match ${match.id}:`, err);
      });
      return BRACKET_PROGRESSION_FAILED;
    }
  }

  private static async executeProgressTeams(
    match: ProgressMatchRef,
    channel: TextChannel | undefined,
    winnerId: string | null,
    loserId: string | null,
    discordClient?: Client,
    options: ProgressOptions = {},
  ): Promise<{ assignedCount: number; nextRoundGenerated: boolean }> {
    const client = discordClient || channel?.client;
    let phase: ProgressPhaseRow | null = options.preloadedPhase ?? null;

    if (!phase && match.phase_id) {
      const { data: phaseData } = await supabase
        .from("phases")
        .select("*")
        .eq("id", match.phase_id)
        .single();
      phase = (phaseData as ProgressPhaseRow | null) ?? null;
    }

    let tournamentLoaded = false;
    let cachedTournament: { organization_id?: string | null; checkin_mode?: string | null; automation_settings?: unknown } | null = null;
    const getTournamentRow = async () => {
      if (tournamentLoaded) return cachedTournament;
      tournamentLoaded = true;
      if (!phase?.tournament_id) return null;
      const { data: tournament } = await supabase
        .from("tournaments")
        .select("organization_id, checkin_mode, automation_settings")
        .eq("id", phase.tournament_id)
        .single();
      cachedTournament = (tournament as typeof cachedTournament) ?? null;
      return cachedTournament;
    };

    const isAutoProgressionAllowed = async (): Promise<boolean> => {
      if (options.manualAdvance) return true;
      const tournament = await getTournamentRow();
      if (!tournament) return true;
      return readTournamentAutomationSettings(tournament).bracket_progression !== "MANUAL";
    };

    let resolvedGuildId: string | null | undefined = options.expectedGuildId;
    const getExpectedGuildId = async (): Promise<string | null> => {
      if (resolvedGuildId !== undefined) return resolvedGuildId;
      const tournament = await getTournamentRow();
      resolvedGuildId = tournament ? await resolveActiveDiscordGuild(tournament.organization_id) : null;
      return resolvedGuildId;
    };

    // AUD-SEC-01 & AUD-PRF-01 : résolution paresseuse (uniquement si un message Discord est réellement à envoyer)
    // et toujours bornée par expectedGuildId (fail-closed, jamais de fuite cross-serveur).
    let channelResolved = Boolean(channel);
    let cachedChannel: TextChannel | undefined = channel;
    const getTargetChannel = async (): Promise<TextChannel | undefined> => {
      if (channelResolved) return cachedChannel;
      channelResolved = true;
      if (!client) return undefined;
      const expectedGuildId = await getExpectedGuildId();
      if (!expectedGuildId) return undefined;
      cachedChannel = await MatchAnnouncementService.resolveMatchChannel(match, client, {
        expectedGuildId,
        ...(typeof phase?.discord_channel_id === "string" ? { phaseChannelId: phase.discord_channel_id } : {}),
      }).catch((err: unknown) => {
        logger.warn(`[PhaseAdvancementService] Impossible de résoudre le salon Discord pour le match ${match.id}:`, err);
        return undefined;
      });
      return cachedChannel;
    };

    // 0. Handle Swiss format auto-progression
    if (match.phase_id && phase && phase.format === "SWISS") {
      // Recalculate Swiss standings to make sure they are up-to-date.
      // LB-10 (#191) : jamais de ronde appariée sur un classement périmé. L'échec (déjà journalisé) lève : après un
      // score, progressAfterScore le transforme en BRACKET_PROGRESSION_FAILED (alerte TO, relance idempotente SWS-06).
      const standings = await LeaderboardService.calculateSwissStandings(match.phase_id);
      if (standings === STANDINGS_RECALC_FAILED) {
        throw new Error(`Swiss standings recalculation failed for phase ${match.phase_id}: next round not generated`);
      }

      // SWS-07 : un match suisse porte toujours sa ronde ; sans elle, la ronde ne peut être ni close ni suivie.
      const currentRound = match.round_number;
      if (typeof currentRound !== "number") {
        logger.warn(`[PhaseAdvancementService] Match suisse ${match.id} sans numéro de ronde : progression ignorée.`);
        return { assignedCount: 0, nextRoundGenerated: false };
      }

      // SCR-08 : la ronde est close quand tous ses matchs sont terminés (COMPLETED, FF ou BYE).
      const { data: roundMatches } = await supabase
        .from("matches")
        .select("status")
        .eq("phase_id", match.phase_id)
        .eq("round_number", currentRound);

      if (roundMatches) {
        const isRoundFinished = roundMatches.every(m => isFinishedMatchStatus(m.status));
        if (isRoundFinished) {
          const maxRounds = phase.settings?.swiss_rounds_count || 3;

          if (currentRound < maxRounds) {
            // AUTO-05 (#21) : en mode bracket_progression = MANUAL, la ronde suivante est déclenchée par un TO (/phases/:id/advance).
            if (!(await isAutoProgressionAllowed())) {
              return { assignedCount: 0, nextRoundGenerated: false };
            }

            // Generate next round
            const nextRound = currentRound + 1;
            const generated = await SwissGeneratorService.generateNextRound(match.phase_id, nextRound);
            // SWS-06 : ronde déjà générée par un autre appel ➜ ni resynchronisation ni annonce en double.
            if (!generated) return { assignedCount: 0, nextRoundGenerated: false };

            // Sync phase channel permissions
            if (client && phase.tournament_id) {
              const activeGuildId = await getExpectedGuildId();
              if (activeGuildId) {
                await LifecycleService.syncPhaseChannels(match.phase_id, activeGuildId, client).catch((err: unknown) => {
                  logger.error(`[PhaseAdvancementService] Échec de synchronisation des salons de phase ${match.phase_id}:`, err);
                });
              }
            }

            // Post round announcement and captain pings in the Swiss channel
            const targetChannel = await getTargetChannel();
            if (targetChannel) {
              await announceNextSwissRound(targetChannel, match.phase_id, currentRound, nextRound);
            }
            return { assignedCount: 0, nextRoundGenerated: true };
          } else {
            // All rounds finished! Announce final Swiss standings even when bracket_progression = MANUAL.
            const targetChannel = await getTargetChannel();
            if (targetChannel) {
              await announceSwissFinalStandings(targetChannel, match.phase_id, phase.name ?? null, maxRounds);
            }
          }
        }
      }
      return { assignedCount: 0, nextRoundGenerated: false }; // Done with Swiss, do not execute normal bracket routing
    }

    if (!winnerId || !loserId) {
      // SCR-06 / AUD-BUG-01 : seuls les brackets à élimination (ou matchs avec auto-routing) requièrent un arbitrage sur égalité.
      // En poules (ROUND_ROBIN), l'égalité est légitime et ne doit jamais déclencher d'alerte @TO.
      const requiresBracketRouting =
        Boolean(match.next_match_winner_id || match.next_match_loser_id) ||
        phase?.format === "SINGLE_ELIM" ||
        phase?.format === "DOUBLE_ELIM";
      if (!requiresBracketRouting) return { assignedCount: 0, nextRoundGenerated: false };

      const targetChannel = await getTargetChannel();
      if (targetChannel) {
        await MatchAnnouncementService.announceDrawMatch(match, targetChannel).catch((err: unknown) => {
          logger.warn(`[PhaseAdvancementService] Échec d'annonce de match nul pour ${match.id}:`, err);
        });
      }
      return { assignedCount: 0, nextRoundGenerated: false };
    }

    // AUTO-05 (#21) : en mode bracket_progression = MANUAL, l'arbitre valide le passage au tour suivant via /phases/:id/advance.
    if (!(await isAutoProgressionAllowed())) {
      return { assignedCount: 0, nextRoundGenerated: false };
    }

    let assignedCount = 0;
    if (match.next_match_winner_id) {
      if (await assignTeamToNextMatch(match.next_match_winner_id, winnerId, getTargetChannel)) {
        assignedCount += 1;
      }
    }
    if (match.next_match_loser_id) {
      if (await assignTeamToNextMatch(match.next_match_loser_id, loserId, getTargetChannel)) {
        assignedCount += 1;
      }
    }
    return { assignedCount, nextRoundGenerated: false };
  }
}
