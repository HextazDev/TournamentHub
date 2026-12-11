import { type ButtonInteraction, type ModalSubmitInteraction } from 'discord.js';
import {
  CreateTeamWithMembersResultSchema,
  REGISTRATION_CLOSED_SQL_MESSAGE,
  TEAM_MEMBERS_MAX,
  readTournamentAutomationSettings,
  readTournamentDiscordConfig,
  sanitizeDiscordMentions,
} from '@hub/shared';
import { supabase } from '../lib/supabase';
import { tBot, getGuildLanguage } from '../i18n';
import { logger } from '../utils/logger';
import { parseRpcResult } from '../utils/rpcResult';
import { assertChannelInGuild } from '../utils/discordChannel';
import { NO_DISCORD_MENTIONS } from '../utils/discordAnnouncement';
import { applyPresence } from './CaptainPresenceService';
import { IntegrationBus } from './IntegrationBus';
import { toRegistrationTournamentRow, registrationCache, buildTeamRegisteredEmbed } from './RegistrationSupport';

/** Persistance atomique d'une inscription Discord (RPC), présence capitaine et annonces (REG-*). */
export async function finalizeRegistration(
  interaction: ButtonInteraction | ModalSubmitInteraction,
  tournamentId: string,
  subs: { name: string; fc: string }[],
) {
  await interaction.deferReply({ ephemeral: true });
  try {
    const lang = await getGuildLanguage(interaction.guildId, tournamentId);
    const cacheKey = `${interaction.user.id}_${tournamentId}`;
    const cachedData = registrationCache.get(cacheKey);

    if (!cachedData) {
      return interaction.editReply({ content: tBot(lang, 'registration.sessionExpired') });
    }

    if (cachedData.players.length + subs.length > TEAM_MEMBERS_MAX) {
      return interaction.editReply({
        content: tBot(lang, 'registration.rosterMaxExceeded', { max: TEAM_MEMBERS_MAX }),
      });
    }

    // Clear cache immediately to prevent double-registration
    clearTimeout(cachedData.timer);
    registrationCache.delete(cacheKey);

    const { data: tournament } = await supabase.from('tournaments').select('*').eq('id', tournamentId).single();
    const discordCfg = readTournamentDiscordConfig(tournament?.discord_config);
    const isCheckedIn = tournament ? readTournamentAutomationSettings(tournament).checkin_mode === 'DISABLED' : false;

    // REG-06 : création atomique équipe + membres via RPC transactionnelle (zéro équipe orpheline)
    const allPlayers = [...cachedData.players, ...subs];
    const membersPayload = allPlayers.map((p, index) => ({
      user_id: index === 0 ? interaction.user.id : null,
      ingame_name: p.name,
      is_captain: index === 0,
      friend_code: p.fc,
    }));

    const { data: createdTeamRows, error: rpcErr } = await supabase.rpc('create_team_with_members', {
      p_tournament_id: tournamentId,
      p_name: cachedData.teamName,
      p_captain_discord_id: interaction.user.id,
      p_is_checked_in: isCheckedIn,
      p_members: membersPayload,
    });

    if (rpcErr) {
      if (rpcErr.message?.includes('unique_captain_per_tournament') || rpcErr.code === '23505') {
        return interaction.editReply({ content: tBot(lang, 'registration.alreadyCaptain') });
      }
      // AUTO-02 : les inscriptions ont pu fermer entre l'ouverture du modal et la soumission (revérifié sous verrou en SQL).
      if (rpcErr.code === 'P0001' && rpcErr.message === REGISTRATION_CLOSED_SQL_MESSAGE) {
        return interaction.editReply({ content: tBot(lang, 'registration.closed') });
      }
      throw rpcErr;
    }

    const team = parseRpcResult(CreateTeamWithMembersResultSchema, createdTeamRows, 'create_team_with_members');

    // Announce in registration channel (respects modules.announce_team_registered, templates.team_registered & SEC-01)
    const regChannelId = discordCfg.registration_channel_id;
    if (discordCfg.modules.announce_team_registered && regChannelId && interaction.guildId) {
      try {
        const annChannel = await interaction.client.channels.fetch(regChannelId).catch(() => null);
        if (annChannel && annChannel.isTextBased() && 'send' in annChannel) {
          assertChannelInGuild(annChannel, interaction.guildId, regChannelId);
          const { count: teamCount } = await supabase
            .from('teams')
            .select('id', { count: 'exact', head: true })
            .eq('tournament_id', tournamentId);
          const rosterStr = cachedData.players.map((p) => `• ${p.name}`).join('\n');
          const subsStr = subs.length > 0
            ? `${tBot(lang, 'registration.subsHeader')}${subs.map((s) => `• ${s.name}`).join('\n')}`
            : '';

          const embed = buildTeamRegisteredEmbed(
            lang,
            toRegistrationTournamentRow(tournament),
            cachedData.teamName,
            rosterStr,
            subsStr,
            teamCount ?? 1,
          );
          await annChannel.send({ embeds: [embed], allowedMentions: NO_DISCORD_MENTIONS });
        }
      } catch (announceErr) {
        logger.warn(`[RegistrationService] Échec ou refus d'annonce dans le salon ${regChannelId}:`, announceErr);
      }
    }

    // Si check-in désactivé, appliquer la présence Discord dès l'inscription (#15 / #68)
    if (isCheckedIn) {
      try {
        await applyPresence(interaction.client, {
          id: team.id,
          tournament_id: team.tournament_id,
          name: team.name,
          captain_discord_id: team.captain_discord_id,
        });
      } catch (presenceErr) {
        logger.warn("Failed to apply presence on registration for disabled checkin tournament:", presenceErr);
      }
    }

    if (tournament?.organization_id) {
      await IntegrationBus.emit("onTeamRegistered", {
        organizationId: tournament.organization_id,
        tournamentId,
        teamId: team.id,
        discordClient: interaction.client,
        data: { source: "DISCORD" },
      });
    }

    const nicknameStatus = !discordCfg.modules.rename_captain_nickname
      ? tBot(lang, 'registration.presenceDisabled')
      : isCheckedIn
        ? tBot(lang, 'registration.presenceApplied')
        : tBot(lang, 'registration.pendingCheckin');
    const roleStatus = !discordCfg.modules.assign_captain_role
      ? tBot(lang, 'registration.presenceDisabled')
      : isCheckedIn
        ? tBot(lang, 'registration.presenceApplied')
        : tBot(lang, 'registration.pendingCheckin');

    const descKey = cachedData.isFfa ? 'registration.ffaSuccessDesc' : 'registration.registrationSuccessDesc';
    const replyEmbed = {
      title: tBot(lang, 'registration.registrationSuccessTitle'),
      description: tBot(lang, descKey, { teamName: sanitizeDiscordMentions(cachedData.teamName) }),
      fields: [
        { name: tBot(lang, 'registration.nameChangeField'), value: nicknameStatus, inline: true },
        { name: tBot(lang, 'registration.captainRoleField'), value: roleStatus, inline: true },
      ],
      color: 0x57F287,
    };

    await interaction.editReply({ content: '', embeds: [replyEmbed] });
  } catch (e: unknown) {
    logger.error("Erreur lors de la finalisation", e);
    const lang = await getGuildLanguage(interaction.guildId, tournamentId);
    const message = e instanceof Error ? e.message : String(e);
    await interaction.editReply({ content: tBot(lang, 'registration.generalError', { message }) });
  }
}
