import { type Client, ModalSubmitInteraction, ButtonInteraction, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, TextChannel, StringSelectMenuInteraction, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags } from "discord.js";
import { supabase } from "../lib/supabase";
import { LeaderboardService } from "./LeaderboardService";
import { SwissGeneratorService } from "./SwissGeneratorService";
import { LifecycleService } from "./LifecycleService";
import { IntegrationBus } from "./IntegrationBus";
import { tBot, getGuildLanguage, getPhaseLanguage, isBotLocale, resolveDiscordFallbackLocale, type BotLocale } from "../i18n";
import { logger } from "../utils/logger";
import { BRACKET_PROGRESSION_FAILED, isFinishedMatchStatus, isSyntheticDiscordId, type ProgressionOutcome, readTournamentAutomationSettings, readTournamentDiscordConfig, renderAnnouncementTemplate, sanitizeDiscordMentions } from "@hub/shared";
import { resolveActiveDiscordGuild, resolveOrganization, unwrapSingle, type ResolvedOrganization } from "../utils/tenant";
import { assertChannelInGuild, isChannelInGuild } from "../utils/discordChannel";
import { truncateDiscordText } from "../utils/discordText";
import { DISCORD_EMBED_DESCRIPTION_MAX_LENGTH, NO_DISCORD_MENTIONS } from "../utils/discordAnnouncement";
import { DomainError } from "../utils/serverError";

type MatchValidationUpdate = { status: "COMPLETED" } | { status: "CONTESTED" };

const MAX_DISCORD_TEXT_INPUT_LABEL = 45;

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

interface ProgressPhaseRow {
  id?: string;
  name?: string | null;
  format?: string | null;
  tournament_id?: string | null;
  discord_channel_id?: string | null;
  settings?: { swiss_rounds_count?: number } | null;
}

interface ScopedTournamentRow {
  id?: string;
  name?: string | null;
  organization_id?: string | null;
  status?: string | null;
  language?: string | null;
  checkin_mode?: string | null;
  automation_settings?: unknown;
  discord_config?: unknown;
}

interface ScopedPhaseRow {
  id?: string;
  name?: string | null;
  tournament_id?: string | null;
  discord_channel_id?: string | null;
  tournaments?: ScopedTournamentRow | ScopedTournamentRow[] | null;
}

interface ScopedTeamRow {
  id?: string;
  name?: string | null;
  captain_discord_id?: string | null;
}

interface ScopedMatchRow {
  id: string;
  phase_id: string | null;
  group_id?: string | null;
  round_number?: number | null;
  match_number?: number | null;
  team1_id: string | null;
  team2_id: string | null;
  team1_score: number | null;
  team2_score: number | null;
  status: string;
  reported_by_team_id: string | null;
  discord_channel_id?: string | null;
  next_match_winner_id?: string | null;
  next_match_loser_id?: string | null;
  teamA?: ScopedTeamRow | ScopedTeamRow[] | null;
  teamB?: ScopedTeamRow | ScopedTeamRow[] | null;
  phases?: ScopedPhaseRow | ScopedPhaseRow[] | null;
}

type ScopedMatchResolution =
  | {
      ok: true;
      org: ResolvedOrganization;
      lang: BotLocale;
      match: ScopedMatchRow;
      teamA: ScopedTeamRow | undefined;
      teamB: ScopedTeamRow | undefined;
      phase: ScopedPhaseRow | undefined;
      tournament: ScopedTournamentRow;
    }
  | {
      ok: false;
      lang: BotLocale;
      messageKey:
        | "score.serverOnly"
        | "score.discordNotConfigured"
        | "score.matchNotFound"
        | "score.notPending"
        | "common.commandError";
    };

const STRICT_SCORE_REGEX = /^\d{1,2}$/;

function isValidScore(val: number): boolean {
  return Number.isInteger(val) && val >= 0 && val <= 99;
}

function parseStrictScore(raw: string): number | null {
  const trimmed = raw.trim();
  if (!STRICT_SCORE_REGEX.test(trimmed)) return null;
  const val = Number(trimmed);
  return isValidScore(val) ? val : null;
}

function formatBracketCaptainMention(captainId: string | null | undefined): string {
  if (!captainId || isSyntheticDiscordId(captainId)) return "";
  return ` (<@${captainId}>)`;
}

export class ScoreService {
  /**
   * Charge un match avec contrôle strict du serveur Discord actif (`SEC-26`), de son organisation (`SEC-01`)
   * et du statut `ACTIVE` du tournoi, en une seule requête jointe (sans aller-retour `getPhaseLanguage` ni fuite de langue).
   */
  private static async loadScopedActiveMatch(
    guildId: string | null | undefined,
    locale: string | null | undefined,
    matchId: string | undefined,
  ): Promise<ScopedMatchResolution> {
    if (!guildId) {
      return { ok: false, lang: resolveDiscordFallbackLocale(locale), messageKey: "score.serverOnly" };
    }

    let org: ResolvedOrganization | null;
    try {
      org = await resolveOrganization(guildId);
    } catch (err: unknown) {
      logger.error(`[ScoreService] Échec de résolution d'organisation (${guildId}):`, err);
      return { ok: false, lang: resolveDiscordFallbackLocale(locale), messageKey: "common.commandError" };
    }

    if (!org || !org.discordEnabled) {
      const fallbackLang: BotLocale = org?.language ?? resolveDiscordFallbackLocale(locale);
      return { ok: false, lang: fallbackLang, messageKey: "score.discordNotConfigured" };
    }

    if (!matchId) {
      return { ok: false, lang: org.language, messageKey: "score.matchNotFound" };
    }

    const { data, error: matchError } = await supabase
      .from("matches")
      .select(
        "*, teamA:teams!matches_team1_id_fkey(id, name, captain_discord_id), teamB:teams!matches_team2_id_fkey(id, name, captain_discord_id), phases!inner(id, name, tournament_id, discord_channel_id, tournaments!inner(id, name, organization_id, status, language, checkin_mode, automation_settings, discord_config))",
      )
      .eq("id", matchId)
      .single();

    if (matchError && matchError.code !== "PGRST116") {
      logger.error(`[ScoreService] Échec de lecture du match ${matchId}:`, matchError);
      return { ok: false, lang: org.language, messageKey: "common.commandError" };
    }

    const match = data as ScopedMatchRow | null;
    if (!match) {
      return { ok: false, lang: org.language, messageKey: "score.matchNotFound" };
    }

    const phase = unwrapSingle(match.phases);
    const tourney = unwrapSingle(phase?.tournaments);
    if (!tourney || tourney.organization_id !== org.id) {
      logger.warn(`[ScoreService] Accès cross-organisation refusé pour le match ${matchId} (org ${org.id}).`);
      // Toujours répondre dans la langue de l'organisation appelante (aucune fuite de langue du tournoi tiers).
      return { ok: false, lang: org.language, messageKey: "score.matchNotFound" };
    }

    const lang: BotLocale = isBotLocale(tourney.language) ? tourney.language : org.language;
    if (tourney.status !== "ACTIVE") {
      return { ok: false, lang, messageKey: "score.notPending" };
    }

    return {
      ok: true,
      org,
      lang,
      match,
      teamA: unwrapSingle(match.teamA),
      teamB: unwrapSingle(match.teamB),
      phase,
      tournament: tourney,
    };
  }

  private static buildValidationPrompt(
    lang: BotLocale,
    params: {
      matchId: string;
      opponentTeamId: string;
      reporterName: string;
      team1Name: string;
      team2Name: string;
      score1: number;
      score2: number;
    },
  ) {
    const embed = new EmbedBuilder()
      .setTitle(tBot(lang, "score.waitingValidationTitle"))
      .setDescription(
        tBot(lang, "score.waitingValidationDesc", {
          myTeam: params.reporterName,
          team1: params.team1Name,
          score1: params.score1,
          team2: params.team2Name,
          score2: params.score2,
        }),
      )
      .setColor(0xffa500);

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_score_val_${params.matchId}_${params.opponentTeamId}`)
        .setLabel(tBot(lang, "score.validateBtn"))
        .setStyle(ButtonStyle.Success)
        .setEmoji("✅"),
      new ButtonBuilder()
        .setCustomId(`btn_score_deny_${params.matchId}_${params.opponentTeamId}`)
        .setLabel(tBot(lang, "score.contestBtn"))
        .setStyle(ButtonStyle.Danger)
        .setEmoji("❌"),
    );

    return { embed, row };
  }

  public static async handleSelectMenu(interaction: StringSelectMenuInteraction) {
    if (interaction.customId !== "select_match_to_score") return;

    const matchId = interaction.values[0];
    const captainId = interaction.user.id;

    // Ne jamais appeler deferReply() avant showModal() : Discord.js lève InteractionAlreadyReplied sinon.
    const resolved = await this.loadScopedActiveMatch(interaction.guildId, interaction.locale, matchId);
    if (!resolved.ok) {
      return interaction.reply({ content: tBot(resolved.lang, resolved.messageKey), ephemeral: true });
    }

    const { lang, match, teamA, teamB } = resolved;

    const isTeam1 = teamA?.captain_discord_id === captainId;
    const isTeam2 = teamB?.captain_discord_id === captainId;

    if (!isTeam1 && !isTeam2) {
      return interaction.reply({ content: tBot(lang, "score.notCaptain"), ephemeral: true });
    }

    const myTeamId = isTeam1 ? match.team1_id : match.team2_id;
    if (!myTeamId) {
      return interaction.reply({ content: tBot(lang, "score.matchNotFound"), ephemeral: true });
    }

    const unknownTeam = tBot(lang, "score.unknownTeam");
    const team1Name = teamA?.name || unknownTeam;
    const team2Name = teamB?.name || unknownTeam;

    if (match.status === "WAITING_VALIDATION") {
      const reportedByTeam1 = match.reported_by_team_id !== null && match.reported_by_team_id === match.team1_id;
      const reportedByTeam2 = match.reported_by_team_id !== null && match.reported_by_team_id === match.team2_id;

      if (!reportedByTeam1 && !reportedByTeam2) {
        logger.warn(
          `[ScoreService] Match ${match.id} en WAITING_VALIDATION avec reported_by_team_id incohérent (${String(match.reported_by_team_id)}).`,
        );
        return interaction.reply({ content: tBot(lang, "score.notPending"), ephemeral: true });
      }

      const score1 = typeof match.team1_score === "number" ? match.team1_score : 0;
      const score2 = typeof match.team2_score === "number" ? match.team2_score : 0;
      const automation = readTournamentAutomationSettings(resolved.tournament);

      if (automation.score_validation === "TO_APPROVAL_ONLY") {
        return interaction.reply({
          content: tBot(lang, "score.waitingToApproval", {
            team1: team1Name,
            score1,
            team2: team2Name,
            score2,
          }),
          ephemeral: true,
        });
      }

      if (match.reported_by_team_id === myTeamId) {
        return interaction.reply({
          content: tBot(lang, "score.waitingOpponentValidation", {
            team1: team1Name,
            score1,
            team2: team2Name,
            score2,
          }),
          ephemeral: true,
        });
      }

      const reporterName = reportedByTeam1 ? team1Name : team2Name;
      const { embed, row } = this.buildValidationPrompt(lang, {
        matchId: match.id,
        opponentTeamId: myTeamId,
        reporterName,
        team1Name,
        team2Name,
        score1,
        score2,
      });

      return interaction.reply({
        embeds: [embed],
        components: [row],
        ephemeral: true,
      });
    }

    if (match.status !== "PENDING" && match.status !== "IN_PROGRESS") {
      return interaction.reply({ content: tBot(lang, "score.notPending"), ephemeral: true });
    }

    const myName = isTeam1 ? team1Name : team2Name;
    const oppName = isTeam1 ? team2Name : team1Name;

    const modal = new ModalBuilder()
      .setCustomId(`modal_score_${match.id}_${myTeamId}`)
      .setTitle(tBot(lang, "score.modalTitle"));

    const myScoreInput = new TextInputBuilder()
      .setCustomId("my_score")
      .setLabel(truncateDiscordText(tBot(lang, "score.myScoreLabel", { name: myName }), MAX_DISCORD_TEXT_INPUT_LABEL))
      .setPlaceholder(tBot(lang, "score.myScorePlaceholder"))
      .setStyle(TextInputStyle.Short)
      .setMaxLength(2)
      .setRequired(true);

    const oppScoreInput = new TextInputBuilder()
      .setCustomId("opponent_score")
      .setLabel(truncateDiscordText(tBot(lang, "score.oppScoreLabel", { name: oppName }), MAX_DISCORD_TEXT_INPUT_LABEL))
      .setPlaceholder(tBot(lang, "score.oppScorePlaceholder"))
      .setStyle(TextInputStyle.Short)
      .setMaxLength(2)
      .setRequired(true);

    const row1 = new ActionRowBuilder<TextInputBuilder>().addComponents(myScoreInput);
    const row2 = new ActionRowBuilder<TextInputBuilder>().addComponents(oppScoreInput);

    modal.addComponents(row1, row2);
    await interaction.showModal(modal);
  }

  public static async handleModalSubmit(interaction: ModalSubmitInteraction) {
    if (!interaction.customId.startsWith("modal_score_")) return;

    const parts = interaction.customId.split("_");
    const matchId = parts[2];
    const reporterTeamId = parts[3];
    if (parts.length !== 4 || !matchId || !reporterTeamId) {
      logger.warn(`[ScoreService] customId de modale de score invalide : ${interaction.customId}`);
      return;
    }

    const myScore = parseStrictScore(interaction.fields.getTextInputValue("my_score"));
    const oppScore = parseStrictScore(interaction.fields.getTextInputValue("opponent_score"));

    if (myScore === null || oppScore === null) {
      const guildLang = interaction.guildId
        ? await getGuildLanguage(interaction.guildId)
        : resolveDiscordFallbackLocale(interaction.locale);
      return interaction.reply({ content: tBot(guildLang, "score.invalidScore"), ephemeral: true });
    }

    // Defer immediately to avoid 3-second timeout
    await interaction.deferReply();

    // 1. Check tenant, Discord integration, tournament ACTIVE & match (SEC-01, SEC-26)
    const resolved = await this.loadScopedActiveMatch(interaction.guildId, interaction.locale, matchId);
    if (!resolved.ok) {
      return interaction.editReply({ content: tBot(resolved.lang, resolved.messageKey) });
    }

    const { lang, match, teamA, teamB } = resolved;

    if (match.status !== "PENDING" && match.status !== "IN_PROGRESS") {
      return interaction.editReply({ content: tBot(lang, "score.notPending") });
    }

    if (match.team1_id !== reporterTeamId && match.team2_id !== reporterTeamId) {
      return interaction.editReply({ content: tBot(lang, "score.notCaptain") });
    }

    const isTeamA = match.team1_id === reporterTeamId;
    const team1Score = isTeamA ? myScore : oppScore;
    const team2Score = isTeamA ? oppScore : myScore;
    const opponentTeamId = isTeamA ? match.team2_id : match.team1_id;
    const myTeam = isTeamA ? teamA : teamB;
    const oppTeam = isTeamA ? teamB : teamA;

    // Vérification capitaine fail-closed : rejette si l'équipe ou son capitaine est absent/différent.
    if (!myTeam || !myTeam.captain_discord_id || !interaction.user?.id || myTeam.captain_discord_id !== interaction.user.id) {
      return interaction.editReply({ content: tBot(lang, "score.notCaptain") });
    }

    if (!opponentTeamId || !oppTeam) {
      return interaction.editReply({ content: tBot(lang, "score.opponentNotFound") });
    }

    // 2. Update DB atomique PENDING|IN_PROGRESS => WAITING_VALIDATION (SCR-03)
    const { data: updatedRows, error } = await supabase
      .from("matches")
      .update({
        team1_score: team1Score,
        team2_score: team2Score,
        status: "WAITING_VALIDATION",
        reported_by_team_id: reporterTeamId,
      })
      .eq("id", matchId)
      .in("status", ["PENDING", "IN_PROGRESS"])
      .select("id");

    if (error) {
      logger.error(`[ScoreService] Échec de mise à jour du score pour le match ${matchId}:`, error);
      return interaction.editReply({ content: tBot(lang, "score.updateError") });
    }

    if (!updatedRows || updatedRows.length === 0) {
      logger.warn(`[ScoreService] Soumission concurrente ignorée pour le match ${matchId} : plus en attente.`);
      return interaction.editReply({ content: tBot(lang, "score.notPending") });
    }

    // 3. Avertir l'autre capitaine ou les TO selon le mode de validation configuré (AUTO-04 / #21)
    const unknownTeam = tBot(lang, "score.unknownTeam");
    const reporterName = myTeam.name || unknownTeam;
    const oppName = oppTeam.name || unknownTeam;
    const automation = readTournamentAutomationSettings(resolved.tournament);
    const { embed, row } = this.buildValidationPrompt(lang, {
      matchId,
      opponentTeamId,
      reporterName,
      team1Name: isTeamA ? reporterName : oppName,
      team2Name: isTeamA ? oppName : reporterName,
      score1: team1Score,
      score2: team2Score,
    });

    if (interaction.channel && "send" in interaction.channel) {
      if (automation.score_validation === "TO_APPROVAL_ONLY") {
        const tournamentDiscordCfg = readTournamentDiscordConfig(resolved.tournament.discord_config);
        const toRoleId =
          tournamentDiscordCfg.to_role_id ??
          (typeof resolved.org.discordConfig?.to_role_id === "string" ? resolved.org.discordConfig.to_role_id : null);
        const toPing = toRoleId ? `<@&${toRoleId}>` : tBot(lang, "score.toFallback");
        embed.setFooter({ text: tBot(lang, "score.waitingToApprovalFooter") });
        await interaction.channel.send({
          content: tBot(lang, "score.notifyToApproval", { toPing, myTeam: sanitizeDiscordMentions(reporterName) }),
          embeds: [embed],
          allowedMentions: toRoleId ? { parse: [], roles: [toRoleId] } : NO_DISCORD_MENTIONS,
        });
      } else {
        await interaction.channel.send({
          content: tBot(lang, "score.notifyOpponent", { captainId: oppTeam.captain_discord_id ?? "" }),
          embeds: [embed],
          components: [row],
        });
      }
      await interaction.deleteReply();
    } else {
      await interaction.editReply({ content: tBot(lang, "score.cannotNotifyHere") });
    }
  }

  public static async handleButton(interaction: ButtonInteraction) {
    if (!interaction.customId.startsWith("btn_score_")) return;

    const parts = interaction.customId.split("_");
    const action = parts[2]; // 'val' or 'deny'
    const matchId = parts[3];
    const expectedCaptainTeamId = parts[4];
    if (parts.length !== 5 || (action !== "val" && action !== "deny") || !matchId || !expectedCaptainTeamId) {
      logger.warn(`[ScoreService] customId de bouton de score invalide : ${interaction.customId}`);
      return;
    }

    // deferUpdate : editReply agit ensuite sur le message d'origine (celui qui porte les boutons).
    // Les refus passent donc par followUp éphémère pour ne pas écraser ce message.
    await interaction.deferUpdate();

    // SEC-01 / SEC-26 : cloisonnement serveur + intégration Discord active + tournoi ACTIVE.
    const resolved = await this.loadScopedActiveMatch(interaction.guildId, interaction.locale, matchId);
    if (!resolved.ok) {
      return interaction.followUp({ content: tBot(resolved.lang, resolved.messageKey), ephemeral: true });
    }

    const { org, lang, match, teamA, teamB, phase } = resolved;

    // AUTO-04 (#21) : en mode TO_APPROVAL_ONLY, aucun bouton capitaine (même ancien) ne peut valider/clore le match.
    if (readTournamentAutomationSettings(resolved.tournament).score_validation === "TO_APPROVAL_ONLY") {
      return interaction.followUp({ content: tBot(lang, "score.toApprovalOnly"), ephemeral: true });
    }

    // 1. Vérifier que l'équipe ciblée par le bouton participe bien à CE match et appartient au cliqueur (AUD-SEC-01).
    const isTeam1Button = expectedCaptainTeamId === match.team1_id;
    const isTeam2Button = expectedCaptainTeamId === match.team2_id;
    const clickedTeam = isTeam1Button ? teamA : isTeam2Button ? teamB : undefined;
    if (!clickedTeam || !clickedTeam.captain_discord_id || clickedTeam.captain_discord_id !== interaction.user.id) {
      return interaction.followUp({ content: tBot(lang, "score.onlyOpponentCanValidate"), ephemeral: true });
    }

    // 2. SCR-05 : seul un score en attente de validation peut être validé ou contesté (vieux message, double-clic, score forcé par un TO).
    if (match.status !== "WAITING_VALIDATION") {
      return this.rejectProcessedClick(interaction, lang, matchId, match.status);
    }

    // 3. SCR-04 (fail-closed) : déduire l'équipe adverse légitime depuis reported_by_team_id en base.
    const reportedByTeam1 = match.reported_by_team_id !== null && match.reported_by_team_id === match.team1_id;
    const reportedByTeam2 = match.reported_by_team_id !== null && match.reported_by_team_id === match.team2_id;
    if (!reportedByTeam1 && !reportedByTeam2) {
      logger.warn(
        `[ScoreService] Bouton refusé sur le match ${matchId} : reported_by_team_id incohérent (${String(match.reported_by_team_id)}).`,
      );
      return interaction.followUp({ content: tBot(lang, "score.onlyOpponentCanValidate"), ephemeral: true });
    }

    const expectedOpponentTeamId = reportedByTeam1 ? match.team2_id : match.team1_id;
    if (!expectedOpponentTeamId || expectedCaptainTeamId !== expectedOpponentTeamId) {
      return interaction.followUp({ content: tBot(lang, "score.onlyOpponentCanValidate"), ephemeral: true });
    }

    const isEphemeralMessage = Boolean(interaction.message.flags?.has(MessageFlags.Ephemeral));
    const expectedGuildId = org.discordGuildId ?? interaction.guildId ?? "";
    const resolvePublicTargetChannel = async (): Promise<TextChannel | undefined> => {
      if (isEphemeralMessage && expectedGuildId) {
        const matchChannel = await this.resolveMatchChannel(match, interaction.client, {
          expectedGuildId,
          ...(typeof phase?.discord_channel_id === "string" ? { phaseChannelId: phase.discord_channel_id } : {}),
        }).catch((err: unknown) => {
          logger.warn(`[ScoreService] Impossible de résoudre le salon du match ${matchId}:`, err);
          return undefined;
        });
        if (matchChannel) return matchChannel;
      }
      return interaction.channel && "send" in interaction.channel
        ? (interaction.channel as TextChannel)
        : undefined;
    };

    if (action === "deny") {
      const outcome = await this.transitionFromWaitingValidation(matchId, { status: "CONTESTED" });
      if (outcome === "error") return interaction.followUp({ content: tBot(lang, "score.updateError"), ephemeral: true });
      if (outcome === "already_processed") return this.rejectProcessedClick(interaction, lang, matchId, "WAITING_VALIDATION");

      const toRoleId = typeof org.discordConfig?.to_role_id === "string" ? org.discordConfig.to_role_id : null;
      const toPing = toRoleId ? `<@&${toRoleId}>` : tBot(lang, "score.toFallback");

      const embedBase = interaction.message.embeds[0];
      if (!embedBase) return interaction.editReply({ content: tBot(lang, "score.originalEmbedNotFound"), components: [] });

      const updatedEmbed = EmbedBuilder.from(embedBase)
        .setTitle(tBot(lang, "score.scoreContestedTitle"))
        .setColor(0xff0000)
        .setFooter({ text: tBot(lang, "score.scoreContestedFooter") });

      const contestedContent = tBot(lang, "score.scoreContestedContent", { toPing });
      await interaction.editReply({ content: contestedContent, embeds: [updatedEmbed], components: [] });

      // Si la contestation provient du message éphémère de /score, un editReply ne ping pas les TO : on relaye dans le salon du match (ou courant).
      if (isEphemeralMessage) {
        const targetChannel = await resolvePublicTargetChannel();
        if (targetChannel) {
          await targetChannel.send({ content: contestedContent, embeds: [updatedEmbed] }).catch((err: unknown) => {
            logger.warn(`[ScoreService] Échec d'alerte publique @TO lors de la contestation du match ${matchId}:`, err);
          });
        }
      }
    } else {
      const score1 = match.team1_score ?? 0;
      const score2 = match.team2_score ?? 0;
      let winnerId: string | null = null;
      let loserId: string | null = null;

      if (score1 > score2) {
        winnerId = match.team1_id;
        loserId = match.team2_id;
      } else if (score2 > score1) {
        winnerId = match.team2_id;
        loserId = match.team1_id;
      }

      const outcome = await this.transitionFromWaitingValidation(matchId, { status: "COMPLETED" });
      if (outcome === "error") return interaction.followUp({ content: tBot(lang, "score.updateError"), ephemeral: true });
      // Un clic concurrent a gagné la transition : aucune progression ni recalcul de classement.
      if (outcome === "already_processed") return this.rejectProcessedClick(interaction, lang, matchId, "WAITING_VALIDATION");

      const teamName = clickedTeam.name || tBot(lang, "score.unknownTeam");
      const discordCfg = readTournamentDiscordConfig(resolved.tournament.discord_config);
      const unknownTeam = tBot(lang, "score.unknownTeam");
      const team1Name = teamA?.name || unknownTeam;
      const team2Name = teamB?.name || unknownTeam;
      const winnerName = score1 > score2 ? team1Name : score2 > score1 ? team2Name : "";
      const validatedDescription = discordCfg.templates.match_result
        ? renderAnnouncementTemplate(discordCfg.templates.match_result, {
            tournamentName: resolved.tournament.name ?? "",
            phaseName: phase?.name || tBot(lang, "score.unknownPhase"),
            team1: team1Name,
            team2: team2Name,
            score1,
            score2,
            winner: winnerName,
          })
        : tBot(lang, "score.scoreValidatedDesc", { teamName: sanitizeDiscordMentions(teamName), score1, score2 });

      const embedBase = interaction.message.embeds[0];
      let updatedEmbed: EmbedBuilder | null = null;
      if (embedBase) {
        updatedEmbed = EmbedBuilder.from(embedBase)
          .setTitle(tBot(lang, "score.scoreValidatedTitle"))
          .setColor(0x00ff00)
          .setDescription(truncateDiscordText(validatedDescription, DISCORD_EMBED_DESCRIPTION_MAX_LENGTH))
          .setFooter({ text: tBot(lang, "score.scoreValidatedFooter") });

        await interaction.editReply({
          content: tBot(lang, "score.matchFinished"),
          embeds: [updatedEmbed],
          components: [],
          allowedMentions: NO_DISCORD_MENTIONS,
        });
      } else {
        await interaction.editReply({
          content: tBot(lang, "score.scoreValidatedShort"),
          components: [],
          allowedMentions: NO_DISCORD_MENTIONS,
        });
      }

      // Si la validation provient du message éphémère de /score, publier la confirmation dans le salon du match (AUD-ARC-01 / DISC-20).
      const publicTargetChannel = isEphemeralMessage ? await resolvePublicTargetChannel() : undefined;
      if (isEphemeralMessage && publicTargetChannel && discordCfg.modules.announce_match_results) {
        const publicPayload = updatedEmbed
          ? { content: tBot(lang, "score.matchFinished"), embeds: [updatedEmbed], allowedMentions: NO_DISCORD_MENTIONS }
          : { content: tBot(lang, "score.scoreValidatedShort"), allowedMentions: NO_DISCORD_MENTIONS };
        await publicTargetChannel.send(publicPayload).catch((err: unknown) => {
          logger.warn(`[ScoreService] Échec d'annonce publique du score validé pour le match ${matchId}:`, err);
        });
      }

      // Leaderboard calculation for group matches
      if (match.group_id) {
        LeaderboardService.calculateGroupStandings(match.group_id).catch(console.error);
      }

      await IntegrationBus.emit("onMatchCompleted", {
        organizationId: org.id,
        ...(typeof match.phase_id === "string" ? { phaseId: match.phase_id } : {}),
        matchId,
        discordClient: interaction.client,
        data: {
          source: "DISCORD" satisfies MatchCompletionSource,
          status: "COMPLETED",
          team1_score: score1,
          team2_score: score2,
        },
      });

      // Auto-routing in bracket : en flux éphémère (/score), préférer le salon de match/phase résolu plutôt que le salon de commande.
      let progression: ProgressionOutcome = "PROGRESSED";
      if (isEphemeralMessage) {
        progression = publicTargetChannel
          ? await this.progressTeamsAfterScore(match, publicTargetChannel, winnerId, loserId, interaction.client)
          : await this.progressTeamsAfterScore(match, undefined, winnerId, loserId, interaction.client, { expectedGuildId });
      } else if (interaction.channel && "send" in interaction.channel) {
        progression = await this.progressTeamsAfterScore(match, interaction.channel as TextChannel, winnerId, loserId, interaction.client);
      }
      // SCR-07 : le score reste validé ; le capitaine est prévenu que le placement au match suivant attend un TO.
      if (progression === BRACKET_PROGRESSION_FAILED) {
        await interaction
          .followUp({ content: tBot(lang, "score.progressionFailed"), ephemeral: true })
          .catch((err: unknown) => logger.warn(`[ScoreService] Échec d'avertissement de progression pour ${matchId}:`, err));
      }
    }
  }

  /**
   * Transition atomique WAITING_VALIDATION ➜ COMPLETED | CONTESTED (SCR-05).
   * Le filtre sur le statut fait de l'update un verrou : un seul clic concurrent modifie la ligne.
   */
  private static async transitionFromWaitingValidation(matchId: string, update: MatchValidationUpdate): Promise<"applied" | "already_processed" | "error"> {
    const { data, error } = await supabase
      .from("matches")
      .update(update)
      .eq("id", matchId)
      .eq("status", "WAITING_VALIDATION")
      .select("id");

    if (error) {
      logger.error(`[ScoreService] Échec de la transition ${update.status} du match ${matchId}:`, error);
      return "error";
    }
    return data && data.length > 0 ? "applied" : "already_processed";
  }

  /** Clic sur un score déjà traité : refus éphémère, et retrait des boutons restés actifs sur le message d'origine. */
  private static async rejectProcessedClick(interaction: ButtonInteraction, lang: BotLocale, matchId: string, status: string) {
    logger.warn(`[ScoreService] Clic ignoré sur le match ${matchId} (statut ${status}) : score déjà traité.`);
    await interaction.followUp({ content: tBot(lang, 'score.alreadyProcessed'), ephemeral: true });
    await interaction.editReply({ components: [] });
  }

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
      logger.warn(`[ScoreService] Salon ${channelId} ignoré : n'appartient pas au serveur lié.`);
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
            tournaments?: ScopedTournamentRow | ScopedTournamentRow[] | null;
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
          tourneyRow = (fallbackTourney as ScopedTournamentRow | null) ?? undefined;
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

  public static async advancePhase(
    phaseId: string,
    options: { expectedGuildId?: string | null; discordClient?: unknown } = {},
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

  /**
   * SCR-07 : progression lancée APRÈS la persistance du score. Un échec est journalisé et renvoyé à l'appelant,
   * qui informe l'utilisateur sans prétendre que le score n'a pas été enregistré.
   */
  public static async progressTeamsAfterScore(
    ...args: Parameters<typeof ScoreService.progressTeams>
  ): Promise<ProgressionOutcome> {
    try {
      await this.progressTeams(...args);
      return "PROGRESSED";
    } catch (error: unknown) {
      const [match] = args;
      logger.error(`[ScoreService] Progression échouée après validation du score (match=${String(match?.id)}) :`, error);
      return BRACKET_PROGRESSION_FAILED;
    }
  }

  public static async progressTeams(
    match: any,
    channel: TextChannel | undefined,
    winnerId: string | null,
    loserId: string | null,
    discordClient?: any,
    options: { expectedGuildId?: string | null; manualAdvance?: boolean; preloadedPhase?: ProgressPhaseRow } = {},
  ): Promise<void> {
    await this.executeProgressTeams(match, channel, winnerId, loserId, discordClient, options);
  }

  private static async executeProgressTeams(
    match: any,
    channel: TextChannel | undefined,
    winnerId: string | null,
    loserId: string | null,
    discordClient?: any,
    options: { expectedGuildId?: string | null; manualAdvance?: boolean; preloadedPhase?: ProgressPhaseRow } = {},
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
      cachedChannel = await this.resolveMatchChannel(match, client, {
        expectedGuildId,
        ...(typeof phase?.discord_channel_id === "string" ? { phaseChannelId: phase.discord_channel_id } : {}),
      }).catch((err: unknown) => {
        logger.warn(`[ScoreService] Impossible de résoudre le salon Discord pour le match ${match.id}:`, err);
        return undefined;
      });
      return cachedChannel;
    };

    // 0. Handle Swiss format auto-progression
    if (match.phase_id && phase && phase.format === "SWISS") {
      // Recalculate Swiss standings to make sure they are up-to-date
      await LeaderboardService.calculateSwissStandings(match.phase_id).catch(console.error);

      // SCR-08 : la ronde est close quand tous ses matchs sont terminés (COMPLETED, FF ou BYE).
      const { data: roundMatches } = await supabase
        .from("matches")
        .select("status")
        .eq("phase_id", match.phase_id)
        .eq("round_number", match.round_number);

      if (roundMatches) {
        const isRoundFinished = roundMatches.every(m => isFinishedMatchStatus(m.status));
        if (isRoundFinished) {
          const maxRounds = phase.settings?.swiss_rounds_count || 3;
          const currentRound = match.round_number;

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
                await LifecycleService.syncPhaseChannels(match.phase_id, activeGuildId, client).catch(console.error);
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
                  const tA = (Array.isArray(m.teamA) ? m.teamA[0] : m.teamA) as { name?: string | null; captain_discord_id?: string | null } | null;
                  const tB = (Array.isArray(m.teamB) ? m.teamB[0] : m.teamB) as { name?: string | null; captain_discord_id?: string | null } | null;

                  if (m.status === "BYE") {
                    const taName = tA?.name || unknownTeam;
                    matchesList.push(tBot(lang, 'score.swissMatchBye', { number: m.match_number, name: taName }));
                    pushCaptainPing(tA?.captain_discord_id);
                  } else {
                    const taName = tA?.name || unknownTeam;
                    const tbName = tB?.name || unknownTeam;
                    matchesList.push(tBot(lang, 'score.swissMatchVs', { number: m.match_number, name1: taName, name2: tbName }));
                    pushCaptainPing(tA?.captain_discord_id);
                    pushCaptainPing(tB?.captain_discord_id);
                  }
                });

                embed.addFields({ name: tBot(lang, 'score.swissRoundMatchesField'), value: matchesList.join("\n") });

                await targetChannel.send({
                  ...(pings.length > 0 ? { content: tBot(lang, 'score.swissCaptainsPing', { pings: pings.join(" "), round: nextRound }) } : {}),
                  embeds: [embed]
                }).catch((err: unknown) => {
                  logger.warn(`[ScoreService] Échec d'annonce de la ronde suisse ${nextRound}:`, err);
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
                  const t = (Array.isArray(s.team) ? s.team[0] : s.team) as { name?: string | null } | null;
                  const tName = t?.name || unknownTeam;
                  return tBot(lang, 'score.swissStandingLine', { rank: idx + 1, name: tName, points: s.points, wins: s.wins, played: s.played });
                }).join("\n");

                embed.addFields({ name: tBot(lang, 'score.swissStandingsField'), value: standingsText });

                await targetChannel.send({
                  content: tBot(lang, 'score.swissFinishedCongrats'),
                  embeds: [embed]
                }).catch((err: unknown) => {
                  logger.warn(`[ScoreService] Échec d'annonce de fin de ronde suisse:`, err);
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
            logger.warn(`[ScoreService] Échec d'annonce de match nul pour ${match.id}:`, err);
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
      logger.error(`[ScoreService] Échec RPC assign_team_to_match (match=${targetMatchId}, team=${teamId}):`, error);
      throw error;
    }

    if (!result || result.length === 0) {
      logger.info(`[ScoreService] Team ${teamId} could not be assigned to match ${targetMatchId} (already full or conflict)`);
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
          logger.warn(`[ScoreService] Échec d'annonce du match prêt (${team1Id} vs ${team2Id}):`, err);
        });
    }
  }
}
