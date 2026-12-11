import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
} from "discord.js";
import { readTournamentAutomationSettings } from "@hub/shared";
import { supabase } from "../lib/supabase";
import { tBot, discordLocalizations, resolveDiscordFallbackLocale, type BotLocale } from "../i18n";
import { resolveOrganization, unwrapSingle, type ResolvedOrganization } from "../utils/tenant";
import { truncateDiscordText } from "../utils/discordText";
import { logger } from "../utils/logger";

const MAX_DISCORD_SELECT_OPTIONS = 25;
const MAX_DISCORD_OPTION_TEXT = 100;
const MAX_DISCORD_PHASE_NAME = 40;
const SCOREABLE_MATCH_STATUSES = ["PENDING", "IN_PROGRESS", "WAITING_VALIDATION"] as const;

interface JoinedTournament {
  id: string;
  organization_id: string;
  status: string;
  checkin_mode?: string | null;
  automation_settings?: unknown;
}

interface CaptainTeamRow {
  id: string;
  name: string;
  tournaments: JoinedTournament | JoinedTournament[] | null;
}

interface JoinedTeamName {
  name: string | null;
}

interface JoinedPhase {
  name: string | null;
  tournaments: JoinedTournament | JoinedTournament[] | null;
}

interface ScoreableMatchRow {
  id: string;
  round_number: number | null;
  match_number: number | null;
  team1_id: string | null;
  team2_id: string | null;
  team1_score: number | null;
  team2_score: number | null;
  status: string;
  reported_by_team_id: string | null;
  team1: JoinedTeamName | JoinedTeamName[] | null;
  team2: JoinedTeamName | JoinedTeamName[] | null;
  phases: JoinedPhase | JoinedPhase[] | null;
}

export const data = new SlashCommandBuilder()
  .setName("score")
  .setDescription(tBot("en", "score.commandDescription"))
  .setDescriptionLocalizations(discordLocalizations("score.commandDescription"));

export async function execute(interaction: ChatInputCommandInteraction) {
  if (!interaction.guildId) {
    return interaction.reply({
      content: tBot(resolveDiscordFallbackLocale(interaction.locale), "score.serverOnly"),
      ephemeral: true,
    });
  }

  let org: ResolvedOrganization | null;
  try {
    org = await resolveOrganization(interaction.guildId);
  } catch (err: unknown) {
    logger.error(`[score] Échec de résolution d'organisation pour le serveur ${interaction.guildId}:`, err);
    return interaction.reply({
      content: tBot(resolveDiscordFallbackLocale(interaction.locale), "common.commandError"),
      ephemeral: true,
    });
  }

  if (!org || !org.discordEnabled) {
    const lang: BotLocale = org?.language ?? resolveDiscordFallbackLocale(interaction.locale);
    return interaction.reply({
      content: tBot(lang, "score.discordNotConfigured"),
      ephemeral: true,
    });
  }

  const lang: BotLocale = org.language;
  const captainId = interaction.user.id;

  // 1. Trouver les équipes où l'utilisateur est capitaine dans l'organisation du serveur courant (SEC-01)
  const { data: teamsData, error: teamsError } = await supabase
    .from("teams")
    .select("id, name, tournaments!inner(id, organization_id, status)")
    .eq("captain_discord_id", captainId)
    .eq("tournaments.organization_id", org.id);

  if (teamsError) {
    logger.error(`[score] Échec de lecture des équipes du capitaine ${captainId} (org ${org.id}):`, teamsError);
    return interaction.reply({ content: tBot(lang, "common.commandError"), ephemeral: true });
  }

  const teams = (teamsData ?? []) as CaptainTeamRow[];
  if (teams.length === 0) {
    return interaction.reply({ content: tBot(lang, "score.notCaptainOfAnyTeam"), ephemeral: true });
  }

  const activeTeamIds = teams
    .filter((team) => {
      const tourney = unwrapSingle(team.tournaments);
      return tourney?.organization_id === org.id && tourney.status === "ACTIVE";
    })
    .map((team) => team.id);

  if (activeTeamIds.length === 0) {
    return interaction.reply({ content: tBot(lang, "score.noPendingMatch"), ephemeral: true });
  }

  // 2. Requêtes jointes sans N+1 ni interpolation `.or()` (SEC-43), bornées aux tournois ACTIVE de l'organisation
  const matchSelect =
    "id, round_number, match_number, team1_id, team2_id, team1_score, team2_score, status, reported_by_team_id, team1:team1_id(name), team2:team2_id(name), phases!inner(name, tournaments!inner(id, organization_id, status, checkin_mode, automation_settings))";

  const queryMatchesBySlot = (slot: "team1_id" | "team2_id") =>
    supabase
      .from("matches")
      .select(matchSelect)
      .in("status", [...SCOREABLE_MATCH_STATUSES])
      .not("team1_id", "is", null)
      .not("team2_id", "is", null)
      .in(slot, activeTeamIds)
      .eq("phases.tournaments.organization_id", org.id)
      .eq("phases.tournaments.status", "ACTIVE")
      .order("round_number", { ascending: true })
      .order("match_number", { ascending: true });

  const [slot1Res, slot2Res] = await Promise.all([
    queryMatchesBySlot("team1_id"),
    queryMatchesBySlot("team2_id"),
  ]);

  if (slot1Res.error || slot2Res.error) {
    logger.error(
      `[score] Échec de lecture des matchs actifs pour ${captainId} (org ${org.id}):`,
      slot1Res.error ?? slot2Res.error,
    );
    return interaction.reply({ content: tBot(lang, "common.commandError"), ephemeral: true });
  }

  const activeTeamSet = new Set(activeTeamIds);
  const uniqueMatches = new Map<string, ScoreableMatchRow>();
  const combinedRows = [
    ...((slot1Res.data ?? []) as ScoreableMatchRow[]),
    ...((slot2Res.data ?? []) as ScoreableMatchRow[]),
  ];

  for (const match of combinedRows) {
    if (!match.id || !match.team1_id || !match.team2_id) continue;
    if (!activeTeamSet.has(match.team1_id) && !activeTeamSet.has(match.team2_id)) continue;
    const phase = unwrapSingle(match.phases);
    const tourney = unwrapSingle(phase?.tournaments);
    if (tourney?.organization_id !== org.id || tourney.status !== "ACTIVE") continue;
    uniqueMatches.set(match.id, match);
  }

  const captainMatches = Array.from(uniqueMatches.values()).sort((a, b) => {
    const roundDiff = (a.round_number ?? Number.MAX_SAFE_INTEGER) - (b.round_number ?? Number.MAX_SAFE_INTEGER);
    if (roundDiff !== 0) return roundDiff;
    return (a.match_number ?? Number.MAX_SAFE_INTEGER) - (b.match_number ?? Number.MAX_SAFE_INTEGER);
  });

  if (captainMatches.length === 0) {
    return interaction.reply({ content: tBot(lang, "score.noPendingMatch"), ephemeral: true });
  }

  const displayedMatches = captainMatches.slice(0, MAX_DISCORD_SELECT_OPTIONS);
  const unknownTeam = tBot(lang, "score.unknownTeam");
  const unknownPhase = tBot(lang, "score.unknownPhase");

  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId("select_match_to_score")
    .setPlaceholder(tBot(lang, "score.selectPlaceholder"));

  for (const match of displayedMatches) {
    const isTeam1 = match.team1_id !== null && activeTeamSet.has(match.team1_id);
    const myTeamId = isTeam1 ? match.team1_id : match.team2_id;
    const oppTeam = unwrapSingle(isTeam1 ? match.team2 : match.team1);
    const oppName = oppTeam?.name || unknownTeam;
    const phase = unwrapSingle(match.phases);
    const phaseName = truncateDiscordText(phase?.name || unknownPhase, MAX_DISCORD_PHASE_NAME);

    const label = truncateDiscordText(
      tBot(lang, "score.matchOptionLabel", {
        phase: phaseName,
        round: match.round_number ?? 1,
        opponent: oppName,
      }),
      MAX_DISCORD_OPTION_TEXT,
    );

    let description: string;
    if (match.status === "WAITING_VALIDATION") {
      const scoreParams = {
        number: match.match_number ?? "?",
        score1: match.team1_score ?? 0,
        score2: match.team2_score ?? 0,
      };
      const tourney = unwrapSingle(phase?.tournaments);
      const isToApprovalOnly =
        tourney !== undefined && readTournamentAutomationSettings(tourney).score_validation === "TO_APPROVAL_ONLY";
      description = isToApprovalOnly
        ? tBot(lang, "score.matchOptionWaitingTo", scoreParams)
        : match.reported_by_team_id === myTeamId
          ? tBot(lang, "score.matchOptionWaitingOpponent", scoreParams)
          : tBot(lang, "score.matchOptionToValidate", scoreParams);
    } else {
      description = tBot(lang, "score.matchOptionDescription", { number: match.match_number ?? "?" });
    }

    selectMenu.addOptions(
      new StringSelectMenuOptionBuilder()
        .setLabel(label)
        .setDescription(truncateDiscordText(description, MAX_DISCORD_OPTION_TEXT))
        .setValue(match.id),
    );
  }

  const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(selectMenu);
  const promptContent =
    captainMatches.length > MAX_DISCORD_SELECT_OPTIONS
      ? tBot(lang, "score.selectPromptTruncated", {
          shown: displayedMatches.length,
          total: captainMatches.length,
        })
      : tBot(lang, "score.selectPrompt");

  await interaction.reply({
    content: promptContent,
    components: [row],
    ephemeral: true,
  });
}
