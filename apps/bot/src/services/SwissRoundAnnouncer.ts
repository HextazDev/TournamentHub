import { EmbedBuilder, type TextChannel } from "discord.js";
import { isSyntheticDiscordId } from "@hub/shared";
import { supabase } from "../lib/supabase";
import { tBot, getPhaseLanguage } from "../i18n";
import { logger } from "../utils/logger";

/** Annonce la ronde suisse qui vient d'être générée et mentionne les capitaines concernés. */
export async function announceNextSwissRound(
  targetChannel: TextChannel,
  phaseId: string,
  currentRound: number,
  nextRound: number,
): Promise<void> {
  const lang = await getPhaseLanguage(targetChannel.guildId, phaseId);
  const unknownTeam = tBot(lang, "score.unknownTeam");
  const { data: nextMatches } = await supabase
    .from("matches")
    .select(`
      id, match_number, status, team1_id, team2_id,
      teamA:teams!matches_team1_id_fkey(name, captain_discord_id),
      teamB:teams!matches_team2_id_fkey(name, captain_discord_id)
    `)
    .eq("phase_id", phaseId)
    .eq("round_number", nextRound);

  if (!nextMatches || nextMatches.length === 0) return;

  const embed = new EmbedBuilder()
    .setTitle(tBot(lang, "score.swissRoundGenerated", { round: nextRound }))
    .setDescription(tBot(lang, "score.swissRoundDesc", { prevRound: currentRound, round: nextRound }))
    .setColor(0x0099ff);

  const pings: string[] = [];
  const matchesList: string[] = [];
  const pushCaptainPing = (captainId: unknown) => {
    if (typeof captainId === "string" && captainId && !isSyntheticDiscordId(captainId)) {
      pings.push(`<@${captainId}>`);
    }
  };

  nextMatches.forEach((m) => {
    const tA = Array.isArray(m.teamA) ? m.teamA[0] : m.teamA;
    const tB = Array.isArray(m.teamB) ? m.teamB[0] : m.teamB;
    const taName = tA?.name || unknownTeam;

    if (m.status === "BYE") {
      matchesList.push(tBot(lang, "score.swissMatchBye", { number: m.match_number ?? "–", name: taName }));
      pushCaptainPing(tA?.captain_discord_id);
    } else {
      const tbName = tB?.name || unknownTeam;
      matchesList.push(tBot(lang, "score.swissMatchVs", { number: m.match_number ?? "–", name1: taName, name2: tbName }));
      pushCaptainPing(tA?.captain_discord_id);
      pushCaptainPing(tB?.captain_discord_id);
    }
  });

  embed.addFields({ name: tBot(lang, "score.swissRoundMatchesField"), value: matchesList.join("\n") });

  await targetChannel
    .send({
      ...(pings.length > 0 ? { content: tBot(lang, "score.swissCaptainsPing", { pings: pings.join(" "), round: nextRound }) } : {}),
      embeds: [embed],
    })
    .catch((err: unknown) => {
      logger.warn(`[PhaseAdvancementService] Échec d'annonce de la ronde suisse ${nextRound}:`, err);
    });
}

/** Annonce le classement final quand toutes les rondes suisses sont jouées, même en progression manuelle. */
export async function announceSwissFinalStandings(
  targetChannel: TextChannel,
  phaseId: string,
  phaseName: string | null,
  maxRounds: number,
): Promise<void> {
  const lang = await getPhaseLanguage(targetChannel.guildId, phaseId);
  const unknownTeam = tBot(lang, "score.unknownTeam");
  const { data: standings } = await supabase
    .from("phase_teams")
    .select(`
      points, wins, draws, played,
      team:teams(name)
    `)
    .eq("phase_id", phaseId)
    .order("points", { ascending: false })
    .order("wins", { ascending: false });

  if (!standings || standings.length === 0) return;

  const embed = new EmbedBuilder()
    .setTitle(tBot(lang, "score.swissFinishedTitle"))
    .setDescription(tBot(lang, "score.swissFinishedDesc", { name: phaseName ?? unknownTeam, rounds: maxRounds }))
    .setColor(0xffd700);

  const standingsText = standings
    .map((s, idx) => {
      const team = Array.isArray(s.team) ? s.team[0] : s.team;
      const teamName = team?.name || unknownTeam;
      return tBot(lang, "score.swissStandingLine", { rank: idx + 1, name: teamName, points: s.points, wins: s.wins, played: s.played });
    })
    .join("\n");

  embed.addFields({ name: tBot(lang, "score.swissStandingsField"), value: standingsText });

  await targetChannel
    .send({
      content: tBot(lang, "score.swissFinishedCongrats"),
      embeds: [embed],
    })
    .catch((err: unknown) => {
      logger.warn(`[PhaseAdvancementService] Échec d'annonce de fin de ronde suisse:`, err);
    });
}
