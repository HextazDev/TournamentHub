import { describe, expect, it } from "vitest";
import {
  describeBracketRound,
  groupMatchesByRound,
  splitDoubleElimRounds,
  sortRecentMatches,
  sortUpcomingMatches,
  splitMatchesByStatus,
} from "../matchLists";
import type { MatchWithTeams } from "../../types/tournament";

function match(overrides: Partial<MatchWithTeams> & { id: string }): MatchWithTeams {
  return {
    phase_id: "phase-1",
    group_id: null,
    round_number: 1,
    match_number: 1,
    team1_id: "t1",
    team2_id: "t2",
    team1_score: 0,
    team2_score: 0,
    status: "PENDING",
    created_at: "2026-01-01T10:00:00Z",
    updated_at: "2026-01-01T10:00:00Z",
    ...overrides,
  };
}

const ids = (list: readonly MatchWithTeams[]) => list.map((m) => m.id);

describe("groupMatchesByRound", () => {
  it("regroupe par ronde croissante et trie chaque ronde par numéro de match", () => {
    const rounds = groupMatchesByRound([
      match({ id: "r2m2", round_number: 2, match_number: 2 }),
      match({ id: "r1m2", round_number: 1, match_number: 2 }),
      match({ id: "r2m1", round_number: 2, match_number: 1 }),
      match({ id: "r1m1", round_number: 1, match_number: 1 }),
    ]);
    expect(rounds.map((r) => r.round)).toEqual([1, 2]);
    expect(rounds.map((r) => ids(r.matches))).toEqual([["r1m1", "r1m2"], ["r2m1", "r2m2"]]);
  });

  it("garde les numéros de ronde non contigus (double élimination : 1, 11, 21)", () => {
    const rounds = groupMatchesByRound([
      match({ id: "gf", round_number: 21 }),
      match({ id: "lb", round_number: 11 }),
      match({ id: "wb", round_number: 1 }),
    ]);
    expect(rounds.map((r) => r.round)).toEqual([1, 11, 21]);
  });

  it("range un match sans numéro de ronde en ronde 0 au lieu de le perdre", () => {
    const rounds = groupMatchesByRound([match({ id: "a", round_number: null }), match({ id: "b", round_number: 1 })]);
    expect(rounds.map((r) => [r.round, ids(r.matches)])).toEqual([[0, ["a"]], [1, ["b"]]]);
  });

  it("place les matchs sans numéro après les matchs numérotés de la même ronde", () => {
    const rounds = groupMatchesByRound([match({ id: "x", match_number: null }), match({ id: "y", match_number: 3 })]);
    expect(ids(rounds[0]?.matches ?? [])).toEqual(["y", "x"]);
  });

  it("retourne une liste vide sans match", () => {
    expect(groupMatchesByRound([])).toEqual([]);
  });

  it("ne modifie pas le tableau reçu (props React)", () => {
    const input = [match({ id: "b", match_number: 2 }), match({ id: "a", match_number: 1 })];
    groupMatchesByRound(input);
    expect(ids(input)).toEqual(["b", "a"]);
  });
});

describe("splitMatchesByStatus", () => {
  it("sépare les matchs terminés (COMPLETED, FF, BYE) des matchs à venir", () => {
    const { recent, upcoming } = splitMatchesByStatus([
      match({ id: "done", status: "COMPLETED" }),
      match({ id: "ff", status: "FF" }),
      match({ id: "bye", status: "BYE", team2_id: null }),
      match({ id: "pending", status: "PENDING" }),
      match({ id: "waiting", status: "WAITING_VALIDATION" }),
      match({ id: "contested", status: "CONTESTED" }),
    ]);
    expect(ids(recent).sort()).toEqual(["bye", "done", "ff"]);
    expect(ids(upcoming).sort()).toEqual(["contested", "pending", "waiting"]);
  });
});

describe("sortRecentMatches", () => {
  it("met la phase la plus avancée en premier, puis le match le plus récemment mis à jour", () => {
    const sorted = sortRecentMatches([
      match({ id: "p1-old", phase: { name: "P1", phase_order: 1 }, updated_at: "2026-01-01T10:00:00Z" }),
      match({ id: "p2", phase: { name: "P2", phase_order: 2 }, updated_at: "2026-01-01T09:00:00Z" }),
      match({ id: "p1-new", phase: { name: "P1", phase_order: 1 }, updated_at: "2026-01-01T12:00:00Z" }),
    ]);
    expect(ids(sorted)).toEqual(["p2", "p1-new", "p1-old"]);
  });

  it("se rabat sur created_at quand updated_at est absent, et place un match sans date en dernier", () => {
    const sorted = sortRecentMatches([
      match({ id: "no-date", updated_at: null, created_at: null }),
      match({ id: "created", updated_at: null, created_at: "2026-01-02T10:00:00Z" }),
      match({ id: "updated", updated_at: "2026-01-01T10:00:00Z" }),
    ]);
    expect(ids(sorted)).toEqual(["created", "updated", "no-date"]);
  });
});

describe("sortUpcomingMatches", () => {
  it("trie par phase, puis ronde, puis numéro de match croissants", () => {
    const sorted = sortUpcomingMatches([
      match({ id: "p2r1", phase: { name: "P2", phase_order: 2 }, round_number: 1, match_number: 1 }),
      match({ id: "p1r2m1", phase: { name: "P1", phase_order: 1 }, round_number: 2, match_number: 1 }),
      match({ id: "p1r1m2", phase: { name: "P1", phase_order: 1 }, round_number: 1, match_number: 2 }),
      match({ id: "p1r1m1", phase: { name: "P1", phase_order: 1 }, round_number: 1, match_number: 1 }),
    ]);
    expect(ids(sorted)).toEqual(["p1r1m1", "p1r1m2", "p1r2m1", "p2r1"]);
  });

  it("traite une phase, une ronde ou un numéro absents comme 0", () => {
    const sorted = sortUpcomingMatches([
      match({ id: "r1", round_number: 1 }),
      match({ id: "none", phase: null, round_number: null, match_number: null }),
    ]);
    expect(ids(sorted)).toEqual(["none", "r1"]);
  });
});

describe("describeBracketRound / splitDoubleElimRounds", () => {
  it("décrit les rondes d'une simple élimination par leur numéro", () => {
    expect(describeBracketRound("SINGLE_ELIM", 3)).toEqual({ kind: "round", round: 3 });
  });

  it("numérote les rondes du loser bracket à partir de 1 (11 ➜ 1)", () => {
    expect(describeBracketRound("DOUBLE_ELIM", 2)).toEqual({ kind: "winner", round: 2 });
    expect(describeBracketRound("DOUBLE_ELIM", 11)).toEqual({ kind: "loser", round: 1 });
    expect(describeBracketRound("DOUBLE_ELIM", 20)).toEqual({ kind: "loser", round: 10 });
  });

  it("identifie la grande finale (21) et son reset (22)", () => {
    expect(describeBracketRound("DOUBLE_ELIM", 21)).toEqual({ kind: "grandFinal", round: 21 });
    expect(describeBracketRound("DOUBLE_ELIM", 22)).toEqual({ kind: "grandFinalReset", round: 22 });
  });

  it("range la grande finale avec le winner bracket et sépare le loser bracket", () => {
    expect(splitDoubleElimRounds([1, 2, 11, 12, 21, 22])).toEqual({ winner: [1, 2, 21, 22], loser: [11, 12] });
  });
});
