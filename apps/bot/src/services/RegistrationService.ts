import {
  Client,
  TextChannel,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type Interaction,
} from 'discord.js';
import { isSyntheticDiscordId, mergeTournamentDiscordConfig, readTournamentAutomationSettings, readTournamentDiscordConfig } from '@hub/shared';
import { toJsonObject } from '../lib/json';
import { supabase } from '../lib/supabase';
import { tBot, getGuildLanguage } from '../i18n';
import { logger } from '../utils/logger';
import { assertChannelInGuild } from '../utils/discordChannel';
import { NO_DISCORD_MENTIONS, resolveTournamentPublicUrl } from '../utils/discordAnnouncement';
import { applyPresence } from './CaptainPresenceService';
import { toRegistrationTournamentRow, buildRegistrationEmbed, buildTeamRegisteredEmbed } from './RegistrationSupport';
import { RegistrationInteractionHandlers } from './RegistrationInteractionHandlers';

export class RegistrationService {
  /**
   * Annonce Discord des inscriptions, exécutée par le plugin après l'ouverture en base (REG-08 / DISC-20).
   * Sans salon configuré ou si `modules.announce_registration_open` est désactivé, rien n'est publié.
   * Idempotent : un message déjà publié n'est pas renvoyé au rejeu.
   */
  static async publishRegistrationEmbed(tournamentId: string, client: Client, guildId: string): Promise<boolean> {
    try {
      const { data: tournament, error } = await supabase
        .from('tournaments')
        .select('*')
        .eq('id', tournamentId)
        .single();

      if (error || !tournament) throw new Error("Tournoi introuvable dans la base de données.");
      const discordCfg = readTournamentDiscordConfig(tournament.discord_config);
      if (!discordCfg.modules.announce_registration_open || !discordCfg.registration_channel_id) return false;

      const channel = await client.channels.fetch(discordCfg.registration_channel_id).catch(() => null) as TextChannel | null;
      if (!channel) throw new Error(`Impossible de trouver le salon Discord avec l'ID ${discordCfg.registration_channel_id}. Vérifiez que le bot y a accès.`);
      if (channel.guildId !== guildId) throw new Error(`Le salon ${discordCfg.registration_channel_id} n'appartient pas au serveur lié.`);

      const previousMessageId = discordCfg.registration_message_id;
      if (previousMessageId && await channel.messages.fetch(previousMessageId).catch(() => null)) return false;

      const lang = await getGuildLanguage(guildId, tournament.id);
      const url = await resolveTournamentPublicUrl(tournament.organization_id, tournament.id);
      const embed = buildRegistrationEmbed(lang, toRegistrationTournamentRow(tournament), url);
      const isFfa = tournament.participation_mode === "FFA";

      const toggleLang = lang === 'fr' ? 'en' : 'fr';
      const toggleLabel = lang === 'fr' ? 'View in 🇬🇧 English' : 'Voir en 🇫🇷 Français';

      const row = new ActionRowBuilder<ButtonBuilder>()
        .addComponents(
          new ButtonBuilder()
            .setCustomId(`btn_register_${tournament.id}`)
            .setLabel(tBot(lang, isFfa ? 'registration.buttonLabelFfa' : 'registration.buttonLabel'))
            .setStyle(ButtonStyle.Primary)
            .setEmoji("📝"),
          new ButtonBuilder()
            .setCustomId(`btn_toggle_lang_${tournament.id}_${toggleLang}`)
            .setLabel(toggleLabel)
            .setStyle(ButtonStyle.Secondary)
        );

      const message = await channel.send({ embeds: [embed], components: [row], allowedMentions: NO_DISCORD_MENTIONS });
      const { error: saveError } = await supabase
        .from('tournaments')
        .update({
          discord_config: toJsonObject(
            mergeTournamentDiscordConfig(tournament.discord_config, { registration_message_id: message.id }),
          ),
        })
        .eq('id', tournamentId);
      if (saveError) throw saveError;
      return true;
    } catch (e: unknown) {
      logger.error("[RegistrationService] Error sending embed:", e);
      throw e;
    }
  }

  /**
   * Annonce Discord d'une équipe inscrite depuis le Web (INT-04 / #102 / DISC-20).
   * Respecte `modules.announce_team_registered` et `templates.team_registered` (anti-mention).
   * Si le check-in est désactivé (`checkin_mode === 'DISABLED'`), applique aussi la présence Discord.
   */
  static async announceTeamRegistration(
    tournamentId: string,
    teamId: string,
    client: Client,
    guildId: string,
  ): Promise<void> {
    const [{ data: tournament, error: tErr }, { data: team, error: teamErr }, { data: members, error: memErr }] =
      await Promise.all([
        supabase.from("tournaments").select("id, name, checkin_mode, automation_settings, discord_config").eq("id", tournamentId).maybeSingle(),
        supabase.from("teams").select("id, tournament_id, name, captain_discord_id, is_checked_in").eq("id", teamId).maybeSingle(),
        supabase.from("team_members").select("ingame_name, is_captain").eq("team_id", teamId),
      ]);
    if (tErr) throw tErr;
    if (teamErr) throw teamErr;
    if (memErr) throw memErr;
    if (!tournament || !team) return;

    const discordCfg = readTournamentDiscordConfig(tournament.discord_config);
    const regChannelId = discordCfg.registration_channel_id;
    let channelError: unknown = null;
    if (discordCfg.modules.announce_team_registered && regChannelId) {
      try {
        const channel = (await client.channels.fetch(regChannelId)) as TextChannel | null;
        if (!channel || !channel.isTextBased()) {
          throw new Error(`Impossible de trouver le salon Discord ${regChannelId}.`);
        }
        assertChannelInGuild(channel, guildId, regChannelId);

        const [{ count: teamCount }, lang] = await Promise.all([
          supabase.from("teams").select("id", { count: "exact", head: true }).eq("tournament_id", tournamentId),
          getGuildLanguage(guildId, tournamentId),
        ]);
        const rosterMembers = (members ?? []) as { ingame_name?: string | null; is_captain?: boolean }[];
        const rosterStr = rosterMembers
          .map((m) => `• ${m.ingame_name || tBot(lang, "score.unknownTeam")}`)
          .join("\n") || `• ${team.name}`;

        const embed = buildTeamRegisteredEmbed(
          lang,
          toRegistrationTournamentRow(tournament),
          team.name,
          rosterStr,
          "",
          teamCount ?? 1,
        );
        await channel.send({ embeds: [embed], allowedMentions: NO_DISCORD_MENTIONS });
      } catch (err: unknown) {
        channelError = err;
      }
    }

    if (
      readTournamentAutomationSettings(tournament).checkin_mode === "DISABLED" &&
      typeof team.captain_discord_id === "string" &&
      !isSyntheticDiscordId(team.captain_discord_id)
    ) {
      await applyPresence(client, {
        id: team.id,
        tournament_id: team.tournament_id,
        name: team.name,
        captain_discord_id: team.captain_discord_id,
      });
    }

    if (channelError) throw channelError;
  }

  static async handleInteraction(interaction: Interaction) {
    if (interaction.isButton()) {
      if (interaction.customId.startsWith('btn_register_')) {
        await RegistrationInteractionHandlers.handleRegisterButton(interaction);
      } else if (interaction.customId.startsWith('btn_toggle_lang_')) {
        await RegistrationInteractionHandlers.handleToggleLangButton(interaction);
      } else if (interaction.customId.startsWith('btn_add_subs_')) {
        await RegistrationInteractionHandlers.handleSubsButton(interaction);
      } else if (interaction.customId.startsWith('btn_skip_subs_')) {
        await RegistrationInteractionHandlers.handleSkipSubsButton(interaction);
      }
    } else if (interaction.isModalSubmit()) {
      if (interaction.customId.startsWith('modal_register_main_')) {
        await RegistrationInteractionHandlers.handleMainModalSubmit(interaction);
      } else if (interaction.customId.startsWith('modal_register_subs_')) {
        await RegistrationInteractionHandlers.handleSubsModalSubmit(interaction);
      }
    }
  }
}
