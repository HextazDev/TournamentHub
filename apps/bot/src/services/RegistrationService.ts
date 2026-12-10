import {
  Client,
  TextChannel,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type Interaction,
  type ModalSubmitInteraction,
} from 'discord.js';
import {
  DISCORD_INDIVIDUAL_FIELDS_MAX_PLAYERS,
  TEAM_MEMBERS_MAX,
  TEAM_NAME_MAX_LENGTH,
  getRequiredTeamSize,
  isSyntheticDiscordId,
  mergeTournamentDiscordConfig,
  parseDiscordMultilineRoster,
  parseDiscordPlayerInput,
  readTournamentAutomationSettings,
  readTournamentDiscordConfig,
  renderAnnouncementTemplate,
  resolveEffectiveDiscordModalMode,
  resolveTournamentPlayerIdConfig,
  sanitizeDiscordMentions,
  type TournamentPlayerIdConfig,
} from '@hub/shared';
import { supabase } from '../lib/supabase';
import { tBot, getGuildLanguage, isBotLocale, type BotLocale } from '../i18n';
import { logger } from '../utils/logger';
import { resolveOrganization } from '../utils/tenant';
import { assertChannelInGuild } from '../utils/discordChannel';
import { truncateDiscordText } from '../utils/discordText';
import {
  DISCORD_EMBED_DESCRIPTION_MAX_LENGTH,
  DISCORD_EMBED_TITLE_MAX_LENGTH,
  NO_DISCORD_MENTIONS,
  resolveTournamentPublicUrl,
} from '../utils/discordAnnouncement';
import { applyPresence } from './CaptainPresenceService';
import { IntegrationBus } from './IntegrationBus';

const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const MAX_DISCORD_LABEL_LENGTH = 45;

interface CachedRegistration {
  teamName: string;
  players: { name: string; fc: string }[];
  captainDiscordId: string;
  isFfa: boolean;
  timer: NodeJS.Timeout;
}

interface RegistrationTournamentRow {
  id: string;
  organization_id?: string | null;
  name?: string | null;
  description?: string | null;
  status?: string | null;
  is_registration_open?: boolean | null;
  start_at?: string | null;
  start_date?: string | null;
  checkin_start_at?: string | null;
  checkin_mode?: string | null;
  automation_settings?: unknown;
  participation_mode?: "TEAM" | "FFA" | null;
  team_size?: number | null;
  player_id_type?: unknown;
  player_id_label?: unknown;
  player_id_required?: unknown;
  discord_config?: unknown;
}

function toRegistrationTournamentRow(raw: unknown): RegistrationTournamentRow {
  const rec = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const str = (key: string): string | null => (typeof rec[key] === "string" ? rec[key] : null);
  return {
    id: typeof rec.id === "string" ? rec.id : "",
    organization_id: str("organization_id"),
    name: str("name"),
    description: str("description"),
    status: str("status"),
    is_registration_open: typeof rec.is_registration_open === "boolean" ? rec.is_registration_open : null,
    start_at: str("start_at"),
    start_date: str("start_date"),
    checkin_start_at: str("checkin_start_at"),
    checkin_mode: str("checkin_mode"),
    automation_settings: rec.automation_settings,
    participation_mode: rec.participation_mode === "FFA" ? "FFA" : rec.participation_mode === "TEAM" ? "TEAM" : null,
    team_size: typeof rec.team_size === "number" ? rec.team_size : null,
    player_id_type: rec.player_id_type,
    player_id_label: rec.player_id_label,
    player_id_required: rec.player_id_required,
    discord_config: rec.discord_config,
  };
}

const registrationCache = new Map<string, CachedRegistration>();

function setCacheWithTTL(key: string, data: Omit<CachedRegistration, 'timer'>) {
  const existing = registrationCache.get(key);
  if (existing) clearTimeout(existing.timer);

  const timer = setTimeout(() => {
    registrationCache.delete(key);
  }, CACHE_TTL_MS);

  registrationCache.set(key, { ...data, timer });
}

function getPlayerIdDisplay(
  lang: BotLocale,
  cfg: TournamentPlayerIdConfig,
): { label: string; example: string } | null {
  switch (cfg.type) {
    case "NONE":
      return null;
    case "SWITCH_FC":
      return { label: tBot(lang, "registration.idLabelSwitchFc"), example: tBot(lang, "registration.idExampleSwitchFc") };
    case "RIOT_ID":
      return { label: tBot(lang, "registration.idLabelRiotId"), example: tBot(lang, "registration.idExampleRiotId") };
    case "EPIC_ID":
      return { label: tBot(lang, "registration.idLabelEpicId"), example: tBot(lang, "registration.idExampleEpicId") };
    case "STEAM_ID":
      return { label: tBot(lang, "registration.idLabelSteamId"), example: tBot(lang, "registration.idExampleSteamId") };
    case "PSN":
      return { label: tBot(lang, "registration.idLabelPsn"), example: tBot(lang, "registration.idExamplePsn") };
    case "XBOX_GT":
      return { label: tBot(lang, "registration.idLabelXboxGt"), example: tBot(lang, "registration.idExampleXboxGt") };
    case "CUSTOM":
      return {
        label: cfg.label || tBot(lang, "registration.idLabelCustom"),
        example: tBot(lang, "registration.idExampleCustom"),
      };
  }
}

function formatPlayerInputHint(lang: BotLocale, cfg: TournamentPlayerIdConfig): string {
  const display = getPlayerIdDisplay(lang, cfg);
  if (!display) return tBot(lang, "registration.playerPlaceholderNameOnly");
  if (cfg.type === "SWITCH_FC") return tBot(lang, "registration.playerPlaceholder");
  return tBot(lang, "registration.playerPlaceholderWithId", { example: display.example });
}

function buildRegistrationEmbed(lang: BotLocale, tournament: RegistrationTournamentRow, url: string) {
  const discordCfg = readTournamentDiscordConfig(tournament.discord_config);
  const playerIdCfg = resolveTournamentPlayerIdConfig(tournament);
  const isFfa = tournament.participation_mode === "FFA";
  const tournamentName = tournament.name ?? "";

  const defaultDesc =
    tournament.description ||
    (isFfa
      ? tBot(lang, 'registration.embedDescriptionFfa')
      : playerIdCfg.type === "SWITCH_FC"
        ? tBot(lang, 'registration.embedDescription')
        : tBot(lang, 'registration.embedDescriptionGeneric'));

  const description = discordCfg.templates.registration_open
    ? renderAnnouncementTemplate(discordCfg.templates.registration_open, {
        tournamentName,
        description: tournament.description ?? "",
        url,
      })
    : sanitizeDiscordMentions(defaultDesc);

  const fields: { name: string; value: string }[] = [];
  const idDisplay = getPlayerIdDisplay(lang, playerIdCfg);
  if (idDisplay) {
    if (playerIdCfg.type === "SWITCH_FC" && playerIdCfg.required) {
      fields.push({
        name: tBot(lang, 'registration.friendCodeRuleTitle'),
        value: tBot(lang, 'registration.friendCodeRuleValue'),
      });
    } else {
      fields.push({
        name: tBot(lang, 'registration.playerIdRuleTitle', { label: sanitizeDiscordMentions(idDisplay.label) }),
        value: playerIdCfg.required
          ? tBot(lang, 'registration.playerIdRuleRequired', { example: idDisplay.example })
          : tBot(lang, 'registration.playerIdRuleOptional', { example: idDisplay.example }),
      });
    }
  }

  return {
    title: truncateDiscordText(
      tBot(lang, 'registration.embedTitle', { name: sanitizeDiscordMentions(tournamentName) }),
      DISCORD_EMBED_TITLE_MAX_LENGTH,
    ),
    description: truncateDiscordText(description, DISCORD_EMBED_DESCRIPTION_MAX_LENGTH),
    color: 0x5865F2,
    ...(fields.length > 0 ? { fields } : {}),
    footer: {
      text: tBot(lang, 'registration.tournamentIdFooter', { id: tournament.id }),
    },
  };
}

function buildTeamRegisteredEmbed(
  lang: BotLocale,
  tournament: Pick<RegistrationTournamentRow, "name" | "discord_config">,
  teamName: string,
  rosterStr: string,
  subsStr: string,
  teamCount: number,
) {
  const discordCfg = readTournamentDiscordConfig(tournament.discord_config);
  const safeTeamName = sanitizeDiscordMentions(teamName);
  const description = discordCfg.templates.team_registered
    ? renderAnnouncementTemplate(discordCfg.templates.team_registered, {
        tournamentName: tournament.name ?? "",
        teamName,
        roster: rosterStr,
        teamCount,
      })
    : tBot(lang, "registration.newRegistrationAnnouncementDesc", {
        teamName: safeTeamName,
        roster: sanitizeDiscordMentions(rosterStr),
        subs: sanitizeDiscordMentions(subsStr),
      });

  return {
    title: truncateDiscordText(
      tBot(lang, "registration.newRegistrationAnnouncementTitle", { teamName: safeTeamName }),
      DISCORD_EMBED_TITLE_MAX_LENGTH,
    ),
    description: truncateDiscordText(description, DISCORD_EMBED_DESCRIPTION_MAX_LENGTH),
    color: 0x57f287,
    timestamp: new Date().toISOString(),
  };
}

/** SEC-01 / SEC-26 : vérifie que le tournoi appartient à l'organisation liée au serveur Discord actif. */
async function isTournamentAuthorizedForGuild(
  guildId: string | null,
  tournamentOrgId: string | null | undefined,
): Promise<boolean> {
  if (!guildId || !tournamentOrgId) return false;
  const org = await resolveOrganization(guildId);
  return Boolean(org && org.discordEnabled && org.id === tournamentOrgId);
}

function isRegistrationClosed(
  tournament: Pick<
    RegistrationTournamentRow,
    "status" | "is_registration_open" | "start_at" | "start_date" | "checkin_start_at" | "checkin_mode" | "automation_settings"
  >,
): boolean {
  if (
    tournament.status === 'ACTIVE' ||
    tournament.status === 'COMPLETED' ||
    tournament.status === 'ARCHIVED'
  ) {
    return true;
  }
  const automation = readTournamentAutomationSettings(tournament);
  if (automation.registration_mode === "MANUAL") {
    return tournament.is_registration_open === false;
  }
  const now = new Date();
  const startDate = tournament.start_at ? new Date(tournament.start_at) : (tournament.start_date ? new Date(tournament.start_date) : null);
  const checkinStart = tournament.checkin_start_at ? new Date(tournament.checkin_start_at) : null;
  return Boolean((checkinStart && now >= checkinStart) || (startDate && now >= startDate));
}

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
        .update({ discord_config: mergeTournamentDiscordConfig(tournament.discord_config, { registration_message_id: message.id }) })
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
        await this.handleRegisterButton(interaction);
      } else if (interaction.customId.startsWith('btn_toggle_lang_')) {
        await this.handleToggleLangButton(interaction);
      } else if (interaction.customId.startsWith('btn_add_subs_')) {
        await this.handleSubsButton(interaction);
      } else if (interaction.customId.startsWith('btn_skip_subs_')) {
        await this.handleSkipSubsButton(interaction);
      }
    } else if (interaction.isModalSubmit()) {
      if (interaction.customId.startsWith('modal_register_main_')) {
        await this.handleMainModalSubmit(interaction);
      } else if (interaction.customId.startsWith('modal_register_subs_')) {
        await this.handleSubsModalSubmit(interaction);
      }
    }
  }

  private static async handleToggleLangButton(interaction: ButtonInteraction) {
    const parts = interaction.customId.split('_');
    const tournamentId = parts[3];
    const requestedLang = parts[4];
    const targetLang = isBotLocale(requestedLang) ? requestedLang : 'en';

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

  private static async handleRegisterButton(interaction: ButtonInteraction) {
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

  private static async handleMainModalSubmit(interaction: ModalSubmitInteraction) {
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
      await this.finalizeRegistration(interaction, tournamentId, []);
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

  private static async handleSubsButton(interaction: ButtonInteraction) {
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

  private static async handleSkipSubsButton(interaction: ButtonInteraction) {
    const tournamentId = interaction.customId.split('_').pop();
    if (!tournamentId) return;
    await this.finalizeRegistration(interaction, tournamentId, []);
  }

  private static async handleSubsModalSubmit(interaction: ModalSubmitInteraction) {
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

    await this.finalizeRegistration(interaction, tournamentId, parsedSubs);
  }

  private static async finalizeRegistration(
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

      const { data: team, error: teamErr } = await supabase
        .from('teams')
        .insert({
          tournament_id: tournamentId,
          name: cachedData.teamName,
          captain_discord_id: interaction.user.id,
          is_checked_in: isCheckedIn,
        })
        .select()
        .single();

      if (teamErr) {
        if (teamErr.message?.includes('unique_captain_per_tournament') || teamErr.code === '23505') {
          return interaction.editReply({ content: tBot(lang, 'registration.alreadyCaptain') });
        }
        throw teamErr;
      }
      if (!team) throw new Error("Équipe non créée");

      // Batch insert team members (PERF-02)
      const allPlayers = [...cachedData.players, ...subs];
      const membersToInsert = allPlayers.map((p, index) => ({
        team_id: team.id,
        user_id: index === 0 ? interaction.user.id : null,
        ingame_name: p.name,
        is_captain: index === 0,
        friend_code: p.fc,
      }));

      const insertErrors: string[] = [];
      const { error: batchErr } = await supabase
        .from('team_members')
        .insert(membersToInsert);

      if (batchErr) {
        logger.error("Erreur lors de l'insertion par lot des joueurs:", batchErr);
        insertErrors.push(batchErr.message);
      }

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

      const warningStr = insertErrors.length > 0
        ? tBot(lang, 'registration.technicalWarning', { count: allPlayers.length })
        : '';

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
        description: `${tBot(lang, descKey, { teamName: sanitizeDiscordMentions(cachedData.teamName) })}${warningStr}`,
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
}
