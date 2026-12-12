import {
  type Client,
  TextChannel,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} from "discord.js";
import { readTournamentDiscordConfig, renderAnnouncementTemplate, sanitizeDiscordMentions } from "@hub/shared";
import { supabase } from "../lib/supabase";
import { tBot, getGuildLanguage } from "../i18n";
import { logger } from "../utils/logger";
import { resolveActiveDiscordGuild } from "../utils/tenant";
import { assertChannelInGuild } from "../utils/discordChannel";
import {
  DISCORD_ALLOWED_MENTIONS_USERS_MAX,
  DISCORD_EMBED_DESCRIPTION_MAX_LENGTH,
  DISCORD_MESSAGE_MAX_LENGTH,
  NO_DISCORD_MENTIONS,
  resolveTournamentPublicUrl,
} from "../utils/discordAnnouncement";
import { truncateDiscordText } from "../utils/discordText";
import { chunkUserMentions } from "../utils/mentionChunks";

/** Messages Discord du check-in : embed d'ouverture avec bouton, rappels aux capitaines, embed de fermeture. */
export class CheckinDiscordPublisher {
  /** Effet Discord de l'ouverture du check-in, appelé par DiscordIntegrationPlugin.onCheckinOpened (CHK-01). */
  public static async publishOpen(tournamentId: string, guildId: string, client: Client): Promise<void> {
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

  /**
   * Envoie les rappels de check-in Discord (J-30 / J-10) en vérifiant le cloisonnement du salon (SEC-01),
   * en ignorant les capitaines synthétiques Web et en découpant les envois sous les limites Discord (100 mentions / 2000 car.).
   */
  public static async sendReminders(tournamentId: string, minutesLeft: number, client: Client): Promise<void> {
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
      const chunks = chunkUserMentions(
        captainIds,
        (mentions) => tBot(lang, "checkin.reminder", { minutes: minutesLeft, mentions }),
        { maxUsers: DISCORD_ALLOWED_MENTIONS_USERS_MAX, maxLength: DISCORD_MESSAGE_MAX_LENGTH },
      );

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

  /** Effet Discord de la fermeture du check-in, appelé par DiscordIntegrationPlugin.onCheckinClosed (CHK-01). */
  public static async publishClose(tournamentId: string, guildId: string, client: Client): Promise<void> {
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
