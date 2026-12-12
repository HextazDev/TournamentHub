import {
  ModalSubmitInteraction,
  ButtonInteraction,
  ActionRowBuilder,
  StringSelectMenuInteraction,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";
import { supabase } from "../lib/supabase";
import { ScoreValidationHandler } from "./ScoreValidationHandler";
import { buildValidationPrompt, loadScopedActiveMatch, parseStrictScore } from "./ScoreMatchScope";
import { tBot, getGuildLanguage, resolveDiscordFallbackLocale } from "../i18n";
import { logger } from "../utils/logger";
import { readTournamentAutomationSettings, readTournamentDiscordConfig, sanitizeDiscordMentions } from "@hub/shared";
import { truncateDiscordText } from "../utils/discordText";
import { NO_DISCORD_MENTIONS } from "../utils/discordAnnouncement";

const MAX_DISCORD_TEXT_INPUT_LABEL = 45;

/**
 * Interactions Discord de saisie et de validation des scores (`/score`, select menu, modales, boutons).
 * La progression du bracket est déléguée à `PhaseAdvancementService`, les annonces à `MatchAnnouncementService`.
 */
export class ScoreService {
  public static async handleSelectMenu(interaction: StringSelectMenuInteraction) {
    if (interaction.customId !== "select_match_to_score") return;

    const matchId = interaction.values[0];
    const captainId = interaction.user.id;

    // Ne jamais appeler deferReply() avant showModal() : Discord.js lève InteractionAlreadyReplied sinon.
    const resolved = await loadScopedActiveMatch(interaction.guildId, interaction.locale, matchId);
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
      const { embed, row } = buildValidationPrompt(lang, {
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
    const resolved = await loadScopedActiveMatch(interaction.guildId, interaction.locale, matchId);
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
    const { embed, row } = buildValidationPrompt(lang, {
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

  /** Validation ou contestation d'un score par le capitaine adverse (boutons `btn_score_*`). */
  public static handleButton(interaction: ButtonInteraction) {
    return ScoreValidationHandler.handleButton(interaction);
  }
}
