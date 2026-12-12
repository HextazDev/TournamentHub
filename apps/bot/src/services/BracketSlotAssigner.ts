import type { TextChannel } from "discord.js";
import { isSyntheticDiscordId } from "@hub/shared";
import { supabase } from "../lib/supabase";
import { tBot, getGuildLanguage } from "../i18n";
import { logger } from "../utils/logger";

function formatBracketCaptainMention(captainId: string | null | undefined): string {
  if (!captainId || isSyntheticDiscordId(captainId)) return "";
  return ` (<@${captainId}>)`;
}

/**
 * Place une équipe dans le match suivant du bracket et annonce ce match quand ses deux équipes sont connues.
 * Renvoie `false` si la place était déjà prise (relance idempotente).
 */
export async function assignTeamToNextMatch(
  targetMatchId: string,
  teamId: string,
  getChannel: () => Promise<TextChannel | undefined>,
): Promise<boolean> {
  // SCR-07 : assignation exclusivement atomique via RPC (aucun fallback lecture/écriture non atomique)
  const { data: result, error } = await supabase.rpc("assign_team_to_match", {
    p_target_match_id: targetMatchId,
    p_team_id: teamId,
  });

  if (error) {
    logger.error(`[PhaseAdvancementService] Échec RPC assign_team_to_match (match=${targetMatchId}, team=${teamId}):`, error);
    throw error;
  }

  if (!result || result.length === 0) {
    logger.info(`[PhaseAdvancementService] Team ${teamId} could not be assigned to match ${targetMatchId} (already full or conflict)`);
    return false;
  }

  // Check if the match is now fully assigned after our atomic operation
  const { data: updatedMatch } = await supabase.from("matches").select("team1_id, team2_id").eq("id", targetMatchId).single();
  if (updatedMatch?.team1_id && updatedMatch?.team2_id) {
    await notifyMatchReady(updatedMatch.team1_id, updatedMatch.team2_id, await getChannel());
  }
  return true;
}

async function notifyMatchReady(team1Id: string, team2Id: string, channel: TextChannel | undefined): Promise<void> {
  if (!channel) return;
  const [{ data: ta }, { data: tb }] = await Promise.all([
    supabase.from("teams").select("captain_discord_id, name, tournament_id").eq("id", team1Id).single(),
    supabase.from("teams").select("captain_discord_id, name").eq("id", team2Id).single(),
  ]);

  if (ta && tb) {
    const lang = await getGuildLanguage(channel.guildId, ta.tournament_id);
    await channel
      .send(
        tBot(lang, "score.newBracketMatch", {
          team1: ta.name,
          cap1: formatBracketCaptainMention(ta.captain_discord_id),
          team2: tb.name,
          cap2: formatBracketCaptainMention(tb.captain_discord_id),
        }),
      )
      .catch((err: unknown) => {
        logger.warn(`[PhaseAdvancementService] Échec d'annonce du match prêt (${team1Id} vs ${team2Id}):`, err);
      });
  }
}
