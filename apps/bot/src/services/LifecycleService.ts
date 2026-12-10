import { Client, Guild, ChannelType, CategoryChannel, PermissionFlagsBits, OverwriteData, PermissionResolvable, EmbedBuilder, type TextChannel } from 'discord.js';
import { supabase } from '../lib/supabase';
import { tBot, getGuildLanguage } from '../i18n';
import { DomainError } from '../utils/serverError';
import { assertChannelInGuild } from '../utils/discordChannel';
import {
  DISCORD_EMBED_DESCRIPTION_MAX_LENGTH,
  DISCORD_EMBED_TITLE_MAX_LENGTH,
  NO_DISCORD_MENTIONS,
  resolveTournamentPublicUrl,
} from '../utils/discordAnnouncement';
import { truncateDiscordText } from '../utils/discordText';
import {
  compareStandingsExtended,
  computeStandings,
  mergeTournamentDiscordConfig,
  readTournamentAutomationSettings,
  readTournamentDiscordConfig,
  renderAnnouncementTemplate,
  resolveGroupPoints,
  sanitizeDiscordMentions,
  STANDINGS_MATCH_STATUSES,
  type LaunchTournamentInput,
  type StandingsMatch,
  type Tournament,
} from '@hub/shared';

function hasPerm(list: PermissionResolvable[] | undefined, bit: bigint): boolean {
  if (!list) return false;
  for (const item of list) {
    if (typeof item === 'bigint' && item === bit) return true;
    if (Array.isArray(item) && item.includes(bit)) return true;
  }
  return false;
}

function permsToEditData(perm: OverwriteData) {
  return {
    ViewChannel: hasPerm(perm.deny as any, PermissionFlagsBits.ViewChannel) ? false : hasPerm(perm.allow as any, PermissionFlagsBits.ViewChannel) ? true : undefined,
    SendMessages: hasPerm(perm.allow as any, PermissionFlagsBits.SendMessages) ? true : hasPerm(perm.deny as any, PermissionFlagsBits.SendMessages) ? false : undefined,
    ReadMessageHistory: hasPerm(perm.allow as any, PermissionFlagsBits.ReadMessageHistory) ? true : undefined,
    ManageChannels: hasPerm(perm.allow as any, PermissionFlagsBits.ManageChannels) ? true : undefined,
  };
}

const DISCORD_UNKNOWN_MEMBER = 10007;
const DISCORD_UNKNOWN_USER = 10013;

/**
 * DISC-09 : un capitaine inscrit sur le Web n'est pas forcément membre du serveur, et Discord refuse toute permission
 * portant sur un identifiant inconnu. Seuls les absents avérés sont écartés : une panne remonte pour rester rejouable.
 */
async function captainsPresentInGuild(guild: Guild, captainIds: readonly string[]): Promise<string[]> {
  const uniqueIds = [...new Set(captainIds)];
  const present = await Promise.all(
    uniqueIds.map(async (id) => {
      try {
        await guild.members.fetch(id);
        return id;
      } catch (error) {
        const code = (error as { code?: unknown }).code;
        if (code === DISCORD_UNKNOWN_MEMBER || code === DISCORD_UNKNOWN_USER) return null;
        throw error;
      }
    }),
  );
  return present.filter((id): id is string => id !== null);
}

const DISCORD_UNKNOWN_CHANNEL = 10003;

function isUnknownChannelError(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code: unknown }).code === DISCORD_UNKNOWN_CHANNEL;
}

export class LifecycleService {
  /**
   * Transition métier du lancement (DISC-02) : la base est l'autorité, sans aucun appel Discord.
   * Les effets externes sont délégués au bus d'intégrations par l'appelant.
   * Les équipes non check-in ne sont jamais retirées sans décision explicite du TO (LCH-01 à LCH-04).
   */
  static async launchTournament(tournamentId: string, options: LaunchTournamentInput = {}): Promise<void> {
    const { data: tournament, error } = await supabase
      .from('tournaments')
      .select('id, status, checkin_mode, automation_settings')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw error;
    if (!tournament) throw new DomainError(404, 'Tournament not found');
    if (tournament.status !== 'DRAFT' && tournament.status !== 'REGISTRATION') {
      throw new DomainError(400, 'Le tournoi ne peut pas être lancé depuis son statut actuel.', { code: 'INVALID_STATUS' });
    }

    const { data: phases, error: phasesError } = await supabase
      .from('phases')
      .select('id')
      .eq('tournament_id', tournamentId);
    if (phasesError) throw phasesError;
    if ((phases ?? []).length === 0) {
      throw new DomainError(400, 'Ajoutez au moins une phase avant de lancer le tournoi.', { code: 'NO_PHASE' });
    }

    const { data: teamRows, error: teamsError } = await supabase
      .from('teams')
      .select('id, is_checked_in')
      .eq('tournament_id', tournamentId);
    if (teamsError) throw teamsError;
    const teams = (teamRows ?? []) as { id: string; is_checked_in: boolean | null }[];
    const automation = readTournamentAutomationSettings(tournament);
    const uncheckedIds = automation.checkin_mode === 'DISABLED' ? [] : teams.filter((t) => !t.is_checked_in).map((t) => t.id);

    if (uncheckedIds.length > 0 && options.uncheckedTeams === undefined) {
      throw new DomainError(409, 'Des équipes inscrites n\'ont pas fait leur check-in.', {
        code: 'UNCHECKED_TEAMS',
        uncheckedCount: uncheckedIds.length,
      });
    }

    const removeIds = options.uncheckedTeams === 'remove' ? uncheckedIds : [];
    if (teams.length - removeIds.length < 2) {
      throw new DomainError(400, 'Il faut au moins 2 équipes pour lancer le tournoi.', { code: 'NOT_ENOUGH_TEAMS' });
    }

    if (removeIds.length > 0) {
      const { data: placed, error: placedError } = await supabase
        .from('phase_teams')
        .select('team_id')
        .in('team_id', removeIds);
      if (placedError) throw placedError;
      if ((placed ?? []).length > 0) {
        throw new DomainError(409, 'Des équipes non check-in sont déjà placées : retirez-les du placement avant de lancer.', {
          code: 'UNCHECKED_TEAMS_PLACED',
        });
      }
    }

    // Transition atomique : un double clic ne lance (et ne purge) qu'une seule fois.
    const { data: launched, error: updateError } = await supabase
      .from('tournaments')
      .update({ status: 'ACTIVE', updated_at: new Date().toISOString() })
      .eq('id', tournamentId)
      .in('status', ['DRAFT', 'REGISTRATION'])
      .select('id');
    if (updateError) throw updateError;
    if (!launched || launched.length === 0) {
      throw new DomainError(400, 'Le tournoi ne peut pas être lancé depuis son statut actuel.', { code: 'INVALID_STATUS' });
    }

    if (removeIds.length > 0) {
      const { error: removeError } = await supabase.from('teams').delete().in('id', removeIds);
      if (removeError) throw removeError;
    }
  }

  /**
   * Effets Discord du lancement, exécutés par le plugin après le commit (INT-01).
   * Idempotent pour le rejeu : une catégorie déjà créée et toujours présente n'est pas recréée.
   */
  static async syncDiscordLaunch(tournamentId: string, guildId: string, discordClient: Client): Promise<void> {
    const { data: tournament, error } = await supabase
      .from('tournaments')
      .select('*')
      .eq('id', tournamentId)
      .single();
    if (error || !tournament) throw new Error('Tournament not found');

    // DISC-20 (#142) : module de création automatique des salons désactivé ➜ aucun salon créé.
    const tournamentDiscordCfg = readTournamentDiscordConfig(tournament.discord_config);
    if (!tournamentDiscordCfg.modules.auto_create_channels) {
      return;
    }

    const guild: Guild | undefined = discordClient.guilds.cache.get(guildId) || await discordClient.guilds.fetch(guildId).catch(() => undefined);
    if (!guild) throw new Error(`Guild ${guildId} not found by bot.`);

    // DISC-10 : seule l'erreur Discord 10003 (Unknown Channel) signifie une catégorie absente ; toute autre panne remonte.
    const existingCategory = tournamentDiscordCfg.category_id
      ? await guild.channels.fetch(tournamentDiscordCfg.category_id).catch((fetchErr: unknown) => {
          if (isUnknownChannelError(fetchErr)) return null;
          throw fetchErr;
        })
      : null;

    if (!existingCategory) {
      await this.createLaunchChannels(tournament, guild, guildId);
    }

    const { data: phases } = await supabase.from('phases').select('id').eq('tournament_id', tournamentId);
    const phaseFailures: unknown[] = [];
    for (const phase of phases ?? []) {
      try {
        await this.syncPhaseChannels(phase.id, guildId, discordClient);
      } catch (err) {
        phaseFailures.push(err);
      }
    }
    if (phaseFailures.length > 0) {
      throw new Error(`${phaseFailures.length} phase(s) non synchronisée(s) sur Discord`, { cause: phaseFailures[0] });
    }
  }

  private static async createLaunchChannels(
    tournament: Pick<Tournament, 'id' | 'name' | 'discord_config'>,
    guild: Guild,
    guildId: string,
  ): Promise<void> {
    const discordCfg = readTournamentDiscordConfig(tournament.discord_config);
    const lang = await getGuildLanguage(guildId, tournament.id);
    const permissions: OverwriteData[] = [
      { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    ];
    if (discordCfg.to_role_id) {
      permissions.push({
        id: discordCfg.to_role_id,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels],
      });
    }
    if (discordCfg.captain_role_id) {
      permissions.push({
        id: discordCfg.captain_role_id,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
        deny: [PermissionFlagsBits.SendMessages],
      });
    }

    const category = await guild.channels.create({
      name: `🏆 ${tournament.name}`,
      type: ChannelType.GuildCategory,
      permissionOverwrites: permissions,
    });

    const { error: categoryError } = await supabase
      .from('tournaments')
      .update({
        discord_config: mergeTournamentDiscordConfig(tournament.discord_config, { category_id: category.id }),
      })
      .eq('id', tournament.id);
    if (categoryError) throw categoryError;

    const infoChannel = await guild.channels.create({
      name: 'informations',
      type: ChannelType.GuildText,
      parent: category.id,
    });
    await infoChannel.send({
      ...(discordCfg.captain_role_id ? { content: `<@&${discordCfg.captain_role_id}>` } : {}),
      embeds: [{
        title: tBot(lang, 'lifecycle.tournamentLaunchedTitle'),
        description: tBot(lang, 'lifecycle.tournamentLaunchedDesc', { name: sanitizeDiscordMentions(tournament.name) }),
        color: 0x3b82f6,
      }],
      allowedMentions: discordCfg.captain_role_id ? { parse: [], roles: [discordCfg.captain_role_id] } : NO_DISCORD_MENTIONS,
    });

    if (discordCfg.announcement_channel_id) {
      const announcement = await guild.channels.fetch(discordCfg.announcement_channel_id).catch(() => null);
      if (announcement?.isTextBased()) {
        assertChannelInGuild(announcement, guildId, discordCfg.announcement_channel_id);
        await announcement.send({
          content: tBot(lang, 'lifecycle.tournamentActiveAnnounce', { name: sanitizeDiscordMentions(tournament.name) }),
          allowedMentions: NO_DISCORD_MENTIONS,
        });
      }
    }
  }

  /** Transition métier de la clôture : un seul passage ACTIVE ➜ COMPLETED, sans appel Discord (LCH-07). */
  static async closeTournament(tournamentId: string): Promise<void> {
    const { data, error } = await supabase
      .from('tournaments')
      .update({ status: 'COMPLETED', updated_at: new Date().toISOString() })
      .eq('id', tournamentId)
      .eq('status', 'ACTIVE')
      .select('id');
    if (error) throw error;
    if (!data || data.length === 0) {
      throw new DomainError(400, 'Seul un tournoi en cours peut être clôturé.', { code: 'INVALID_STATUS' });
    }
  }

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
    const podiumNames = await this.resolveTournamentPodium(tournamentId);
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
        discord_config: mergeTournamentDiscordConfig(tournament.discord_config, {
          end_announcement_message_id: msg.id,
        }),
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

  /** Supprime la catégorie Discord du tournoi et ses salons. Sans effet si elle n'existe plus (10003, rejeu). */
  static async deleteDiscordCategory(tournamentId: string, guildId: string, discordClient: Client): Promise<void> {
    const { data: tournament, error } = await supabase
      .from('tournaments')
      .select('discord_config')
      .eq('id', tournamentId)
      .single();
    if (error || !tournament) throw new Error('Tournament not found');
    const categoryId = readTournamentDiscordConfig(tournament.discord_config).category_id;
    if (!categoryId) return;

    const guild: Guild | undefined = discordClient.guilds.cache.get(guildId) || await discordClient.guilds.fetch(guildId).catch(() => undefined);
    if (!guild) throw new Error(`Guild ${guildId} not found by bot.`);

    const category = await guild.channels.fetch(categoryId).catch((fetchErr: unknown) => {
      if (isUnknownChannelError(fetchErr)) return null;
      throw fetchErr;
    });
    if (category?.type !== ChannelType.GuildCategory) return;

    for (const child of (category as CategoryChannel).children.cache.values()) {
      await child.delete('Tournament Closure');
    }
    await category.delete('Tournament Closure');
  }

  static async syncPhaseChannels(phaseId: string, guildId: string, discordClient: Client): Promise<boolean> {
    try {
      const { data: phase, error: phaseErr } = await supabase
        .from('phases')
        .select(`
          *,
          tournaments ( id, name, discord_config ),
          groups ( id, name, discord_channel_id )
        `)
        .eq('id', phaseId)
        .single();

      if (phaseErr || !phase) throw new Error('Phase not found');

      const tournament = phase.tournaments;
      const tournamentDiscordCfg = readTournamentDiscordConfig(tournament.discord_config);
      if (!tournamentDiscordCfg.modules.auto_create_channels) {
        return false;
      }
      if (!tournamentDiscordCfg.category_id) {
        throw new DomainError(409, 'Tournament does not have an active Discord Category. Please launch the tournament first.');
      }

      const lang = await getGuildLanguage(guildId, tournament.id);

      const guild = discordClient.guilds.cache.get(guildId) || await discordClient.guilds.fetch(guildId).catch(() => undefined);
      if (!guild) throw new Error(`Guild ${guildId} not found.`);

      const { data: ptData, error: ptErr } = await supabase
        .from('phase_teams')
        .select('group_id, teams ( id, captain_discord_id )')
        .eq('phase_id', phaseId);

      if (ptErr) throw ptErr;

      const isSingleChannelPhase = phase.format === 'SINGLE_ELIM' || phase.format === 'DOUBLE_ELIM' || phase.format === 'SWISS';

      const getBasePerms = (): OverwriteData[] => {
        const perms: OverwriteData[] = [
          {
            id: guild.roles.everyone.id,
            deny: [PermissionFlagsBits.ViewChannel],
          }
        ];
        if (tournamentDiscordCfg.to_role_id) {
          perms.push({
            id: tournamentDiscordCfg.to_role_id,
            allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ManageChannels],
          });
        }
        return perms;
      };

      if (isSingleChannelPhase) {
        let channelId = phase.discord_channel_id;
        const perms = getBasePerms();
        const phaseCaptains = (ptData || []).flatMap((pt) => {
          const team = Array.isArray(pt.teams) ? pt.teams[0] : pt.teams;
          return team?.captain_discord_id ? [team.captain_discord_id] : [];
        });
        for (const capId of await captainsPresentInGuild(guild, phaseCaptains)) {
          perms.push({
            id: capId,
            allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory],
          });
        }

        if (!channelId) {
          const prefix = phase.format === 'SWISS' ? 'swiss' : 'bracket';
          const phaseChannel = await guild.channels.create({
            name: `${prefix}-${phase.name.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
            type: ChannelType.GuildText,
            parent: tournamentDiscordCfg.category_id,
            permissionOverwrites: perms,
          });
          channelId = phaseChannel.id;
          await supabase.from('phases').update({ discord_channel_id: channelId }).eq('id', phaseId);
          const welcomeMsg = phase.format === 'SWISS'
            ? tBot(lang, 'lifecycle.swissWelcome', { name: phase.name })
            : tBot(lang, 'lifecycle.bracketWelcome', { name: phase.name });
          await phaseChannel.send(welcomeMsg);
        } else {
          const phaseChannel = guild.channels.cache.get(channelId);
          if (phaseChannel && phaseChannel.isTextBased() && 'permissionOverwrites' in phaseChannel) {
            // Delete stale member overwrites
            const activeMemberIds = new Set(perms.map(p => p.id));
            for (const [overwriteId, overwrite] of phaseChannel.permissionOverwrites.cache.entries()) {
              if (overwrite.type === 1 && !activeMemberIds.has(overwriteId)) {
                await phaseChannel.permissionOverwrites.delete(overwriteId, "Stale Captain Removal").catch(() => {});
              }
            }

            for (const perm of perms) {
              await phaseChannel.permissionOverwrites.edit(perm.id, permsToEditData(perm) as any).catch(() => {});
            }
          }
        }
      } else {
        const groups = phase.groups || [];
        for (const group of groups) {
          let channelId = group.discord_channel_id;

          const captainsInGroup = (ptData || [])
            .map(pt => ({
              group_id: pt.group_id,
              teamDetails: Array.isArray(pt.teams) ? pt.teams[0] : pt.teams
            }))
            .filter(pt => pt.group_id === group.id && pt.teamDetails?.captain_discord_id)
            .map(pt => pt.teamDetails!.captain_discord_id);

          const perms = getBasePerms();
          for (const capId of await captainsPresentInGuild(guild, captainsInGroup)) {
            perms.push({
              id: capId,
              allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory],
            });
          }

          if (!channelId) {
            const groupChannel = await guild.channels.create({
              name: `groupe-${group.name.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
              type: ChannelType.GuildText,
              parent: tournamentDiscordCfg.category_id,
              permissionOverwrites: perms,
            });
            channelId = groupChannel.id;
            await supabase.from('groups').update({ discord_channel_id: channelId }).eq('id', group.id);
            await groupChannel.send(tBot(lang, 'lifecycle.groupWelcome', { groupName: group.name, phaseName: phase.name }));
          } else {
            const groupChannel = guild.channels.cache.get(channelId);
            if (groupChannel && groupChannel.isTextBased() && 'permissionOverwrites' in groupChannel) {
              // Delete stale member overwrites
              const activeMemberIds = new Set(perms.map(p => p.id));
              for (const [overwriteId, overwrite] of groupChannel.permissionOverwrites.cache.entries()) {
                if (overwrite.type === 1 && !activeMemberIds.has(overwriteId)) {
                  await groupChannel.permissionOverwrites.delete(overwriteId, "Stale Captain Removal").catch(() => {});
                }
              }

              for (const perm of perms) {
                await groupChannel.permissionOverwrites.edit(perm.id, permsToEditData(perm) as any).catch(() => {});
              }
            }
          }
        }
      }

      return true;

    } catch (error) {
      console.error('[LifecycleService] Error syncing phase channels:', error);
      throw error;
    }
  }
}
