import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ModalSubmitInteraction,
} from 'discord.js';
import {
  DISCORD_INDIVIDUAL_FIELDS_MAX_PLAYERS,
  TEAM_MEMBERS_MAX,
  TEAM_NAME_MAX_LENGTH,
  getRequiredTeamSize,
  parseDiscordMultilineRoster,
  parseDiscordPlayerInput,
  readTournamentDiscordConfig,
  resolveEffectiveDiscordModalMode,
  resolveTournamentPlayerIdConfig,
  sanitizeDiscordMentions,
} from '@hub/shared';
import { supabase } from '../lib/supabase';
import { tBot, getGuildLanguage, isBotLocale } from '../i18n';
import { logger } from '../utils/logger';
import { truncateDiscordText } from '../utils/discordText';
import { resolveTournamentPublicUrl } from '../utils/discordAnnouncement';
import {
  MAX_DISCORD_LABEL_LENGTH,
  toRegistrationTournamentRow,
  registrationCache,
  setCacheWithTTL,
  getPlayerIdDisplay,
  formatPlayerInputHint,
  buildRegistrationEmbed,
  isTournamentAuthorizedForGuild,
  isRegistrationClosed,
} from './RegistrationSupport';
import { finalizeRegistration } from './RegistrationFinalizer';

/** Boutons et modales Discord du parcours d'inscription (inscription, langue, remplaçants). */
export class RegistrationInteractionHandlers {
  static async handleToggleLangButton(interaction: ButtonInteraction) {
    const parts = interaction.customId.split('_');
    const tournamentId = parts[3];
    const requestedLang = parts[4];
    const targetLang = isBotLocale(requestedLang) ? requestedLang : 'en';
    if (!tournamentId) {
      return interaction.reply({ content: tBot(targetLang, 'registration.toggleUnauthorized'), ephemeral: true });
    }

    try {
      const { data: tournament } = await supabase
        .from('tournaments')
        .select('*')
        .eq('id', tournamentId)
        .single();

      if (!tournament || !(await isTournamentAuthorizedForGuild(interaction.guildId, tournament.organization_id))) {
        return interaction.reply({ content: tBot(targetLang, 'registration.toggleUnauthorized'), ephemeral: true });
      }

      const url = await resolveTournamentPublicUrl(tournament.organization_id, tournament.id);
      const embed = buildRegistrationEmbed(targetLang, toRegistrationTournamentRow(tournament), url);

      return interaction.reply({ embeds: [embed], ephemeral: true });
    } catch (e) {
      logger.error("[RegistrationService] Language toggle error:", e);
    }

    return interaction.reply({ content: tBot(targetLang, 'common.commandError'), ephemeral: true });
  }

  static async handleRegisterButton(interaction: ButtonInteraction) {
    const tournamentId = interaction.customId.split('_').pop();
    if (!tournamentId) return;
    const lang = await getGuildLanguage(interaction.guildId, tournamentId);

    const { data: tournament, error } = await supabase
      .from('tournaments')
      .select('id, organization_id, status, is_registration_open, start_at, start_date, checkin_start_at, checkin_mode, automation_settings, participation_mode, team_size, player_id_type, player_id_label, player_id_required, discord_config')
      .eq('id', tournamentId)
      .single();

    if (error || !tournament) {
      return interaction.reply({ content: tBot(lang, 'registration.tournamentNotFound'), ephemeral: true });
    }

    if (!(await isTournamentAuthorizedForGuild(interaction.guildId, tournament.organization_id))) {
      return interaction.reply({ content: tBot(lang, 'registration.toggleUnauthorized'), ephemeral: true });
    }

    const tRow = toRegistrationTournamentRow(tournament);
    if (isRegistrationClosed(tRow)) {
      return interaction.reply({ content: tBot(lang, 'registration.closed'), ephemeral: true });
    }
    const discordCfg = readTournamentDiscordConfig(tRow.discord_config);
    const playerIdCfg = resolveTournamentPlayerIdConfig(tRow);
    const idDisplay = getPlayerIdDisplay(lang, playerIdCfg);
    const isFfa = tRow.participation_mode === "FFA";
    const modalMode = resolveEffectiveDiscordModalMode(discordCfg.registration_modal_mode, {
      participation_mode: tRow.participation_mode ?? "TEAM",
      team_size: tRow.team_size ?? null,
    });

    const modal = new ModalBuilder()
      .setCustomId(`modal_register_main_${tournamentId}`)
      .setTitle(tBot(lang, isFfa ? 'registration.modalTitleFfa' : 'registration.modalTitle'));

    if (isFfa) {
      const label = idDisplay
        ? tBot(lang, 'registration.ffaPlayerLabelWithId', { label: idDisplay.label })
        : tBot(lang, 'registration.ffaPlayerLabel');
      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('ffa_player')
            .setLabel(truncateDiscordText(label, MAX_DISCORD_LABEL_LENGTH))
            .setStyle(TextInputStyle.Short)
            .setPlaceholder(formatPlayerInputHint(lang, playerIdCfg))
            .setRequired(true),
        ),
      );
    } else if (modalMode === "MULTILINE_ROSTER") {
      const multilinePlaceholder = idDisplay
        ? tBot(lang, 'registration.rosterMultilinePlaceholderWithId', { example: idDisplay.example })
        : tBot(lang, 'registration.rosterMultilinePlaceholderNameOnly');
      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('team_name')
            .setLabel(truncateDiscordText(tBot(lang, 'registration.teamNameLabel'), MAX_DISCORD_LABEL_LENGTH))
            .setStyle(TextInputStyle.Short)
            .setMaxLength(TEAM_NAME_MAX_LENGTH)
            .setRequired(true),
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('roster_lines')
            .setLabel(truncateDiscordText(tBot(lang, 'registration.rosterMultilineLabel'), MAX_DISCORD_LABEL_LENGTH))
            .setStyle(TextInputStyle.Paragraph)
            .setPlaceholder(multilinePlaceholder)
            .setRequired(true),
        ),
      );
    } else {
      const fieldCount = Math.min(
        DISCORD_INDIVIDUAL_FIELDS_MAX_PLAYERS,
        Math.max(1, typeof tRow.team_size === "number" ? tRow.team_size : DISCORD_INDIVIDUAL_FIELDS_MAX_PLAYERS),
      );
      const placeholder = formatPlayerInputHint(lang, playerIdCfg);
      const captainLabel =
        playerIdCfg.type === "SWITCH_FC"
          ? tBot(lang, 'registration.captainLabel')
          : idDisplay
            ? tBot(lang, 'registration.captainLabelWithId', { label: idDisplay.label })
            : tBot(lang, 'registration.captainLabelNameOnly');

      const rows: ActionRowBuilder<TextInputBuilder>[] = [
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('team_name')
            .setLabel(truncateDiscordText(tBot(lang, 'registration.teamNameLabel'), MAX_DISCORD_LABEL_LENGTH))
            .setStyle(TextInputStyle.Short)
            .setMaxLength(TEAM_NAME_MAX_LENGTH)
            .setRequired(true),
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('player1')
            .setLabel(truncateDiscordText(captainLabel, MAX_DISCORD_LABEL_LENGTH))
            .setStyle(TextInputStyle.Short)
            .setPlaceholder(placeholder)
            .setRequired(true),
        ),
      ];

      for (let num = 2; num <= fieldCount; num++) {
        const playerLabel =
          playerIdCfg.type === "SWITCH_FC"
            ? tBot(lang, 'registration.playerLabel', { number: num })
            : idDisplay
              ? tBot(lang, 'registration.playerLabelWithId', { number: num, label: idDisplay.label })
              : tBot(lang, 'registration.playerLabelNameOnly', { number: num });
        rows.push(
          new ActionRowBuilder<TextInputBuilder>().addComponents(
            new TextInputBuilder()
              .setCustomId(`player${num}`)
              .setLabel(truncateDiscordText(playerLabel, MAX_DISCORD_LABEL_LENGTH))
              .setStyle(TextInputStyle.Short)
              .setPlaceholder(placeholder)
              .setRequired(typeof tRow.team_size === "number"),
          ),
        );
      }

      modal.addComponents(...rows);
    }

    await interaction.showModal(modal);
  }

  static async handleMainModalSubmit(interaction: ModalSubmitInteraction) {
    const tournamentId = interaction.customId.split('_').pop();
    if (!tournamentId) return;
    const lang = await getGuildLanguage(interaction.guildId, tournamentId);

    const { data: tournament, error } = await supabase
      .from('tournaments')
      .select('id, organization_id, status, is_registration_open, start_at, start_date, checkin_start_at, checkin_mode, automation_settings, participation_mode, team_size, player_id_type, player_id_label, player_id_required, discord_config')
      .eq('id', tournamentId)
      .single();

    if (error || !tournament) {
      return interaction.reply({ content: tBot(lang, 'registration.tournamentNotFound'), ephemeral: true });
    }

    if (!(await isTournamentAuthorizedForGuild(interaction.guildId, tournament.organization_id))) {
      return interaction.reply({ content: tBot(lang, 'registration.toggleUnauthorized'), ephemeral: true });
    }

    const tRow = toRegistrationTournamentRow(tournament);
    if (isRegistrationClosed(tRow)) {
      return interaction.reply({ content: tBot(lang, 'registration.closed'), ephemeral: true });
    }

    const discordCfg = readTournamentDiscordConfig(tRow.discord_config);
    const playerIdCfg = resolveTournamentPlayerIdConfig(tRow);
    const isFfa = tRow.participation_mode === "FFA";
    const modalMode = resolveEffectiveDiscordModalMode(discordCfg.registration_modal_mode, {
      participation_mode: tRow.participation_mode ?? "TEAM",
      team_size: tRow.team_size ?? null,
    });
    const hint = formatPlayerInputHint(lang, playerIdCfg);

    let teamName = "";
    const parsedPlayers: { name: string; fc: string }[] = [];
    const errors: string[] = [];

    if (isFfa) {
      const rawSolo = interaction.fields.getTextInputValue('ffa_player');
      const parsed = parseDiscordPlayerInput(rawSolo, playerIdCfg);
      if (!parsed.ok) {
        errors.push(
          playerIdCfg.type === "SWITCH_FC"
            ? tBot(lang, 'registration.invalidPlayerFc', { number: 1 })
            : tBot(lang, 'registration.invalidPlayerGeneric', { number: 1, hint }),
        );
      } else {
        teamName = parsed.player.name;
        parsedPlayers.push({ name: parsed.player.name, fc: parsed.player.friendCode });
      }
    } else if (modalMode === "MULTILINE_ROSTER") {
      teamName = interaction.fields.getTextInputValue('team_name').trim();
      const rawLines = interaction.fields.getTextInputValue('roster_lines');
      const result = parseDiscordMultilineRoster(rawLines, playerIdCfg);
      for (const p of result.players) {
        parsedPlayers.push({ name: p.name, fc: p.friendCode });
      }
      for (const err of result.errors) {
        errors.push(
          playerIdCfg.type === "SWITCH_FC"
            ? tBot(lang, 'registration.invalidPlayerFc', { number: err.line })
            : tBot(lang, 'registration.invalidPlayerGeneric', { number: err.line, hint }),
        );
      }
    } else {
      teamName = interaction.fields.getTextInputValue('team_name').trim();
      const fieldCount = Math.min(
        DISCORD_INDIVIDUAL_FIELDS_MAX_PLAYERS,
        Math.max(1, typeof tRow.team_size === "number" ? tRow.team_size : DISCORD_INDIVIDUAL_FIELDS_MAX_PLAYERS),
      );
      for (let i = 1; i <= fieldCount; i++) {
        let rawVal = "";
        try {
          rawVal = interaction.fields.getTextInputValue(`player${i}`);
        } catch {
          rawVal = "";
        }
        const isRequiredField = i === 1 || typeof tRow.team_size === "number";
        if (!rawVal || rawVal.trim().length === 0) {
          if (isRequiredField) {
            errors.push(
              playerIdCfg.type === "SWITCH_FC"
                ? tBot(lang, 'registration.invalidPlayerFc', { number: i })
                : tBot(lang, 'registration.invalidPlayerGeneric', { number: i, hint }),
            );
          }
          continue;
        }
        const parsed = parseDiscordPlayerInput(rawVal, playerIdCfg);
        if (!parsed.ok) {
          errors.push(
            playerIdCfg.type === "SWITCH_FC"
              ? tBot(lang, 'registration.invalidPlayerFc', { number: i })
              : tBot(lang, 'registration.invalidPlayerGeneric', { number: i, hint }),
          );
        } else {
          parsedPlayers.push({ name: parsed.player.name, fc: parsed.player.friendCode });
        }
      }
    }

    if (errors.length > 0) {
      const errorKey = playerIdCfg.type === "SWITCH_FC" ? 'registration.fcErrorTitle' : 'registration.playerErrorTitle';
      return interaction.reply({
        content: tBot(lang, errorKey, { errors: errors.join('\n') }),
        ephemeral: true,
      });
    }

    if (!teamName || teamName.length > TEAM_NAME_MAX_LENGTH) {
      return interaction.reply({ content: tBot(lang, 'registration.invalidTeamName'), ephemeral: true });
    }

    const minPlayers = isFfa ? 1 : (getRequiredTeamSize({ participation_mode: tRow.participation_mode ?? "TEAM", team_size: tRow.team_size ?? null }) ?? 1);
    if (parsedPlayers.length < minPlayers) {
      return interaction.reply({
        content: tBot(lang, 'registration.rosterMinRequired', { required: minPlayers, current: parsedPlayers.length }),
        ephemeral: true,
      });
    }
    if (parsedPlayers.length > TEAM_MEMBERS_MAX) {
      return interaction.reply({
        content: tBot(lang, 'registration.rosterMaxExceeded', { max: TEAM_MEMBERS_MAX }),
        ephemeral: true,
      });
    }

    // Check duplicate captain
    const { count } = await supabase
      .from('teams')
      .select('*', { count: 'exact', head: true })
      .eq('tournament_id', tournamentId)
      .eq('captain_discord_id', interaction.user.id);

    if (count && count > 0) {
      return interaction.reply({ content: tBot(lang, 'registration.alreadyCaptain'), ephemeral: true });
    }

    const cacheKey = `${interaction.user.id}_${tournamentId}`;
    setCacheWithTTL(cacheKey, {
      teamName,
      players: parsedPlayers,
      captainDiscordId: interaction.user.id,
      isFfa,
    });

    if (isFfa) {
      await finalizeRegistration(interaction, tournamentId, []);
      return;
    }

    const buttons: ButtonBuilder[] = [];
    if (parsedPlayers.length < TEAM_MEMBERS_MAX) {
      buttons.push(
        new ButtonBuilder()
          .setCustomId(`btn_add_subs_${tournamentId}`)
          .setLabel(tBot(lang, 'registration.addSubs'))
          .setStyle(ButtonStyle.Secondary)
          .setEmoji("➕"),
      );
    }
    buttons.push(
      new ButtonBuilder()
        .setCustomId(`btn_skip_subs_${tournamentId}`)
        .setLabel(tBot(lang, 'registration.finishReg'))
        .setStyle(ButtonStyle.Success)
        .setEmoji("✅"),
    );

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons);

    await interaction.reply({
      content: tBot(lang, 'registration.rosterValidated', { teamName: sanitizeDiscordMentions(teamName) }),
      components: [row],
      ephemeral: true,
    });
  }

  static async handleSubsButton(interaction: ButtonInteraction) {
    const tournamentId = interaction.customId.split('_').pop();
    if (!tournamentId) return;
    const lang = await getGuildLanguage(interaction.guildId, tournamentId);

    const { data: tournament } = await supabase
      .from('tournaments')
      .select('organization_id, player_id_type, player_id_label, player_id_required')
      .eq('id', tournamentId)
      .single();

    if (!tournament || !(await isTournamentAuthorizedForGuild(interaction.guildId, tournament.organization_id))) {
      return interaction.reply({ content: tBot(lang, 'registration.toggleUnauthorized'), ephemeral: true });
    }

    const playerIdCfg = resolveTournamentPlayerIdConfig(tournament);
    const idDisplay = getPlayerIdDisplay(lang, playerIdCfg);
    const placeholder = formatPlayerInputHint(lang, playerIdCfg);

    const subLabelFor = (number: number) => {
      const raw =
        playerIdCfg.type === "SWITCH_FC"
          ? tBot(lang, 'registration.subLabel', { number })
          : idDisplay
            ? tBot(lang, 'registration.subLabelWithId', { number, label: idDisplay.label })
            : tBot(lang, 'registration.subLabelNameOnly', { number });
      return truncateDiscordText(raw, MAX_DISCORD_LABEL_LENGTH);
    };

    const modal = new ModalBuilder()
      .setCustomId(`modal_register_subs_${tournamentId}`)
      .setTitle(tBot(lang, 'registration.subModalTitle'));

    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId('sub1').setLabel(subLabelFor(1)).setStyle(TextInputStyle.Short).setPlaceholder(placeholder).setRequired(false)
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId('sub2').setLabel(subLabelFor(2)).setStyle(TextInputStyle.Short).setPlaceholder(placeholder).setRequired(false)
      )
    );

    await interaction.showModal(modal);
  }

  static async handleSkipSubsButton(interaction: ButtonInteraction) {
    const tournamentId = interaction.customId.split('_').pop();
    if (!tournamentId) return;
    await finalizeRegistration(interaction, tournamentId, []);
  }

  static async handleSubsModalSubmit(interaction: ModalSubmitInteraction) {
    const tournamentId = interaction.customId.split('_').pop();
    if (!tournamentId) return;
    const lang = await getGuildLanguage(interaction.guildId, tournamentId);

    const { data: tournament } = await supabase
      .from('tournaments')
      .select('organization_id, player_id_type, player_id_label, player_id_required')
      .eq('id', tournamentId)
      .single();

    if (!tournament || !(await isTournamentAuthorizedForGuild(interaction.guildId, tournament.organization_id))) {
      return interaction.reply({ content: tBot(lang, 'registration.toggleUnauthorized'), ephemeral: true });
    }

    const playerIdCfg = resolveTournamentPlayerIdConfig(tournament);
    const hint = formatPlayerInputHint(lang, playerIdCfg);

    const sub1 = interaction.fields.getTextInputValue('sub1');
    const sub2 = interaction.fields.getTextInputValue('sub2');

    const parsedSubs: { name: string; fc: string }[] = [];
    const errors: string[] = [];

    for (const [idx, rawSub] of [sub1, sub2].entries()) {
      if (!rawSub || rawSub.trim() === '') continue;
      const parsed = parseDiscordPlayerInput(rawSub, playerIdCfg);
      if (!parsed.ok) {
        errors.push(
          playerIdCfg.type === "SWITCH_FC"
            ? tBot(lang, 'registration.invalidSubFc', { number: idx + 1 })
            : tBot(lang, 'registration.invalidSubGeneric', { number: idx + 1, hint }),
        );
      } else {
        parsedSubs.push({ name: parsed.player.name, fc: parsed.player.friendCode });
      }
    }

    if (errors.length > 0) {
      const errorKey = playerIdCfg.type === "SWITCH_FC" ? 'registration.subFcErrorTitle' : 'registration.subErrorTitle';
      return interaction.reply({
        content: tBot(lang, errorKey, { errors: errors.join('\n') }),
        ephemeral: true,
      });
    }

    const cacheKey = `${interaction.user.id}_${tournamentId}`;
    const cachedData = registrationCache.get(cacheKey);
    if (cachedData && cachedData.players.length + parsedSubs.length > TEAM_MEMBERS_MAX) {
      return interaction.reply({
        content: tBot(lang, 'registration.rosterMaxExceeded', { max: TEAM_MEMBERS_MAX }),
        ephemeral: true,
      });
    }

    await finalizeRegistration(interaction, tournamentId, parsedSubs);
  }
}
