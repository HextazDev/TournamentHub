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

/** Statuts de match qui comptent au classement ; tous les autres (PENDING, CONTESTED, DSQ…) sont ignorés. */
export const STANDINGS_MATCH_STATUSES = ["COMPLETED", "FF", "BYE"] as const;

/**
 * Match terminé : son résultat est acquis (`COMPLETED`, `FF`, `BYE`). Sert à la fin de ronde Suisse (SCR-08)
 * et suit exactement les statuts comptés au classement.
 */
export function isFinishedMatchStatus(status: string | null): boolean {
  return status !== null && (STANDINGS_MATCH_STATUSES as readonly string[]).includes(status);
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

/** Champs d'un match lus par le calcul du classement. */
export interface StandingsMatch {
  team1_id: string | null;
  team2_id: string | null;
  team1_score: number | null;
  team2_score: number | null;
  /** Nullable en base (`matches.status`, défaut 'PENDING') : NULL n'est jamais terminé (#184). */
  status: string | null;
}

/**
 * Match réel (deux équipes) commencé : statut sorti de `PENDING` (joué, forfait, déclaré, contesté…) ou score non nul.
 * Un BYE (une seule équipe) n'est jamais commencé. Garde le placement d'une phase (SCR-09). Tout statut
 * terminé (`isFinishedMatchStatus`) est donc commencé, mais l'inverse est faux (`WAITING_VALIDATION`, `CONTESTED`).
 */
export function isMatchStarted(match: StandingsMatch): boolean {
  if (match.team1_id === null || match.team2_id === null) return false;
  return match.status !== MATCH_INITIAL_STATUS || (match.team1_score ?? 0) > 0 || (match.team2_score ?? 0) > 0;
}
