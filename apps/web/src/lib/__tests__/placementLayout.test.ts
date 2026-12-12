import { describe, expect, it } from "vitest";
import {
  BRACKET_FIRST_ROUND_PAIRS,
  bracketPreviewRounds,
  buildSeedingParticipants,
  computePlacementSlots,
  snakeGroupSeeds,
  swissPreviewPairs,
} from "../placementLayout";

describe("computePlacementSlots", () => {
  it("arrondit un arbre à la puissance de 2 supérieure (6 équipes ➜ 8 emplacements, 2 BYE)", () => {
    expect(computePlacementSlots("SINGLE_ELIM", null, 6)).toEqual({ totalSlots: 8, activeSlots: 6 });
    expect(computePlacementSlots("DOUBLE_ELIM", 5, 3)).toEqual({ totalSlots: 8, activeSlots: 5 });
  });

  it("garde le nombre exact d'emplacements en poules et en Suisse (nombre impair compris)", () => {
    expect(computePlacementSlots("ROUND_ROBIN", null, 7)).toEqual({ totalSlots: 7, activeSlots: 7 });
    expect(computePlacementSlots("SWISS", 5, 12)).toEqual({ totalSlots: 5, activeSlots: 5 });
  });

  it("prévoit 8 emplacements par défaut sans taille ni équipe", () => {
    expect(computePlacementSlots("SINGLE_ELIM", null, 0)).toEqual({ totalSlots: 8, activeSlots: 8 });
  });
});

describe("snakeGroupSeeds", () => {
  it("répartit les seeds en serpentin (1-4 / 2-3 sur deux poules)", () => {
    expect(snakeGroupSeeds(8, 2)).toEqual([
      [1, 4, 5, 8],
      [2, 3, 6, 7],
    ]);
  });

  it("gère un nombre de seeds non multiple du nombre de poules", () => {
    expect(snakeGroupSeeds(5, 2)).toEqual([[1, 4, 5], [2, 3]]);
  });

  it("utilise au moins une poule", () => {
    expect(snakeGroupSeeds(3, 0)).toEqual([[1, 2, 3]]);
  });
});

describe("swissPreviewPairs", () => {
  it("apparie les seeds deux à deux sans BYE en nombre pair", () => {
    expect(swissPreviewPairs(4)).toEqual({ pairs: [[1, 2], [3, 4]], byeSeed: null });
  });

  it("exempte le dernier seed en nombre impair", () => {
    expect(swissPreviewPairs(5)).toEqual({ pairs: [[1, 2], [3, 4]], byeSeed: 5 });
  });

  it("retourne un seul BYE pour un seul seed", () => {
    expect(swissPreviewPairs(1)).toEqual({ pairs: [], byeSeed: 1 });
  });
});

describe("BRACKET_FIRST_ROUND_PAIRS", () => {
  it("place chaque seed exactement une fois au premier tour", () => {
    for (const [size, pairs] of Object.entries(BRACKET_FIRST_ROUND_PAIRS)) {
      const seeds = pairs.flat().sort((a, b) => a - b);
      expect(seeds).toEqual(Array.from({ length: Number(size) }, (_, i) => i));
    }
  });
});

describe("buildSeedingParticipants", () => {
  it("ignore les emplacements vides et numérote les seeds à partir de 1", () => {
    expect(buildSeedingParticipants([{ id: "a" }, null, { id: "c" }], {})).toEqual([
      { team_id: "a", seed: 1 },
      { team_id: "c", seed: 3 },
    ]);
  });

  it("passe en seed négatif une équipe qui démarre en loser bracket (double élimination)", () => {
    expect(buildSeedingParticipants([{ id: "a" }, { id: "b" }], { 2: true })).toEqual([
      { team_id: "a", seed: 1 },
      { team_id: "b", seed: -2 },
    ]);
  });
});

describe("bracketPreviewRounds", () => {
  it("décrit le winner bracket d'un arbre de 8 (4, 2 puis 1 match)", () => {
    expect(bracketPreviewRounds(8, false)).toEqual([4, 2, 1]);
  });

  it("décrit le loser bracket d'un arbre de 8 (2, 2, 1, 1 matchs)", () => {
    expect(bracketPreviewRounds(8, true)).toEqual([2, 2, 1, 1]);
  });

  it("décrit le loser bracket d'un arbre de 16 (4, 4, 2, 2, 1, 1 matchs)", () => {
    expect(bracketPreviewRounds(16, true)).toEqual([4, 4, 2, 2, 1, 1]);
  });
});
