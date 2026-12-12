import {
  ModalSubmitInteraction,
  ButtonInteraction,
  EmbedBuilder,
  ActionRowBuilder,
  TextChannel,
  StringSelectMenuInteraction,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags,
} from "discord.js";
import { supabase } from "../lib/supabase";
import { LeaderboardService } from "./LeaderboardService";
import { IntegrationBus } from "./IntegrationBus";
import { MatchAnnouncementService, type MatchCompletionSource } from "./MatchAnnouncementService";
import { PhaseAdvancementService } from "./PhaseAdvancementService";
import { buildValidationPrompt, loadScopedActiveMatch, parseStrictScore } from "./ScoreMatchScope";
import { tBot, getGuildLanguage, resolveDiscordFallbackLocale, type BotLocale } from "../i18n";
import { logger } from "../utils/logger";
import {
  BRACKET_PROGRESSED,
  BRACKET_PROGRESSION_FAILED,
  STANDINGS_RECALC_FAILED,
  readTournamentAutomationSettings,
  readTournamentDiscordConfig,
  renderAnnouncementTemplate,
  sanitizeDiscordMentions,
  type ProgressionOutcome,
} from "@hub/shared";
import { truncateDiscordText } from "../utils/discordText";
import { DISCORD_EMBED_DESCRIPTION_MAX_LENGTH, NO_DISCORD_MENTIONS } from "../utils/discordAnnouncement";

type MatchValidationUpdate = { status: "COMPLETED" } | { status: "CONTESTED" };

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
    const resolved = await loadScopedActiveMatch(interaction.guildId, interaction.locale, matchId);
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
        const matchChannel = await MatchAnnouncementService.resolveMatchChannel(match, interaction.client, {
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

      // Leaderboard calculation for group matches.
      // LB-10 (#191) : un recalcul en échec garde l'ancien classement (journalisé par LeaderboardService) ;
      // le score reste validé et le capitaine est averti en éphémère (best-effort, comme SCR-07).
      if (match.group_id) {
        const standings = await LeaderboardService.calculateGroupStandings(match.group_id);
        if (standings === STANDINGS_RECALC_FAILED) {
          await interaction.followUp({ content: tBot(lang, "score.standingsFailedEphemeral"), ephemeral: true }).catch((err: unknown) => {
            logger.warn(`[ScoreService] Échec de l'avertissement éphémère de classement non recalculé pour le match ${matchId}:`, err);
          });
        }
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
      // SCR-07 (#179) : le score est déjà COMPLETED ; un échec de progression alerte les TO dans le salon et le capitaine en éphémère.
      let progression: ProgressionOutcome = BRACKET_PROGRESSED;
      if (isEphemeralMessage) {
        if (publicTargetChannel) {
          progression = await PhaseAdvancementService.progressAfterScore(match, publicTargetChannel, winnerId, loserId, interaction.client);
        } else {
          progression = await PhaseAdvancementService.progressAfterScore(match, undefined, winnerId, loserId, interaction.client, { expectedGuildId });
        }
      } else if (interaction.channel && "send" in interaction.channel) {
        progression = await PhaseAdvancementService.progressAfterScore(match, interaction.channel as TextChannel, winnerId, loserId, interaction.client);
      }
      if (progression === BRACKET_PROGRESSION_FAILED) {
        // Le score est enregistré et les TO déjà alertés : un followUp perdu (interaction expirée) ne doit pas faire croire à un échec.
        await interaction.followUp({ content: tBot(lang, "score.progressionFailedEphemeral"), ephemeral: true }).catch((err: unknown) => {
          logger.warn(`[ScoreService] Échec de l'avertissement éphémère de progression bloquée pour le match ${matchId}:`, err);
        });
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
}
