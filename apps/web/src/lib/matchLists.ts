import { isFinishedMatchStatus } from "@hub/shared";
import type { MatchWithTeams } from "@/types/tournament";

/**
 * Ordonnancement des listes de matchs du web (brackets, poules, rondes Suisse, « résultats / à venir »).
 * Fonctions pures, sans mutation des tableaux reçus (souvent des props React).
 */

export interface MatchRound<M> {
  round: number;
  matches: M[];
}

type OrderableMatch = Pick<MatchWithTeams, "round_number" | "match_number">;

/** Match sans numéro rangé après les matchs numérotés de sa ronde. */
function compareMatchNumber(a: OrderableMatch, b: OrderableMatch): number {
  return (a.match_number ?? Number.MAX_SAFE_INTEGER) - (b.match_number ?? Number.MAX_SAFE_INTEGER);
}

/**
 * Regroupe les matchs par ronde (croissante) et trie chaque ronde par numéro de match.
 * Un match sans `round_number` est rangé en ronde 0 plutôt que perdu.
 */
export function groupMatchesByRound<M extends OrderableMatch>(
  matches: readonly M[],
): Array<MatchRound<M>> {
  const byRound = new Map<number, M[]>();
  for (const m of matches) {
    const round = m.round_number ?? 0;
    const list = byRound.get(round);
    if (list) list.push(m);
    else byRound.set(round, [m]);
  }
  return [...byRound.entries()]
    .sort(([a], [b]) => a - b)
    .map(([round, list]) => ({ round, matches: [...list].sort(compareMatchNumber) }));
}

/** Matchs dont le résultat est acquis (`COMPLETED`, `FF`, `BYE`) vs matchs encore à jouer ou à valider. */
export function splitMatchesByStatus<M extends Pick<MatchWithTeams, "status">>(
  matches: readonly M[],
): { recent: M[]; upcoming: M[] } {
  const recent: M[] = [];
  const upcoming: M[] = [];
  for (const m of matches) (isFinishedMatchStatus(m.status) ? recent : upcoming).push(m);
  return { recent, upcoming };
}

type DatedMatch = Pick<MatchWithTeams, "phase" | "updated_at" | "created_at">;

function lastActivity(m: DatedMatch): number {
  const date = m.updated_at ?? m.created_at;
  return date ? new Date(date).getTime() : 0;
}

/** Derniers résultats : phase la plus avancée d'abord, puis le match le plus récemment mis à jour. */
export function sortRecentMatches<M extends DatedMatch>(matches: readonly M[]): M[] {
  return [...matches].sort((a, b) => {
    const phaseDiff = (b.phase?.phase_order ?? 0) - (a.phase?.phase_order ?? 0);
    if (phaseDiff !== 0) return phaseDiff;
    return lastActivity(b) - lastActivity(a);
  });
}

/** Matchs à venir : ordre de jeu (phase, ronde, numéro de match croissants). */
export function sortUpcomingMatches<M extends OrderableMatch & Pick<MatchWithTeams, "phase">>(matches: readonly M[]): M[] {
  return [...matches].sort(
    (a, b) =>
      (a.phase?.phase_order ?? 0) - (b.phase?.phase_order ?? 0) ||
      (a.round_number ?? 0) - (b.round_number ?? 0) ||
      (a.match_number ?? 0) - (b.match_number ?? 0),
  );
}

// ─── Rondes d'un arbre à élimination ─────────────────────────────────────────
// Numérotation technique du double élimination (générateur du bot) : winner bracket 1–9,
// loser bracket 11–20, grande finale 21, reset de la grande finale 22.
const LOSER_BRACKET_FIRST_ROUND = 11;
const GRAND_FINAL_ROUND = 21;

export type BracketRoundKind = "round" | "winner" | "loser" | "grandFinal" | "grandFinalReset";

export interface BracketRoundLabel {
  kind: BracketRoundKind;
  /** Numéro affiché (le loser bracket repart de 1). */
  round: number;
}

function isLoserBracketRound(round: number): boolean {
  return round >= LOSER_BRACKET_FIRST_ROUND && round < GRAND_FINAL_ROUND;
}

export function describeBracketRound(format: string | null | undefined, round: number): BracketRoundLabel {
  if (format !== "DOUBLE_ELIM") return { kind: "round", round };
  if (round === GRAND_FINAL_ROUND) return { kind: "grandFinal", round };
  if (round > GRAND_FINAL_ROUND) return { kind: "grandFinalReset", round };
  if (isLoserBracketRound(round)) return { kind: "loser", round: round - (LOSER_BRACKET_FIRST_ROUND - 1) };
  return { kind: "winner", round };
}

/** Sépare les rondes d'un double élimination : winner bracket (grande finale comprise) et loser bracket. */
export function splitDoubleElimRounds(rounds: readonly number[]): { winner: number[]; loser: number[] } {
  return {
    winner: rounds.filter((r) => !isLoserBracketRound(r)),
    loser: rounds.filter(isLoserBracketRound),
  };
}
