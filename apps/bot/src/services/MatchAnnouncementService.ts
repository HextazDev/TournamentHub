import { type Client, EmbedBuilder, TextChannel } from "discord.js";
import { supabase } from "../lib/supabase";
import { tBot, getPhaseLanguage, isBotLocale, type BotLocale } from "../i18n";
import { logger } from "../utils/logger";
import { readTournamentDiscordConfig, renderAnnouncementTemplate, sanitizeDiscordMentions } from "@hub/shared";
import { assertChannelInGuild, isChannelInGuild } from "../utils/discordChannel";
import { truncateDiscordText } from "../utils/discordText";
import { DISCORD_EMBED_DESCRIPTION_MAX_LENGTH, NO_DISCORD_MENTIONS } from "../utils/discordAnnouncement";
import { resolveOrganization } from "../utils/tenant";


export type MatchCompletionSource = "DISCORD" | "WEB_CAPTAIN" | "WEB_STAFF" | "TO_FORCE";

export interface MatchChannelRef {
  id?: string;
  discord_channel_id?: string | null;
  group_id?: string | null;
  phase_id?: string | null;
}

export interface MatchAnnounceRef extends MatchChannelRef {
  match_number?: number | null;
  team1_id?: string | null;
  team2_id?: string | null;
  team1_score?: number | null;
  team2_score?: number | null;
  status?: string | null;
}

interface AnnouncedTournamentRow {
  id?: string;
  name?: string | null;
  language?: string | null;
  discord_config?: unknown;
}

/** Résolution du salon Discord d'un match et annonces de résultat (DISC-18). */
export class MatchAnnouncementService {
  /**
   * DISC-18 (#102) : résout le salon Discord associé à un match (match -> groupe -> phase).
   * Contrôle fail-closed (`isChannelInGuild`) sur `expectedGuildId` pour bloquer salons étrangers et DM (AUD-SEC-01/02).
   */
  public static async resolveMatchChannel(
    match: MatchChannelRef,
    discordClient: Pick<Client, "channels"> | undefined,
    options: { expectedGuildId: string; throwOnCrossGuild?: boolean; phaseChannelId?: string | null },
  ): Promise<TextChannel | undefined> {
    if (!discordClient || !options.expectedGuildId) return undefined;

    let channelId: string | null = typeof match.discord_channel_id === "string" && match.discord_channel_id ? match.discord_channel_id : null;

    if (!channelId && typeof match.group_id === "string" && match.group_id) {
      const { data: group } = await supabase
        .from("groups")
        .select("discord_channel_id")
        .eq("id", match.group_id)
        .maybeSingle();
      if (typeof group?.discord_channel_id === "string" && group.discord_channel_id) {
        channelId = group.discord_channel_id;
      }
    }

    if (!channelId && typeof options.phaseChannelId === "string" && options.phaseChannelId) {
      channelId = options.phaseChannelId;
    }

    if (!channelId && typeof match.phase_id === "string" && match.phase_id) {
      const { data: phase } = await supabase
        .from("phases")
        .select("discord_channel_id")
        .eq("id", match.phase_id)
        .maybeSingle();
      if (typeof phase?.discord_channel_id === "string" && phase.discord_channel_id) {
        channelId = phase.discord_channel_id;
      }
    }

    if (!channelId) return undefined;

    const fetched = await discordClient.channels.fetch(channelId);
    if (!fetched || !fetched.isTextBased()) return undefined;

    if (!isChannelInGuild(fetched, options.expectedGuildId)) {
      if (options.throwOnCrossGuild) {
        assertChannelInGuild(fetched, options.expectedGuildId, channelId);
      }
      logger.warn(`[MatchAnnouncementService] Salon ${channelId} ignoré : n'appartient pas au serveur lié.`);
      return undefined;
    }

    return fetched as TextChannel;
  }

  /**
   * DISC-18 (#102) : publie le résultat d'un match validé sur le Web ou arbitré/forfait par un TO
   * dans le salon de phase ou de groupe. Sans effet pour `source === "DISCORD"` (embed déjà mis à jour).
   */
  public static async announceMatchCompleted(
    matchId: string,
    guildId: string,
    discordClient: Client,
    options: {
      source?: MatchCompletionSource;
      status?: string;
      team1Score?: number;
      team2Score?: number;
      match?: MatchAnnounceRef;
    } = {},
  ): Promise<void> {
    if (options.source === "DISCORD") return;

    let match: MatchAnnounceRef | null = options.match ?? null;
    if (!match) {
      const { data: fetchedMatch, error: matchErr } = await supabase
        .from("matches")
        .select("id, phase_id, group_id, match_number, team1_id, team2_id, team1_score, team2_score, status, discord_channel_id")
        .eq("id", matchId)
        .maybeSingle();
      if (matchErr) throw matchErr;
      match = fetchedMatch;
    }
    if (!match) return;

    let phaseName = "";
    let phaseChannelId: string | null = null;
    let tournamentName = "";
    let tournamentLanguage: BotLocale | null = null;
    let discordConfig: unknown = null;
    if (typeof match.phase_id === "string" && match.phase_id) {
      // AUD-PRF-01 : jointure phases + tournaments en 1 requête (repli si mock plat).
      const { data: phaseData } = await supabase
        .from("phases")
        .select("id, name, discord_channel_id, tournament_id, tournaments(id, name, language, discord_config)")
        .eq("id", match.phase_id)
        .maybeSingle();
      const phaseRow = phaseData as
        | {
            id?: string;
            name?: string | null;
            discord_channel_id?: string | null;
            tournament_id?: string | null;
            tournaments?: AnnouncedTournamentRow | AnnouncedTournamentRow[] | null;
          }
        | null;
      if (phaseRow) {
        phaseName = typeof phaseRow.name === "string" ? phaseRow.name : "";
        phaseChannelId = typeof phaseRow.discord_channel_id === "string" ? phaseRow.discord_channel_id : null;
        let tourneyRow = Array.isArray(phaseRow.tournaments)
          ? phaseRow.tournaments[0]
          : (phaseRow.tournaments ?? undefined);
        if (!tourneyRow && typeof phaseRow.tournament_id === "string" && phaseRow.tournament_id) {
          const { data: fallbackTourney } = await supabase
            .from("tournaments")
            .select("id, name, language, discord_config")
            .eq("id", phaseRow.tournament_id)
            .maybeSingle();
          tourneyRow = (fallbackTourney as AnnouncedTournamentRow | null) ?? undefined;
        }
        if (tourneyRow) {
          tournamentName = typeof tourneyRow.name === "string" ? tourneyRow.name : "";
          discordConfig = tourneyRow.discord_config;
          if (isBotLocale(tourneyRow.language)) {
            tournamentLanguage = tourneyRow.language;
          }
        }
      }
    }

    const discordCfg = readTournamentDiscordConfig(discordConfig);
    if (!discordCfg.modules.announce_match_results) return;

    const channelLookupRef: MatchAnnounceRef =
      !match.discord_channel_id && !match.group_id && phaseChannelId
        ? { ...match, discord_channel_id: phaseChannelId }
        : match;
    const channel = await this.resolveMatchChannel(channelLookupRef, discordClient, {
      expectedGuildId: guildId,
      throwOnCrossGuild: true,
    });
    if (!channel) return;

    const teamIds = [match.team1_id, match.team2_id].filter((id): id is string => typeof id === "string");
    const [{ data: teams }, lang] = await Promise.all([
      teamIds.length > 0
        ? supabase.from("teams").select("id, name").in("id", teamIds)
        : Promise.resolve({ data: [] }),
      tournamentLanguage
        ? Promise.resolve(tournamentLanguage)
        : getPhaseLanguage(guildId, match.phase_id ?? undefined),
    ]);
    const unknownTeam = tBot(lang, "score.unknownTeam");
    const nameById = new Map(((teams ?? []) as { id: string; name?: string | null }[]).map((t) => [t.id, t.name || unknownTeam]));
    const team1Name = (typeof match.team1_id === "string" ? nameById.get(match.team1_id) : undefined) ?? unknownTeam;
    const team2Name = (typeof match.team2_id === "string" ? nameById.get(match.team2_id) : undefined) ?? unknownTeam;

    const status = options.status ?? match.status;
    const score1 = options.team1Score ?? match.team1_score ?? 0;
    const score2 = options.team2Score ?? match.team2_score ?? 0;
    const winnerName = score1 > score2 ? team1Name : score2 > score1 ? team2Name : "";
    const isStaffArbitrated = options.source === "TO_FORCE" || options.source === "WEB_STAFF";

    const title =
      status === "FF"
        ? tBot(lang, "score.forfeitRecordedTitle")
        : isStaffArbitrated
          ? tBot(lang, "score.toScoreForcedTitle")
          : tBot(lang, "score.webScoreValidatedTitle");
    const color = status === "FF" ? 0xf59e0b : isStaffArbitrated ? 0x3b82f6 : 0x22c55e;
    const description = discordCfg.templates.match_result
      ? renderAnnouncementTemplate(discordCfg.templates.match_result, {
          tournamentName,
          phaseName: phaseName || tBot(lang, "score.unknownPhase"),
          team1: team1Name,
          team2: team2Name,
          score1,
          score2,
          winner: winnerName,
        })
      : typeof match.match_number === "number"
        ? tBot(lang, "score.matchResultSummaryWithNumber", {
            number: match.match_number,
            team1: sanitizeDiscordMentions(team1Name),
            score1,
            team2: sanitizeDiscordMentions(team2Name),
            score2,
          })
        : tBot(lang, "score.matchResultSummary", {
            team1: sanitizeDiscordMentions(team1Name),
            score1,
            team2: sanitizeDiscordMentions(team2Name),
            score2,
          });

    const embed = new EmbedBuilder()
      .setTitle(title)
      .setDescription(truncateDiscordText(description, DISCORD_EMBED_DESCRIPTION_MAX_LENGTH))
      .setColor(color);
    await channel.send({ embeds: [embed], allowedMentions: NO_DISCORD_MENTIONS });
  }

  /**
   * SCR-06 : alerte TO « MATCH NUL » en élimination, l'arbitrage manuel est requis.
   */
  public static async announceDrawMatch(match: MatchChannelRef & { match_number?: number | null }, channel: TextChannel): Promise<void> {
    await this.sendTournamentOrganizerAlert(channel, match, "score.drawMatchNotice");
  }

  /**
   * SCR-07 (#179) : alerte TO « progression bloquée » (même ping que l'alerte MATCH NUL, SCR-06).
   * Salon explicite, sinon salon du match/groupe/phase borné à `expectedGuildId` ; aucune alerte sans serveur actif (SEC-26).
   */
  public static async announceProgressionFailure(
    match: MatchChannelRef & { match_number?: number | null },
    channel: TextChannel | undefined,
    discordClient: Pick<Client, "channels"> | undefined,
    expectedGuildId: string | null | undefined,
  ): Promise<void> {
    const targetChannel =
      channel ?? (expectedGuildId ? await this.resolveMatchChannel(match, discordClient, { expectedGuildId }) : undefined);
    if (!targetChannel) return;
    await this.sendTournamentOrganizerAlert(targetChannel, match, "score.progressionFailedNotice");
  }

  /** Alerte pingant le rôle TO de l'organisation (repli textuel sans rôle configuré), dans la langue de la phase. */
  private static async sendTournamentOrganizerAlert(
    channel: TextChannel,
    match: MatchChannelRef & { match_number?: number | null },
    key: "score.drawMatchNotice" | "score.progressionFailedNotice",
  ): Promise<void> {
    const lang = await getPhaseLanguage(channel.guildId, match.phase_id);
    const org = await resolveOrganization(channel.guildId);
    const toRoleId = typeof org?.discordConfig?.to_role_id === "string" ? org.discordConfig.to_role_id : null;
    const toPing = toRoleId ? `<@&${toRoleId}>` : tBot(lang, "score.toFallback");
    await channel.send(tBot(lang, key, { matchNumber: match.match_number || "?", toPing }));
  }
}
