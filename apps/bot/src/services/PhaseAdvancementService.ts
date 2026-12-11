import { type Client, TextChannel, EmbedBuilder } from "discord.js";
import { supabase } from "../lib/supabase";
import { LeaderboardService } from "./LeaderboardService";
import { SwissGeneratorService } from "./SwissGeneratorService";
import { LifecycleService } from "./LifecycleService";
import { MatchAnnouncementService, type MatchChannelRef } from "./MatchAnnouncementService";
import { tBot, getGuildLanguage, getPhaseLanguage } from "../i18n";
import { logger } from "../utils/logger";
import {
  BRACKET_PROGRESSION_FAILED,
  isFinishedMatchStatus,
  isSyntheticDiscordId,
  readTournamentAutomationSettings,
  type PhaseSettings,
  type ProgressionOutcome,
} from "@hub/shared";
import { resolveActiveDiscordGuild, resolveOrganization } from "../utils/tenant";
import { DomainError } from "../utils/serverError";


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

function formatBracketCaptainMention(captainId: string | null | undefined): string {
  if (!captainId || isSyntheticDiscordId(captainId)) return "";
  return ` (<@${captainId}>)`;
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
      return "PROGRESSED";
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
      // Recalculate Swiss standings to make sure they are up-to-date
      await LeaderboardService.calculateSwissStandings(match.phase_id).catch((err: unknown) => {
        logger.error(`[PhaseAdvancementService] Échec du recalcul du classement suisse (phase ${match.phase_id}):`, err);
      });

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
              const lang = await getPhaseLanguage(targetChannel.guildId, match.phase_id);
              const unknownTeam = tBot(lang, 'score.unknownTeam');
              const { data: nextMatches } = await supabase
                .from("matches")
                .select(`
                  id, match_number, status, team1_id, team2_id,
                  teamA:teams!matches_team1_id_fkey(name, captain_discord_id),
                  teamB:teams!matches_team2_id_fkey(name, captain_discord_id)
                `)
                .eq("phase_id", match.phase_id)
                .eq("round_number", nextRound);

              if (nextMatches && nextMatches.length > 0) {
                const embed = new EmbedBuilder()
                  .setTitle(tBot(lang, 'score.swissRoundGenerated', { round: nextRound }))
                  .setDescription(tBot(lang, 'score.swissRoundDesc', { prevRound: currentRound, round: nextRound }))
                  .setColor(0x0099FF);

                const pings: string[] = [];
                const matchesList: string[] = [];
                const pushCaptainPing = (captainId: unknown) => {
                  if (typeof captainId === "string" && captainId && !isSyntheticDiscordId(captainId)) {
                    pings.push(`<@${captainId}>`);
                  }
                };

                nextMatches.forEach(m => {
                  const tA = Array.isArray(m.teamA) ? m.teamA[0] : m.teamA;
                  const tB = Array.isArray(m.teamB) ? m.teamB[0] : m.teamB;

                  if (m.status === "BYE") {
                    const taName = tA?.name || unknownTeam;
                    matchesList.push(tBot(lang, 'score.swissMatchBye', { number: m.match_number ?? '–', name: taName }));
                    pushCaptainPing(tA?.captain_discord_id);
                  } else {
                    const taName = tA?.name || unknownTeam;
                    const tbName = tB?.name || unknownTeam;
                    matchesList.push(tBot(lang, 'score.swissMatchVs', { number: m.match_number ?? '–', name1: taName, name2: tbName }));
                    pushCaptainPing(tA?.captain_discord_id);
                    pushCaptainPing(tB?.captain_discord_id);
                  }
                });

                embed.addFields({ name: tBot(lang, 'score.swissRoundMatchesField'), value: matchesList.join("\n") });

                await targetChannel.send({
                  ...(pings.length > 0 ? { content: tBot(lang, 'score.swissCaptainsPing', { pings: pings.join(" "), round: nextRound }) } : {}),
                  embeds: [embed]
                }).catch((err: unknown) => {
                  logger.warn(`[PhaseAdvancementService] Échec d'annonce de la ronde suisse ${nextRound}:`, err);
                });
              }
            }
            return { assignedCount: 0, nextRoundGenerated: true };
          } else {
            // All rounds finished! Announce final Swiss standings even when bracket_progression = MANUAL.
            const targetChannel = await getTargetChannel();
            if (targetChannel) {
              const lang = await getPhaseLanguage(targetChannel.guildId, match.phase_id);
              const unknownTeam = tBot(lang, 'score.unknownTeam');
              const { data: standings } = await supabase
                .from("phase_teams")
                .select(`
                  points, wins, draws, played,
                  team:teams(name)
                `)
                .eq("phase_id", match.phase_id)
                .order("points", { ascending: false })
                .order("wins", { ascending: false });

              if (standings && standings.length > 0) {
                const embed = new EmbedBuilder()
                  .setTitle(tBot(lang, 'score.swissFinishedTitle'))
                  .setDescription(tBot(lang, 'score.swissFinishedDesc', { name: phase.name ?? unknownTeam, rounds: maxRounds }))
                  .setColor(0xFFD700);

                const standingsText = standings.map((s, idx) => {
                  const t = Array.isArray(s.team) ? s.team[0] : s.team;
                  const tName = t?.name || unknownTeam;
                  return tBot(lang, 'score.swissStandingLine', { rank: idx + 1, name: tName, points: s.points, wins: s.wins, played: s.played });
                }).join("\n");

                embed.addFields({ name: tBot(lang, 'score.swissStandingsField'), value: standingsText });

                await targetChannel.send({
                  content: tBot(lang, 'score.swissFinishedCongrats'),
                  embeds: [embed]
                }).catch((err: unknown) => {
                  logger.warn(`[PhaseAdvancementService] Échec d'annonce de fin de ronde suisse:`, err);
                });
              }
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
        const lang = await getPhaseLanguage(targetChannel.guildId, match.phase_id);
        const org = await resolveOrganization(targetChannel.guildId);
        const toRoleId = typeof org?.discordConfig?.to_role_id === "string" ? org.discordConfig.to_role_id : null;
        const toPing = toRoleId ? `<@&${toRoleId}>` : tBot(lang, 'score.toFallback');
        await targetChannel
          .send(tBot(lang, 'score.drawMatchNotice', { matchNumber: match.match_number || '?', toPing }))
          .catch((err: unknown) => {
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
      if (await this.assignTeamToNextMatch(match.next_match_winner_id, winnerId, getTargetChannel)) {
        assignedCount += 1;
      }
    }
    if (match.next_match_loser_id) {
      if (await this.assignTeamToNextMatch(match.next_match_loser_id, loserId, getTargetChannel)) {
        assignedCount += 1;
      }
    }
    return { assignedCount, nextRoundGenerated: false };
  }

  private static async assignTeamToNextMatch(
    targetMatchId: string,
    teamId: string,
    getChannel: () => Promise<TextChannel | undefined>,
  ): Promise<boolean> {
    // SCR-07 : assignation exclusivement atomique via RPC (aucun fallback lecture/écriture non atomique)
    const { data: result, error } = await supabase.rpc('assign_team_to_match', {
      p_target_match_id: targetMatchId,
      p_team_id: teamId,
    });

    if (error) {
      logger.error(`[PhaseAdvancementService] Échec RPC assign_team_to_match (match=${targetMatchId}, team=${teamId}):`, error);
      throw error;
    }

    if (!result || result.length === 0) {
      logger.info(`[PhaseAdvancementService] Team ${teamId} could not be assigned to match ${targetMatchId} (already full or conflict)`);
      return false;
    }

    // Check if the match is now fully assigned after our atomic operation
    const { data: updatedMatch } = await supabase.from("matches").select("team1_id, team2_id").eq("id", targetMatchId).single();
    if (updatedMatch?.team1_id && updatedMatch?.team2_id) {
      await this.notifyMatchReady(updatedMatch.team1_id, updatedMatch.team2_id, await getChannel());
    }
    return true;
  }

  private static async notifyMatchReady(team1Id: string, team2Id: string, channel: TextChannel | undefined) {
    if (!channel) return;
    const [{ data: ta }, { data: tb }] = await Promise.all([
      supabase.from("teams").select("captain_discord_id, name, tournament_id").eq("id", team1Id).single(),
      supabase.from("teams").select("captain_discord_id, name").eq("id", team2Id).single()
    ]);

    if (ta && tb) {
      const lang = await getGuildLanguage(channel.guildId, ta.tournament_id);
      await channel
        .send(
          tBot(lang, 'score.newBracketMatch', {
            team1: ta.name,
            cap1: formatBracketCaptainMention(ta.captain_discord_id),
            team2: tb.name,
            cap2: formatBracketCaptainMention(tb.captain_discord_id),
          }),
        )
        .catch((err: unknown) => {
          logger.warn(`[PhaseAdvancementService] Échec d'annonce du match prêt (${team1Id} vs ${team2Id}):`, err);
        });
    }
  }
}
