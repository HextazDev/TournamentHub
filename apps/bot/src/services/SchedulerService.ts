import schedule from "node-schedule";
import {
  type Client,
  TextChannel,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} from "discord.js";
import { supabase } from "../lib/supabase";
import { tBot, getGuildLanguage } from "../i18n";
import { logger } from "../utils/logger";
import { resolveActiveDiscordGuild } from "../utils/tenant";
import { assertChannelInGuild } from "../utils/discordChannel";
import { IntegrationBus } from "./IntegrationBus";
import {
  readTournamentAutomationSettings,
  readTournamentDiscordConfig,
  renderAnnouncementTemplate,
  sanitizeDiscordMentions,
  type Tournament,
} from "@hub/shared";
import {
  DISCORD_ALLOWED_MENTIONS_USERS_MAX,
  DISCORD_EMBED_DESCRIPTION_MAX_LENGTH,
  DISCORD_MESSAGE_MAX_LENGTH,
  NO_DISCORD_MENTIONS,
  resolveTournamentPublicUrl,
} from "../utils/discordAnnouncement";
import { truncateDiscordText } from "../utils/discordText";

export type SchedulableTournament = Pick<Tournament, "id"> &
  Partial<
    Pick<
      Tournament,
      "checkin_mode" | "automation_settings" | "checkin_start_at" | "checkin_end_at" | "organization_id" | "status"
    >
  >;

export class SchedulerService {
  private static activeJobs: Map<string, schedule.Job> = new Map();
  private static client: Client;

  public static async init(client: Client) {
    this.client = client;
    logger.info("[Scheduler] Initializing SchedulerService...");

    const { data: tournaments, error } = await supabase
      .from("tournaments")
      .select("*")
      .in("status", ["REGISTRATION", "ACTIVE"])
      .gte("checkin_end_at", new Date().toISOString())
      .abortSignal(AbortSignal.timeout(10_000));

    if (error) {
      throw new Error("Failed to load active tournaments", { cause: error });
    }

    if (tournaments && tournaments.length > 0) {
      logger.info(`[Scheduler] Found ${tournaments.length} active tournaments to schedule.`);
      for (const t of tournaments) {
        if (t.checkin_start_at && t.checkin_end_at) {
          await this.scheduleTournament(t);
        }
      }
    }
  }

  public static async scheduleTournament(tournament: SchedulableTournament) {
    this.cancelTournamentJobs(tournament.id);

    const automation = readTournamentAutomationSettings(tournament);

    // CHK-05 / AUTO-03 (#15, #21) : si checkin_mode === "DISABLED", aucun job de check-in et toutes les équipes sont prêtes
    if (automation.checkin_mode === "DISABLED") {
      const { error } = await supabase
        .from("teams")
        .update({ is_checked_in: true })
        .eq("tournament_id", tournament.id)
        .eq("is_checked_in", false);

      if (error) {
        logger.error(`[Scheduler] Failed to auto-checkin teams for tournament ${tournament.id}:`, error);
      } else {
        logger.info(`[Scheduler] Tournament ${tournament.id} has checkin DISABLED, all registered teams marked checked in.`);
      }
      return;
    }

    // AUTO-03 (#21) : en mode REQUIRED_MANUAL, le check-in est entièrement piloté par le TO (aucun cron ni auto-validation).
    if (automation.checkin_mode === "REQUIRED_MANUAL") {
      logger.info(`[Scheduler] Tournament ${tournament.id} has checkin REQUIRED_MANUAL, skipping automated check-in jobs.`);
      return;
    }

    if (!tournament.checkin_start_at || !tournament.checkin_end_at) {
      return;
    }

    const now = new Date();
    const startAt = new Date(tournament.checkin_start_at);
    const endAt = new Date(tournament.checkin_end_at);

    // --- Open Check-in ---
    if (now < startAt) {
      const openJob = schedule.scheduleJob(startAt, async () => {
        await this.handleOpenCheckin(tournament.id);
      });
      this.activeJobs.set(`${tournament.id}_open`, openJob);
    } else if (now >= startAt && now < endAt) {
      // Catch-up: check-in window already started
      // Refresh from DB to get the latest checkin_message_id
      this.catchUpCheckin(tournament.id).catch((err) =>
        logger.error(`[Scheduler] Catch-up failed for ${tournament.id}:`, err)
      );
    }

    // --- Reminders ---
    const diffMs = endAt.getTime() - startAt.getTime();
    const durationMin = Math.floor(diffMs / 60000);

    if (durationMin >= 30) {
      const remind30Time = new Date(endAt.getTime() - 30 * 60000);
      if (now < remind30Time) {
        const remind30Job = schedule.scheduleJob(remind30Time, async () => {
          await this.handleReminders(tournament.id, 30);
        });
        this.activeJobs.set(`${tournament.id}_remind30`, remind30Job);
      }
    }

    if (durationMin >= 10) {
      const remind10Time = new Date(endAt.getTime() - 10 * 60000);
      if (now < remind10Time) {
        const remind10Job = schedule.scheduleJob(remind10Time, async () => {
          await this.handleReminders(tournament.id, 10);
        });
        this.activeJobs.set(`${tournament.id}_remind10`, remind10Job);
      }
    }

    // --- Close Check-in ---
    if (now < endAt) {
      const closeJob = schedule.scheduleJob(endAt, async () => {
        await this.handleCloseCheckin(tournament.id, { purgeAbsent: true });
      });
      this.activeJobs.set(`${tournament.id}_close`, closeJob);
    }

    logger.info(
      `[Scheduler] Programmed check-in jobs for tournament ${tournament.id} (Open: ${startAt.toISOString()}, Close: ${endAt.toISOString()})`,
    );
  }

  public static cancelTournamentJobs(tournamentId: string) {
    const jobKeys = [
      `${tournamentId}_open`,
      `${tournamentId}_remind30`,
      `${tournamentId}_remind10`,
      `${tournamentId}_close`,
    ];
    for (const key of jobKeys) {
      const job = this.activeJobs.get(key);
      if (job) {
        job.cancel();
        this.activeJobs.delete(key);
      }
    }
  }

  public static cancelAllJobs() {
    for (const [key, job] of this.activeJobs.entries()) {
      job.cancel();
      this.activeJobs.delete(key);
    }
    logger.info("[Scheduler] All jobs cancelled.");
  }

  // ============== HANDLERS ==============

  private static async catchUpCheckin(tournamentId: string) {
    const { data: tournament } = await supabase
      .from("tournaments")
      .select("id, organization_id, checkin_message_id, discord_config")
      .eq("id", tournamentId)
      .single();

    if (!tournament) return;
    const discordCfg = readTournamentDiscordConfig(tournament.discord_config);
    if (!discordCfg.modules.announce_checkin) return;
    if (!(await resolveActiveDiscordGuild(tournament.organization_id))) return;

    // Already has a message ID — the embed was published, skip
    if (tournament.checkin_message_id) {
      logger.info(`[Scheduler] Check-in already triggered for ${tournamentId}, resuming reminders and close jobs.`);
      return;
    }

    // No message ID — but maybe the message was sent and the ID wasn't saved (crash before DB write).
    // Check if the bot already sent a recent message in the check-in channel.
    const checkinChannelId = discordCfg.checkin_channel_id;
    if (checkinChannelId) {
      const alreadySent = await this.botAlreadySentCheckinMessage(checkinChannelId, tournamentId);
      if (alreadySent) {
        logger.info(`[Scheduler] Catch-up: bot already sent a check-in message in channel ${checkinChannelId}. Updating DB and skipping.`);
        // Save the message ID so future restarts won't re-trigger
        await supabase
          .from("tournaments")
          .update({ checkin_message_id: alreadySent })
          .eq("id", tournamentId);
        return;
      }
    }

    // No message found — genuinely missed, send it now
    logger.info(`[Scheduler] Catch-up: Starting missed check-in for tournament ${tournamentId} immediately.`);
    await this.handleOpenCheckin(tournamentId);
  }

  private static async botAlreadySentCheckinMessage(channelId: string, _tournamentId: string): Promise<string | null> {
    try {
      const channel = (await this.client.channels.fetch(channelId)) as TextChannel | null;
      if (!channel || !channel.isTextBased()) return null;

      const messages = await channel.messages.fetch({ limit: 10 });
      const botId = this.client.user?.id;
      if (!botId) return null;

      for (const [msgId, msg] of messages) {
        if (msg.author.id !== botId) continue;
        if (!msg.components || msg.components.length === 0) continue;

        for (const row of msg.components) {
          if (!row || !("components" in row)) continue;
          for (const component of (row as any).components) {
            if (component?.customId === "btn_checkin" || component?.data?.custom_id === "btn_checkin") {
              return msgId;
            }
          }
        }
      }
    } catch (err) {
      logger.warn(`[Scheduler] Failed to check existing messages in channel ${channelId}:`, err);
    }
    return null;
  }

  private static async handleOpenCheckin(tournamentId: string) {
    try {
      logger.info(`[Scheduler] Executing Check-in Open for tournament ${tournamentId}`);

      const { data: tournament } = await supabase
        .from("tournaments")
        .select("id, organization_id")
        .eq("id", tournamentId)
        .single();

      if (!tournament?.organization_id) return;

      await IntegrationBus.emit("onCheckinOpened", {
        organizationId: tournament.organization_id,
        tournamentId,
        ...(this.client ? { discordClient: this.client } : {}),
      });
    } catch (e) {
      logger.error("[Scheduler] Failed opening checkin:", e);
    }
  }

  /** Effet Discord de l'ouverture du check-in, appelé par DiscordIntegrationPlugin.onCheckinOpened (CHK-01). */
  public static async publishDiscordCheckinOpen(tournamentId: string, guildId: string, client: Client): Promise<void> {
    const { data: tournament } = await supabase
      .from("tournaments")
      .select("*")
      .eq("id", tournamentId)
      .single();

    if (!tournament) return;

    const discordCfg = readTournamentDiscordConfig(tournament.discord_config);
    if (!discordCfg.modules.announce_checkin) return;

    // Double-check: if message already exists, skip (idempotence CHK-01)
    if (tournament.checkin_message_id) {
      logger.info(`[Scheduler] Check-in message already exists for ${tournamentId}, skipping.`);
      return;
    }

    const checkinChannelId = discordCfg.checkin_channel_id;
    const captainRoleId = discordCfg.captain_role_id;

    if (!checkinChannelId) {
      logger.warn(`[Scheduler] Missing discord_config.checkin_channel_id for tournament ${tournamentId}`);
      return;
    }

    const channel = (await client.channels.fetch(checkinChannelId)) as TextChannel | null;
    if (!channel || !("send" in channel)) {
      throw new Error(`Impossible de trouver le salon de check-in Discord ${checkinChannelId}.`);
    }
    assertChannelInGuild(channel, guildId, checkinChannelId);

    const lang = await getGuildLanguage(guildId, tournamentId);
    const mentionsMessage = captainRoleId
      ? tBot(lang, "checkin.openMention", { role: `<@&${captainRoleId}>` })
      : tBot(lang, "checkin.openNoMention");

    const closesAt = tournament.checkin_end_at
      ? `<t:${Math.floor(new Date(tournament.checkin_end_at).getTime() / 1000)}:R>`
      : "";
    const url = await resolveTournamentPublicUrl(tournament.organization_id, tournamentId);
    const description = discordCfg.templates.checkin
      ? renderAnnouncementTemplate(discordCfg.templates.checkin, {
          tournamentName: tournament.name,
          checkinEnd: closesAt,
          url,
        })
      : tBot(lang, "checkin.openDescription", {
          name: sanitizeDiscordMentions(String(tournament.name ?? "")),
          closesAt,
        });

    const checkinEmbed = new EmbedBuilder()
      .setTitle(tBot(lang, "checkin.openTitle"))
      .setDescription(truncateDiscordText(description, DISCORD_EMBED_DESCRIPTION_MAX_LENGTH))
      .setColor(0x00ff00);

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId("btn_checkin")
        .setLabel(tBot(lang, "checkin.validateButton"))
        .setStyle(ButtonStyle.Success)
        .setEmoji("✅"),
    );

    const msg = await channel.send({
      content: mentionsMessage,
      embeds: [checkinEmbed],
      components: [row],
      allowedMentions: captainRoleId ? { parse: [], roles: [captainRoleId] } : NO_DISCORD_MENTIONS,
    });

    // Save message ID immediately
    await supabase
      .from("tournaments")
      .update({ checkin_message_id: msg.id })
      .eq("id", tournamentId);

    logger.info(`[Scheduler] Check-in Embed published and checkin_message_id saved for ${tournamentId}.`);
  }

  private static async handleReminders(tournamentId: string, minutesLeft: number) {
    if (!this.client) return;
    await this.sendCheckinReminders(tournamentId, minutesLeft, this.client);
  }

  /**
   * Envoie les rappels de check-in Discord (J-30 / J-10) en vérifiant le cloisonnement du salon (SEC-01),
   * en ignorant les capitaines synthétiques Web et en découpant les envois sous les limites Discord (100 mentions / 2000 car.).
   */
  public static async sendCheckinReminders(tournamentId: string, minutesLeft: number, client: Client): Promise<void> {
    try {
      logger.info(`[Scheduler] Warning: Check-in closes in ${minutesLeft}min for tournament ${tournamentId}`);

      // Fetch fresh tournament data
      const { data: tournament } = await supabase
        .from("tournaments")
        .select("organization_id, discord_config")
        .eq("id", tournamentId)
        .single();

      const discordCfg = readTournamentDiscordConfig(tournament?.discord_config);
      if (!tournament || !discordCfg.modules.announce_checkin) return;
      const checkinChannelId = discordCfg.checkin_channel_id;
      if (!checkinChannelId) return;
      const guildId = await resolveActiveDiscordGuild(tournament.organization_id);
      if (!guildId) return;

      const { data: teams } = await supabase
        .from("teams")
        .select("captain_discord_id")
        .eq("tournament_id", tournamentId)
        .eq("is_checked_in", false);

      if (!teams || teams.length === 0) return;

      const captainIds = [
        ...new Set(
          teams
            .map((t) => t.captain_discord_id)
            .filter((id): id is string => typeof id === "string" && /^\d{17,20}$/.test(id)),
        ),
      ];
      if (captainIds.length === 0) return;

      const channel = (await client.channels.fetch(checkinChannelId)) as TextChannel | null;
      if (!channel || !("send" in channel)) return;
      assertChannelInGuild(channel, guildId, checkinChannelId);

      const lang = await getGuildLanguage(guildId, tournamentId);
      const chunks: string[][] = [];
      let currentChunk: string[] = [];
      for (const captainId of captainIds) {
        const candidateChunk = [...currentChunk, captainId];
        const candidateContent = tBot(lang, "checkin.reminder", {
          minutes: minutesLeft,
          mentions: candidateChunk.map((id) => `<@${id}>`).join(" "),
        });
        if (
          currentChunk.length > 0 &&
          (candidateChunk.length > DISCORD_ALLOWED_MENTIONS_USERS_MAX ||
            candidateContent.length > DISCORD_MESSAGE_MAX_LENGTH)
        ) {
          chunks.push(currentChunk);
          currentChunk = [captainId];
        } else {
          currentChunk = candidateChunk;
        }
      }
      if (currentChunk.length > 0) {
        chunks.push(currentChunk);
      }

      for (const chunk of chunks) {
        const mentions = chunk.map((id) => `<@${id}>`).join(" ");
        await channel.send({
          content: tBot(lang, "checkin.reminder", { minutes: minutesLeft, mentions }),
          allowedMentions: { parse: [], users: chunk },
        });
      }
    } catch (e) {
      logger.error("[Scheduler] Failed sending reminders:", e);
    }
  }

  public static async handleCloseCheckin(tournamentId: string, options: { purgeAbsent?: boolean } = {}) {
    try {
      logger.info(`[Scheduler] Closing checkin for tournament ${tournamentId}`);

      const { data: latestTournament } = await supabase
        .from("tournaments")
        .select("organization_id, status, checkin_mode, automation_settings")
        .eq("id", tournamentId)
        .single();

      if (!latestTournament?.organization_id) return;

      await IntegrationBus.emit("onCheckinClosed", {
        organizationId: latestTournament.organization_id,
        tournamentId,
        ...(this.client ? { discordClient: this.client } : {}),
      });

      const automation = readTournamentAutomationSettings(latestTournament);
      const shouldPurgeAbsent =
        options.purgeAbsent === true &&
        latestTournament.status === "REGISTRATION" &&
        automation.checkin_mode === "REQUIRED_AUTO";

      if (shouldPurgeAbsent) {
        await this.purgeAbsentTeams(tournamentId);
      }
    } catch (e) {
      logger.error("[Scheduler] Failed closing checkin:", e);
    }
  }

  /**
   * AUTO-03 (#21) : En mode `REQUIRED_AUTO`, purge les équipes n'ayant pas fait leur check-in à la clôture planifiée.
   * Garde LCH-04 : les équipes déjà placées dans `phase_teams` sont épargnées pour ne jamais corrompre un arbre existant.
   * Garde AUD-SEC-01 : le DELETE re-vérifie `tournament_id` et `is_checked_in IS NOT TRUE` pour éviter toute suppression
   * d'une équipe validée entre la lecture et l'effacement (TOCTOU).
   */
  private static async purgeAbsentTeams(tournamentId: string): Promise<void> {
    const { data: absentTeams, error: fetchErr } = await supabase
      .from("teams")
      .select("id")
      .eq("tournament_id", tournamentId)
      .not("is_checked_in", "is", true);

    if (fetchErr) {
      logger.error(`[Scheduler] Failed reading absent teams for tournament ${tournamentId}:`, fetchErr);
      return;
    }

    const absentIds = ((absentTeams ?? []) as { id: string }[]).map((t) => t.id);
    if (absentIds.length === 0) return;

    const { data: placedRows, error: placedErr } = await supabase
      .from("phase_teams")
      .select("team_id")
      .in("team_id", absentIds);

    if (placedErr) {
      logger.error(`[Scheduler] Failed checking phase_teams before absent purge for tournament ${tournamentId}:`, placedErr);
      return;
    }

    const placedSet = new Set(((placedRows ?? []) as { team_id: string }[]).map((r) => r.team_id));
    const purgeIds = absentIds.filter((id) => !placedSet.has(id));

    if (placedSet.size > 0) {
      logger.warn(
        `[Scheduler] Skipped purging ${placedSet.size} absent team(s) already placed in phase_teams for tournament ${tournamentId}.`,
      );
    }
    if (purgeIds.length === 0) return;

    const { error: deleteErr } = await supabase
      .from("teams")
      .delete()
      .eq("tournament_id", tournamentId)
      .not("is_checked_in", "is", true)
      .in("id", purgeIds);
    if (deleteErr) {
      logger.error(`[Scheduler] Failed purging absent teams for tournament ${tournamentId}:`, deleteErr);
      return;
    }
    logger.info(`[Scheduler] Purged ${purgeIds.length} absent team(s) after check-in closure for tournament ${tournamentId}.`);
  }

  /** Effet Discord de la fermeture du check-in, appelé par DiscordIntegrationPlugin.onCheckinClosed (CHK-01). */
  public static async publishDiscordCheckinClose(tournamentId: string, guildId: string, client: Client): Promise<void> {
    const { data: latestTournament } = await supabase
      .from("tournaments")
      .select("organization_id, checkin_message_id, discord_config")
      .eq("id", tournamentId)
      .single();

    if (!latestTournament?.checkin_message_id) return;

    const discordCfg = readTournamentDiscordConfig(latestTournament.discord_config);
    if (!discordCfg.modules.announce_checkin) return;

    const checkinChannelId = discordCfg.checkin_channel_id;
    if (!checkinChannelId) return;

    const channel = (await client.channels.fetch(checkinChannelId)) as TextChannel | null;
    if (!channel || !("messages" in channel)) {
      throw new Error(`Impossible de trouver le salon de check-in Discord ${checkinChannelId}.`);
    }
    assertChannelInGuild(channel, guildId, checkinChannelId);

    const msg = await channel.messages.fetch(latestTournament.checkin_message_id).catch(() => null);
    if (msg) {
      const lang = await getGuildLanguage(guildId, tournamentId);
      const checkinEmbed = new EmbedBuilder()
        .setTitle(tBot(lang, "checkin.closedTitle"))
        .setDescription(tBot(lang, "checkin.closedDescription"))
        .setColor(0xff0000);

      await msg.edit({
        content: tBot(lang, "checkin.closedContent"),
        embeds: [checkinEmbed],
        components: [],
        allowedMentions: NO_DISCORD_MENTIONS,
      });
    }
  }
}
