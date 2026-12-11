import { z } from "zod";
import { isPlainObject } from "../internal/helpers";

/**
 * Formate un libellé convivial pour un numéro de round.
 * Gère notamment la numérotation technique du Double Élimination :
 * - Winners Bracket : r < 10 -> "Winners - Round {r}"
 * - Losers Bracket  : 11 <= r < 21 -> "Losers - Round {r - 10}"
 * - Grand Final     : r === 21 -> "Grande Finale" / "Grand Final"
 * - GF Reset        : r === 22 -> "Grande Finale (Reset)" / "Grand Final (Reset)"
 */
export function formatRoundName(roundNumber: number, phaseFormat?: string, locale: "fr" | "en" = "fr"): string {
  if (phaseFormat === "DOUBLE_ELIM") {
    if (roundNumber < 10) {
      return `Winners - Round ${roundNumber}`;
    }
    if (roundNumber >= 11 && roundNumber < 21) {
      return `Losers - Round ${roundNumber - 10}`;
    }
    if (roundNumber === 21) {
      return locale === "fr" ? "Grande Finale" : "Grand Final";
    }
    if (roundNumber === 22) {
      return locale === "fr" ? "Grande Finale (Reset)" : "Grand Final (Reset)";
    }
  }
  return `Round ${roundNumber}`;
}

// ─── Barème de points des poules (phase.settings) ────────────────────────────
// Source unique partagée par le formulaire web, la route PUT /api/phases/:id,
// le classement persisté (LeaderboardService) et le classement web (LeaderboardTable).

export const GROUP_POINTS_MIN = -99;
export const GROUP_POINTS_MAX = 99;

export const GROUP_POINTS_KEYS = ["points_win", "points_draw", "points_loss", "points_forfeit"] as const;
export type GroupPointsKey = (typeof GROUP_POINTS_KEYS)[number];
export type GroupPoints = Record<GroupPointsKey, number>;

export const GROUP_POINTS_DEFAULTS: Readonly<GroupPoints> = Object.freeze({
  points_win: 3,
  points_draw: 1,
  points_loss: 0,
  points_forfeit: 0,
});

/** Une valeur de points : entier borné (le forfait peut être négatif, à titre de pénalité). */
export const GroupPointValueSchema = z.number().int().min(GROUP_POINTS_MIN).max(GROUP_POINTS_MAX);

/**
 * Lecture tolérante du barème : chaque clé valide est conservée, chaque clé absente ou invalide
 * (`""`, `NaN`, chaîne, décimal, hors bornes) retombe sur sa valeur par défaut.
 */
export function resolveGroupPoints(settings: unknown): GroupPoints {
  const source = isPlainObject(settings) ? settings : {};
  const resolved: GroupPoints = { ...GROUP_POINTS_DEFAULTS };
  for (const key of GROUP_POINTS_KEYS) {
    const parsed = GroupPointValueSchema.safeParse(source[key]);
    if (parsed.success) resolved[key] = parsed.data;
  }
  return resolved;
}

// ─── Classement d'une phase (poules & Suisse) ────────────────────────────────
// Calcul unique partagé par le classement persisté (LeaderboardService ➜ phase_teams)
// et le classement web (LeaderboardTable) : bot et web affichent les mêmes valeurs (LB-06).

/** Statuts de match qui comptent au classement ; tous les autres (PENDING, CONTESTED, DSQ…) sont ignorés. */
export const STANDINGS_MATCH_STATUSES = ["COMPLETED", "FF", "BYE"] as const;

/**
 * Match terminé : son résultat est acquis (`COMPLETED`, `FF`, `BYE`). Sert à la fin de ronde Suisse (SCR-08)
 * et suit exactement les statuts comptés au classement.
 */
export function isFinishedMatchStatus(status: string): boolean {
  return (STANDINGS_MATCH_STATUSES as readonly string[]).includes(status);
}

export interface PhaseCompletionInput {
  format?: string | null;
  settings?: { swiss_rounds_count?: number | null } | Record<string, unknown> | null;
}

export interface PhaseCompletionMatch {
  status: string;
  round_number?: number | null;
}

export interface PhaseCompletionState {
  totalMatches: number;
  completedMatches: number;
  currentRound: number;
  maxRounds: number | null;
  isFinished: boolean;
}

/**
 * AUTO-05 (#21) : Calcule l'avancement réel d'une phase (brackets, poules et Suisse).
 * En format SWISS, `matches` ne contient que les rondes déjà générées : la phase n'est terminée
 * que lorsque toutes les rondes prévues (`swiss_rounds_count`, défaut 3) sont générées et achevées.
 */
export function getPhaseCompletionState(
  phase: PhaseCompletionInput,
  matches: readonly PhaseCompletionMatch[],
): PhaseCompletionState {
  const totalMatches = matches.length;
  const completedMatches = matches.filter((m) => isFinishedMatchStatus(m.status)).length;
  const currentRound = matches.reduce((max, m) => Math.max(max, m.round_number ?? 0), 0);

  if (phase.format === "SWISS") {
    const rawMax =
      phase.settings && typeof phase.settings === "object" && "swiss_rounds_count" in phase.settings
        ? Number((phase.settings as { swiss_rounds_count?: unknown }).swiss_rounds_count)
        : Number.NaN;
    const maxRounds = Number.isInteger(rawMax) && rawMax > 0 ? rawMax : 3;
    const isFinished = totalMatches > 0 && completedMatches === totalMatches && currentRound >= maxRounds;
    return { totalMatches, completedMatches, currentRound, maxRounds, isFinished };
  }

  return {
    totalMatches,
    completedMatches,
    currentRound,
    maxRounds: null,
    isFinished: totalMatches > 0 && completedMatches === totalMatches,
  };
}

/** Statut d'un match généré et pas encore joué. */
export const MATCH_INITIAL_STATUS = "PENDING";

/**
 * Match réel (deux équipes) commencé : statut sorti de `PENDING` (joué, forfait, déclaré, contesté…) ou score non nul.
 * Un BYE (une seule équipe) n'est jamais commencé. Garde le placement d'une phase (SCR-09). Tout statut
 * terminé (`isFinishedMatchStatus`) est donc commencé, mais l'inverse est faux (`WAITING_VALIDATION`, `CONTESTED`).
 */
export function isMatchStarted(match: StandingsMatch): boolean {
  if (match.team1_id === null || match.team2_id === null) return false;
  return match.status !== MATCH_INITIAL_STATUS || (match.team1_score ?? 0) > 0 || (match.team2_score ?? 0) > 0;
}

/** Champs d'un match lus par le calcul du classement. */
export interface StandingsMatch {
  team1_id: string | null;
  team2_id: string | null;
  team1_score: number | null;
  team2_score: number | null;
  status: string;
}

export interface TeamStanding {
  played: number;
  wins: number;
  draws: number;
  losses: number;
  forfeits: number;
  score_for: number;
  score_against: number;
  differential: number;
  points: number;
}

type MatchOutcome = "win" | "draw" | "loss" | "forfeit";

function emptyStanding(): TeamStanding {
  return {
    played: 0, wins: 0, draws: 0, losses: 0, forfeits: 0,
    score_for: 0, score_against: 0, differential: 0, points: 0,
  };
}

function isStandingsStatus(status: string): boolean {
  return (STANDINGS_MATCH_STATUSES as readonly string[]).includes(status);
}

function applyOutcome(
  standing: TeamStanding,
  outcome: MatchOutcome,
  scoreFor: number,
  scoreAgainst: number,
  points: GroupPoints,
): void {
  standing.played += 1;
  standing.score_for += scoreFor;
  standing.score_against += scoreAgainst;
  standing.differential = standing.score_for - standing.score_against;
  switch (outcome) {
    case "win":
      standing.wins += 1;
      standing.points += points.points_win;
      break;
    case "draw":
      standing.draws += 1;
      standing.points += points.points_draw;
      break;
    case "loss":
      standing.losses += 1;
      standing.points += points.points_loss;
      break;
    case "forfeit":
      standing.forfeits += 1;
      standing.points += points.points_forfeit;
      break;
  }
}

/**
 * Classement des équipes `teamIds` à partir de leurs matchs.
 * - `COMPLETED` : victoire / nul / défaite selon le score.
 * - `FF` : forfait **exclusif** — le gagnant prend `points_win`, le perdant un forfait et `points_forfeit`
 *   (jamais `points_loss` en plus, LB-05). À égalité, double forfait (LB-07).
 * - `BYE`, ou adversaire `null` : victoire de l'équipe présente au barème `points_win` (LB-08, SWS-05).
 * Les équipes absentes de `teamIds` (autre groupe) ne sont pas créditées.
 */
export function computeStandings(
  teamIds: readonly string[],
  matches: readonly StandingsMatch[],
  points: GroupPoints,
): Map<string, TeamStanding> {
  const standings = new Map<string, TeamStanding>();
  for (const teamId of teamIds) standings.set(teamId, emptyStanding());

  for (const match of matches) {
    if (!isStandingsStatus(match.status)) continue;
    const s1 = match.team1_score ?? 0;
    const s2 = match.team2_score ?? 0;
    const team1 = match.team1_id === null ? undefined : standings.get(match.team1_id);
    const team2 = match.team2_id === null ? undefined : standings.get(match.team2_id);

    const isBye = match.status === "BYE" || match.team1_id === null || match.team2_id === null;
    if (isBye) {
      // Une seule équipe réelle : elle gagne, son score est le plus haut des deux (1-0 à la génération).
      const realTeam = match.team1_id !== null ? team1 : team2;
      if (realTeam) applyOutcome(realTeam, "win", Math.max(s1, s2), Math.min(s1, s2), points);
      continue;
    }

    let outcome1: MatchOutcome;
    let outcome2: MatchOutcome;
    if (match.status === "FF") {
      outcome1 = s1 > s2 ? "win" : "forfeit";
      outcome2 = s2 > s1 ? "win" : "forfeit";
    } else {
      outcome1 = s1 > s2 ? "win" : s1 < s2 ? "loss" : "draw";
      outcome2 = s2 > s1 ? "win" : s2 < s1 ? "loss" : "draw";
    }
    if (team1) applyOutcome(team1, outcome1, s1, s2, points);
    if (team2) applyOutcome(team2, outcome2, s2, s1, points);
  }

  return standings;
}

/** Ordre du classement : points ➜ différence ➜ score marqué (décroissants). */
export function compareStandings(
  a: Pick<TeamStanding, "points" | "differential" | "score_for">,
  b: Pick<TeamStanding, "points" | "differential" | "score_for">,
): number {
  if (b.points !== a.points) return b.points - a.points;
  if (b.differential !== a.differential) return b.differential - a.differential;
  return b.score_for - a.score_for;
}

/**
 * Confrontation directe entre 2 équipes (Head-to-Head).
 * Renvoie un nombre > 0 si teamA a l'avantage sur teamB,
 * < 0 si teamB a l'avantage, ou 0 en cas d'égalité ou si aucun match joué.
 */
export function computeHeadToHead(
  teamAId: string,
  teamBId: string,
  matches: readonly StandingsMatch[],
): number {
  let netWins = 0;
  let netScore = 0;

  for (const m of matches) {
    if (!isStandingsStatus(m.status)) continue;
    const isTeam1A = m.team1_id === teamAId && m.team2_id === teamBId;
    const isTeam2A = m.team2_id === teamAId && m.team1_id === teamBId;
    if (!isTeam1A && !isTeam2A) continue;

    const sA = (isTeam1A ? m.team1_score : m.team2_score) ?? 0;
    const sB = (isTeam1A ? m.team2_score : m.team1_score) ?? 0;

    if (sA > sB) netWins += 1;
    else if (sB > sA) netWins -= 1;

    netScore += sA - sB;
  }

  if (netWins !== 0) return netWins;
  return netScore;
}

/**
 * Calcul du score Buchholz (somme des points de tous les adversaires réels affrontés).
 * Ignore les matchs BYE et statuts non terminés.
 */
export function computeBuchholz(
  teamId: string,
  matches: readonly StandingsMatch[],
  standings: Map<string, Pick<TeamStanding, "points">>,
): number {
  let buchholz = 0;
  const facedOpponents = new Set<string>();

  for (const m of matches) {
    if (!isStandingsStatus(m.status)) continue;
    if (m.status === "BYE" || m.team1_id === null || m.team2_id === null) continue;

    let oppId: string | null = null;
    if (m.team1_id === teamId && m.team2_id) oppId = m.team2_id;
    else if (m.team2_id === teamId && m.team1_id) oppId = m.team1_id;

    if (oppId && !facedOpponents.has(oppId)) {
      facedOpponents.add(oppId);
      const oppStanding = standings.get(oppId);
      if (oppStanding) {
        buchholz += oppStanding.points;
      }
    }
  }

  return buchholz;
}

export interface TiebreakOptions {
  matches?: readonly StandingsMatch[];
  buchholzStandings?: Map<string, Pick<TeamStanding, "points">>;
}

/**
 * Ordre étendu du classement avec critères de départage e-sport :
 * 1. Points décroissants
 * 2. Différence de score (Goal Average direct) décroissante
 * 3. Confrontation directe (Head-to-Head) si match joué entre les 2 équipes
 * 4. Score Buchholz décroissant (en ronde suisse) si disponible
 * 5. Buts / scores marqués décroissants
 */
export function compareStandingsExtended(
  a: Pick<TeamStanding, "points" | "differential" | "score_for"> & { id: string },
  b: Pick<TeamStanding, "points" | "differential" | "score_for"> & { id: string },
  options?: TiebreakOptions,
): number {
  if (b.points !== a.points) return b.points - a.points;
  if (b.differential !== a.differential) return b.differential - a.differential;

  if (options?.matches) {
    const h2h = computeHeadToHead(a.id, b.id, options.matches);
    if (h2h !== 0) return -h2h; // si a a l'avantage (h2h > 0), a doit être placé avant b (négatif)
  }

  if (options?.buchholzStandings && options?.matches) {
    const bBuchholz = computeBuchholz(b.id, options.matches, options.buchholzStandings);
    const aBuchholz = computeBuchholz(a.id, options.matches, options.buchholzStandings);
    if (bBuchholz !== aBuchholz) return bBuchholz - aBuchholz;
  }

  return b.score_for - a.score_for;
}
