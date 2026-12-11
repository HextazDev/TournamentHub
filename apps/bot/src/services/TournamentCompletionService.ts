import { Client, EmbedBuilder, type TextChannel } from 'discord.js';
import { toJsonObject } from '../lib/json';
import { supabase } from '../lib/supabase';
import { tBot, getGuildLanguage } from '../i18n';
import { assertChannelInGuild } from '../utils/discordChannel';
import { DISCORD_EMBED_DESCRIPTION_MAX_LENGTH, DISCORD_EMBED_TITLE_MAX_LENGTH, NO_DISCORD_MENTIONS, resolveTournamentPublicUrl } from '../utils/discordAnnouncement';
import { truncateDiscordText } from '../utils/discordText';
import {
  compareStandingsExtended,
  computeStandings,
  mergeTournamentDiscordConfig,
  readTournamentDiscordConfig,
  renderAnnouncementTemplate,
  resolveGroupPoints,
  sanitizeDiscordMentions,
  STANDINGS_MATCH_STATUSES,
  type StandingsMatch,
} from '@hub/shared';

/** DISC-21 (#142) : annonce de clôture et podium d'un tournoi terminé dans le salon d'annonces. */
export class TournamentCompletionService {
  /**
   * DISC-21 (#142) : Annonce de clôture / podium du tournoi dans `announcement_channel_id`.
   * Respecte `modules.announce_tournament_end`, `templates.tournament_end`, l'anti-mention (`DISC-19`)
   * et l'idempotence (`end_announcement_message_id`) lors d'un rejeu `integrations/sync`.
   */
  static async announceTournamentCompleted(
    tournamentId: string,
    guildId: string,
    discordClient: Client,
  ): Promise<boolean> {
    const { data: tournament, error } = await supabase
      .from('tournaments')
      .select('id, organization_id, name, discord_config')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw error;
    if (!tournament) return false;

    const discordCfg = readTournamentDiscordConfig(tournament.discord_config);
    if (!discordCfg.modules.announce_tournament_end || !discordCfg.announcement_channel_id) {
      return false;
    }

    const channel = (await discordClient.channels.fetch(discordCfg.announcement_channel_id).catch(() => null)) as TextChannel | null;
    if (!channel || !channel.isTextBased()) {
      throw new Error(`Impossible de trouver le salon d'annonces Discord ${discordCfg.announcement_channel_id}.`);
    }
    assertChannelInGuild(channel, guildId, discordCfg.announcement_channel_id);

    // Idempotence sur rejeu (DISC-21) : si le message existe encore, ne pas republier.
    if (
      discordCfg.end_announcement_message_id &&
      (await channel.messages.fetch(discordCfg.end_announcement_message_id).catch(() => null))
    ) {
      return false;
    }

    const lang = await getGuildLanguage(guildId, tournamentId);
    const podiumNames = await TournamentCompletionService.resolveTournamentPodium(tournamentId);
    const medals = ['🥇', '🥈', '🥉'] as const;
    const winner = podiumNames[0] ?? '';
    const podium = podiumNames
      .slice(0, 3)
      .map((teamName, idx) =>
        tBot(lang, 'lifecycle.podiumLine', {
          medal: medals[idx] ?? '🏅',
          rank: idx + 1,
          name: sanitizeDiscordMentions(teamName),
        }),
      )
      .join('\n');

    const url = await resolveTournamentPublicUrl(tournament.organization_id, tournamentId);
    const rawDescription = discordCfg.templates.tournament_end
      ? renderAnnouncementTemplate(discordCfg.templates.tournament_end, {
          tournamentName: tournament.name,
          winner,
          podium,
          url,
        })
      : winner
        ? tBot(lang, 'lifecycle.tournamentEndedDescWithWinner', {
            name: sanitizeDiscordMentions(String(tournament.name ?? '')),
            winner: sanitizeDiscordMentions(winner),
            podium,
          })
        : tBot(lang, 'lifecycle.tournamentEndedDescNoWinner', {
            name: sanitizeDiscordMentions(String(tournament.name ?? '')),
          });

    const embed = new EmbedBuilder()
      .setTitle(
        truncateDiscordText(
          tBot(lang, 'lifecycle.tournamentEndedTitle', { name: sanitizeDiscordMentions(String(tournament.name ?? '')) }),
          DISCORD_EMBED_TITLE_MAX_LENGTH,
        ),
      )
      .setDescription(truncateDiscordText(rawDescription, DISCORD_EMBED_DESCRIPTION_MAX_LENGTH))
      .setColor(0xf59e0b);

    const msg = await channel.send({ embeds: [embed], allowedMentions: NO_DISCORD_MENTIONS });
    const { error: saveError } = await supabase
      .from('tournaments')
      .update({
        discord_config: toJsonObject(
          mergeTournamentDiscordConfig(tournament.discord_config, {
            end_announcement_message_id: msg.id,
          }),
        ),
      })
      .eq('id', tournamentId);
    if (saveError) throw saveError;
    return true;
  }

  /**
   * Déduit le podium du tournoi depuis la dernière phase (topologie bracket réelle ou classement officiel `@hub/shared`).
   * Renvoie [] si la finale n'est pas jouée, sur une phase multi-poules sans phase finale, ou sans résultat.
   */
  private static async resolveTournamentPodium(tournamentId: string): Promise<string[]> {
    const { data: phases, error: phasesErr } = await supabase
      .from('phases')
      .select('id, format, phase_order, settings')
      .eq('tournament_id', tournamentId);
    if (phasesErr) throw phasesErr;
    const phaseRows = (phases ?? []) as {
      id: string;
      format?: string | null;
      phase_order?: number | null;
      settings?: Record<string, unknown> | null;
    }[];
    if (phaseRows.length === 0) return [];

    const finalPhase = [...phaseRows].sort((a, b) => (b.phase_order ?? 0) - (a.phase_order ?? 0))[0];
    if (!finalPhase) return [];

    const rankedTeamIds: string[] = [];
    const pushUnique = (id: string | null | undefined) => {
      if (typeof id === 'string' && id.length > 0 && !rankedTeamIds.includes(id)) {
        rankedTeamIds.push(id);
      }
    };

    if (finalPhase.format === 'SINGLE_ELIM' || finalPhase.format === 'DOUBLE_ELIM') {
      const { data: matches, error: matchesErr } = await supabase
        .from('matches')
        .select('id, round_number, match_number, team1_id, team2_id, team1_score, team2_score, status, next_match_winner_id, next_match_loser_id')
        .eq('phase_id', finalPhase.id);
      if (matchesErr) throw matchesErr;

      type BracketMatchRow = {
        id?: string | null;
        round_number?: number | null;
        match_number?: number | null;
        team1_id?: string | null;
        team2_id?: string | null;
        team1_score?: number | null;
        team2_score?: number | null;
        status?: string | null;
        next_match_winner_id?: string | null;
        next_match_loser_id?: string | null;
      };
      const allMatches = (matches ?? []) as BracketMatchRow[];
      const isDecided = (m: BracketMatchRow): boolean =>
        (m.status === 'COMPLETED' || m.status === 'FF') &&
        Boolean(m.team1_id && m.team2_id) &&
        (m.team1_score ?? 0) !== (m.team2_score ?? 0);
      const getWinner = (m: BracketMatchRow) => ((m.team1_score ?? 0) > (m.team2_score ?? 0) ? m.team1_id : m.team2_id);
      const getLoser = (m: BracketMatchRow) => ((m.team1_score ?? 0) > (m.team2_score ?? 0) ? m.team2_id : m.team1_id);

      const hasBracketLinks = allMatches.some(
        (m) => typeof m.next_match_winner_id === 'string' && m.next_match_winner_id.length > 0,
      );
      const candidates = hasBracketLinks
        ? allMatches.filter((m) => !m.next_match_winner_id)
        : allMatches;

      const sortedCandidates = [...candidates].sort((a, b) => {
        // En Double Elimination (BracketGeneratorService), la Grande Finale porte le round_number 21
        // même si un Losers Bracket > 64 équipes atteint le round 22+.
        if (finalPhase.format === 'DOUBLE_ELIM') {
          const aIsGf = a.round_number === 21 ? 1 : 0;
          const bIsGf = b.round_number === 21 ? 1 : 0;
          if (bIsGf !== aIsGf) return bIsGf - aIsGf;
        }
        const roundDiff = (b.round_number ?? 0) - (a.round_number ?? 0);
        if (roundDiff !== 0) return roundDiff;
        return (b.match_number ?? 0) - (a.match_number ?? 0);
      });

      const finalMatch = sortedCandidates[0];
      // Ne jamais couronner une demi-finale ou un match intermédiaire si la vraie finale n'est pas jouée.
      if (finalMatch && isDecided(finalMatch)) {
        pushUnique(getWinner(finalMatch));
        pushUnique(getLoser(finalMatch));

        if (finalPhase.format === 'DOUBLE_ELIM') {
          // 3e place déterministe : perdant de la finale du Losers Bracket (qui alimente la GF sans next_match_loser_id).
          const lbFinal = hasBracketLinks && finalMatch.id
            ? allMatches.find(
                (m) => m.next_match_winner_id === finalMatch.id && !m.next_match_loser_id && isDecided(m),
              ) ??
              allMatches.find(
                (m) => m.next_match_winner_id === finalMatch.id && isDecided(m) && !rankedTeamIds.includes(getLoser(m) ?? ''),
              )
            : [...allMatches]
                .filter((m) => m !== finalMatch && (m.round_number ?? 0) >= 11 && m.round_number !== 21 && isDecided(m))
                .sort((a, b) => (b.round_number ?? 0) - (a.round_number ?? 0) || (b.match_number ?? 0) - (a.match_number ?? 0))[0];
          if (lbFinal) {
            pushUnique(getLoser(lbFinal));
          }
        } else if (hasBracketLinks) {
          // En Single Elim, un 3e rang n'est annoncé que s'il existe une véritable petite finale (match terminal distinct).
          const thirdPlaceMatch = sortedCandidates.slice(1).find((m) => isDecided(m));
          if (thirdPlaceMatch) {
            pushUnique(getWinner(thirdPlaceMatch));
          }
        }
      }
    } else {
      const [{ data: standings, error: ptErr }, { data: phaseMatches, error: mErr }] = await Promise.all([
        supabase
          .from('phase_teams')
          .select('team_id, group_id, points, wins')
          .eq('phase_id', finalPhase.id),
        supabase
          .from('matches')
          .select('team1_id, team2_id, team1_score, team2_score, status, group_id')
          .eq('phase_id', finalPhase.id)
          .in('status', [...STANDINGS_MATCH_STATUSES]),
      ]);
      if (ptErr) throw ptErr;
      if (mErr) throw mErr;

      const ptRows = (standings ?? []) as {
        team_id?: string | null;
        group_id?: string | null;
        points?: number | null;
        wins?: number | null;
      }[];

      // Une phase ROUND_ROBIN multi-poules sans phase finale n'a pas de podium global unique.
      const distinctGroups = new Set(
        ptRows.map((row) => row.group_id).filter((g): g is string => typeof g === 'string' && g.length > 0),
      );
      if (finalPhase.format === 'ROUND_ROBIN' && distinctGroups.size > 1) {
        return [];
      }

      const teamIds = ptRows
        .map((row) => row.team_id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0);
      const validMatches = (phaseMatches ?? []) as StandingsMatch[];

      if (teamIds.length > 0 && validMatches.length > 0) {
        const pointsCfg = resolveGroupPoints(finalPhase.settings ?? null);
        const computed = computeStandings(teamIds, validMatches, pointsCfg);
        const ranked = [...computed.entries()]
          .map(([id, stats]) => ({ id, ...stats }))
          .sort((a, b) =>
            compareStandingsExtended(a, b, {
              matches: validMatches,
              ...(finalPhase.format === 'SWISS' ? { buchholzStandings: computed } : {}),
            }),
          );
        for (const row of ranked.slice(0, 3)) {
          pushUnique(row.id);
        }
      } else {
        const sorted = ptRows
          .filter((row) => (row.points ?? 0) > 0 || (row.wins ?? 0) > 0)
          .sort((a, b) => {
            const ptsDiff = (b.points ?? 0) - (a.points ?? 0);
            if (ptsDiff !== 0) return ptsDiff;
            return (b.wins ?? 0) - (a.wins ?? 0);
          });
        for (const row of sorted.slice(0, 3)) {
          pushUnique(row.team_id);
        }
      }
    }

    if (rankedTeamIds.length === 0) return [];
    const { data: teams, error: teamsErr } = await supabase
      .from('teams')
      .select('id, name')
      .in('id', rankedTeamIds);
    if (teamsErr) throw teamsErr;
    const nameById = new Map(
      ((teams ?? []) as { id: string; name?: string | null }[])
        .filter((t) => typeof t.name === 'string' && t.name.length > 0)
        .map((t) => [t.id, t.name as string]),
    );
    return rankedTeamIds.map((id) => nameById.get(id)).filter((name): name is string => Boolean(name));
  }
}
