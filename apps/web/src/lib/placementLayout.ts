/**
 * Calculs d'aperçu de l'écran de placement d'une phase (seeding) : nombre d'emplacements,
 * répartition en poules, appariements Suisse et premier tour d'arbre. Fonctions pures.
 */

/** Appariements du premier tour d'un arbre, par taille (indices de seed 0-based : 0 = seed 1). */
export const BRACKET_FIRST_ROUND_PAIRS: Record<number, ReadonlyArray<readonly [number, number]>> = {
  2: [[0, 1]],
  4: [[0, 3], [1, 2]],
  8: [[0, 7], [3, 4], [1, 6], [2, 5]],
  16: [[0, 15], [7, 8], [3, 12], [4, 11], [1, 14], [6, 9], [2, 13], [5, 10]],
  32: [
    [0, 31], [15, 16], [7, 24], [8, 23], [3, 28], [12, 19], [4, 27], [11, 20],
    [1, 30], [14, 17], [6, 25], [9, 22], [2, 29], [13, 18], [5, 26], [10, 21],
  ],
};

const DEFAULT_SLOTS = 8;

/**
 * `activeSlots` : emplacements à remplir (taille de la phase, sinon nombre d'équipes, sinon 8).
 * `totalSlots` : emplacements affichés ; un arbre est complété à la puissance de 2 supérieure (BYE).
 */
export function computePlacementSlots(
  format: string,
  bracketSize: number | null | undefined,
  teamCount: number,
): { totalSlots: number; activeSlots: number } {
  const activeSlots = bracketSize || (teamCount > 0 ? teamCount : DEFAULT_SLOTS);
  const isBracket = format !== "ROUND_ROBIN" && format !== "SWISS";
  const totalSlots = isBracket ? Math.pow(2, Math.ceil(Math.log2(activeSlots))) : activeSlots;
  return { totalSlots, activeSlots };
}

/** Répartition des seeds (1-based) en poules par serpentin : 1→A, 2→B, 3→B, 4→A… */
export function snakeGroupSeeds(totalSlots: number, groupCount: number): number[][] {
  const count = Math.max(groupCount, 1);
  const groups: number[][] = Array.from({ length: count }, () => []);
  for (let i = 0; i < totalSlots; i++) {
    const position = i % count;
    const groupIndex = Math.floor(i / count) % 2 === 1 ? count - 1 - position : position;
    groups[groupIndex]?.push(i + 1);
  }
  return groups;
}

/** Première ronde Suisse prévisualisée : 1-2, 3-4… ; en nombre impair, le dernier seed est exempté. */
export function swissPreviewPairs(totalSlots: number): { pairs: Array<[number, number]>; byeSeed: number | null } {
  const pairedCount = totalSlots - (totalSlots % 2);
  const pairs: Array<[number, number]> = [];
  for (let seed = 1; seed < pairedCount; seed += 2) pairs.push([seed, seed + 1]);
  return { pairs, byeSeed: totalSlots % 2 === 1 ? totalSlots : null };
}

/**
 * Corps de `PUT /api/phases/:id/seeding` : un participant par emplacement occupé (seed = index + 1),
 * en seed négatif s'il démarre en loser bracket (double élimination, PH-02).
 */
export function buildSeedingParticipants(
  seeds: ReadonlyArray<{ id: string } | null>,
  loserSeeds: Readonly<Record<number, boolean>>,
): Array<{ team_id: string; seed: number }> {
  return seeds.flatMap((team, index) => {
    if (!team) return [];
    const seed = index + 1;
    return [{ team_id: team.id, seed: loserSeeds[seed] ? -seed : seed }];
  });
}

/**
 * Nombre de matchs de chaque ronde de l'aperçu d'arbre. Winner bracket : `slots / 2^r` ;
 * loser bracket (2·log2(slots) − 2 rondes) : les rondes vont par paires de même taille.
 */
export function bracketPreviewRounds(totalSlots: number, isLoser: boolean): number[] {
  const depth = Math.log2(totalSlots);
  const roundCount = isLoser ? 2 * depth - 2 : depth;
  return Array.from({ length: roundCount }, (_, i) => {
    const round = i + 1;
    return isLoser ? totalSlots / Math.pow(2, Math.floor((round + 1) / 2) + 1) : totalSlots / Math.pow(2, round);
  });
}
