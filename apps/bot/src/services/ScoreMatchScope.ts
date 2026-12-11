import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import { supabase } from "../lib/supabase";
import { tBot, isBotLocale, resolveDiscordFallbackLocale, type BotLocale } from "../i18n";
import { logger } from "../utils/logger";
import { resolveOrganization, unwrapSingle, type ResolvedOrganization } from "../utils/tenant";

// Chargement cloisonné d'un match pour les interactions Discord de score (`/score`, boutons, modales)
// et utilitaires de saisie partagés par `ScoreService`.


export interface ScopedTournamentRow {
  id?: string;
  name?: string | null;
  organization_id?: string | null;
  status?: string | null;
  language?: string | null;
  checkin_mode?: string | null;
  automation_settings?: unknown;
  discord_config?: unknown;
}

export interface ScopedPhaseRow {
  id?: string;
  name?: string | null;
  tournament_id?: string | null;
  discord_channel_id?: string | null;
  tournaments?: ScopedTournamentRow | ScopedTournamentRow[] | null;
}

export interface ScopedTeamRow {
  id?: string;
  name?: string | null;
  captain_discord_id?: string | null;
}

export interface ScopedMatchRow {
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

export type ScopedMatchResolution =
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

export function parseStrictScore(raw: string): number | null {
  const trimmed = raw.trim();
  if (!STRICT_SCORE_REGEX.test(trimmed)) return null;
  const val = Number(trimmed);
  return isValidScore(val) ? val : null;
}

/**
 * Charge un match avec contrôle strict du serveur Discord actif (`SEC-26`), de son organisation (`SEC-01`)
 * et du statut `ACTIVE` du tournoi, en une seule requête jointe (sans aller-retour `getPhaseLanguage` ni fuite de langue).
 */
export async function loadScopedActiveMatch(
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

export function buildValidationPrompt(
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
