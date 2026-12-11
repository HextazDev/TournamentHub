import { describe, it, expect, vi, beforeEach } from "vitest";
import { FakeSupabase } from "./helpers/fakeSupabase";
import { DomainError } from "../utils/serverError";

const db = vi.hoisted(() => ({ current: null as FakeSupabase | null }));

vi.mock("../lib/supabase", () => ({
  supabase: {
    from: (table: string) => {
      if (!db.current) throw new Error("FakeSupabase non initialisé");
      return db.current.from(table);
    },
    rpc: (fnName: string, args?: Record<string, unknown>) => {
      if (!db.current) throw new Error("FakeSupabase non initialisé");
      return db.current.rpc(fnName, args);
    },
  },
}));

vi.mock("../services/LeaderboardService", () => ({
  LeaderboardService: {
    calculateGroupStandings: vi.fn().mockResolvedValue(undefined),
  },
}));

import { RoundRobinGeneratorService, buildRoundRobinPlan, type RoundRobinGroupSpec } from "../services/RoundRobinGeneratorService";
import { LeaderboardService } from "../services/LeaderboardService";

const seeded = (count: number) => Array.from({ length: count }, (_, i) => ({ team_id: `t${i + 1}`, seed: i + 1 }));

function setupPhaseTeams(
  teams: { team_id: string; seed: number }[],
  extra?: { groups?: Record<string, unknown>[]; matches?: Record<string, unknown>[] },
) {
  db.current = new FakeSupabase({
    phase_teams: teams.map((t) => ({ phase_id: "phase-1", ...t })),
    groups: extra?.groups ?? [],
    matches: extra?.matches ?? [],
  });
  return db.current;
}

/** Réponse nominale de la RPC : une ligne par groupe demandé (la sémantique SQL est prouvée par `rls_access.sql`). */
function acceptRegeneration(fake: FakeSupabase) {
  fake.rpcHandler = (_fn, args) => ({
    data: (args.p_groups as RoundRobinGroupSpec[]).map((g) => ({
      group_id: `new-group-${g.index}`,
      group_name: g.name,
      group_index: g.index,
    })),
    error: null,
  });
}

describe("buildRoundRobinPlan — algorithme pur (RR-02, RR-03, Berger)", () => {
  describe("RR-02: poules au nombre impair d'équipes & slots virtuels BYE", () => {
    it("ajoute un slot virtuel BYE (3 équipes ➜ 3 rondes, match contre BYE COMPLETED avec 1-0)", () => {
      const { matches } = buildRoundRobinPlan(seeded(3), 1);

      // 3 équipes + 1 BYE virtuel ➜ 4 slots ➜ 3 rondes de 2 confrontations, dont 1 BYE par ronde
      expect(matches).toHaveLength(6);
      const byeMatches = matches.filter((m) => m.status === "COMPLETED");
      const pendingMatches = matches.filter((m) => m.status === "PENDING");
      expect(byeMatches).toHaveLength(3);
      expect(pendingMatches).toHaveLength(3);

      for (const m of byeMatches) {
        expect(m.team1_score).toBe(1);
        expect(m.team2_score).toBe(0);
        expect(m.team2_id).toBeNull();
      }
      for (const r of [1, 2, 3]) {
        expect(byeMatches.filter((m) => m.round_number === r)).toHaveLength(1);
      }
      // Chaque équipe reçoit exactement 1 BYE au cours des 3 rondes
      expect(byeMatches.map((m) => m.team1_id).sort()).toEqual(["t1", "t2", "t3"]);
    });

    it("n'émet aucun match pour un groupe d'une seule équipe", () => {
      const { groups, matches } = buildRoundRobinPlan(seeded(3), 2);
      // Serpentin : G1 = [t1], G2 = [t2, t3]
      expect(groups.map((g) => g.team_ids)).toEqual([["t1"], ["t2", "t3"]]);
      expect(matches.every((m) => m.group_index === 2)).toBe(true);
      expect(matches).toHaveLength(1);
    });
  });

  describe("RR-03: distribution en serpentin (snake seeding)", () => {
    it("répartit les têtes de série en serpentin dans 2 groupes", () => {
      const { groups } = buildRoundRobinPlan(seeded(6), 2);
      expect(groups.map((g) => [g.index, g.name, [...g.team_ids].sort()])).toEqual([
        [1, "Groupe 1", ["t1", "t4", "t5"]],
        [2, "Groupe 2", ["t2", "t3", "t6"]],
      ]);
    });

    it("répartit en serpentin dans 3 groupes", () => {
      const { groups } = buildRoundRobinPlan(seeded(8), 3);
      expect(groups.map((g) => [...g.team_ids].sort())).toEqual([
        ["t1", "t6", "t7"],
        ["t2", "t5", "t8"],
        ["t3", "t4"],
      ]);
    });
  });

  describe("Algorithme du ruban (Berger) & alternance domicile / extérieur", () => {
    it("génère toutes les confrontations uniques sans doublon ni match manquant (poule de 4)", () => {
      const { matches } = buildRoundRobinPlan(seeded(4), 1);
      const pairs = matches.map((m) => [m.team1_id, m.team2_id].sort().join(" vs "));
      expect(pairs).toHaveLength(6);
      expect([...new Set(pairs)].sort()).toEqual(
        ["t1 vs t2", "t1 vs t3", "t1 vs t4", "t2 vs t3", "t2 vs t4", "t3 vs t4"].sort(),
      );
      expect(matches.map((m) => m.match_number)).toEqual([1, 2, 3, 4, 5, 6]);
    });

    it("applique l'alternance domicile / extérieur pour l'équipe pivot", () => {
      const { matches } = buildRoundRobinPlan(seeded(4), 1);
      const pivot = matches
        .filter((m) => m.team1_id === "t1" || m.team2_id === "t1")
        .sort((a, b) => a.round_number - b.round_number);

      expect(pivot.map((m) => [m.round_number, m.team1_id === "t1" ? "home" : "away"])).toEqual([
        [1, "home"],
        [2, "away"],
        [3, "home"],
      ]);
    });
  });
});

describe("RoundRobinGeneratorService.generateGroups — contrat RPC (RR-01)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("RR-01: rejette avec DomainError(400) sans appeler la RPC si teams < groupCount", async () => {
    const fake = setupPhaseTeams(seeded(2), {
      groups: [{ id: "existing-g1", phase_id: "phase-1", name: "Groupe 1" }],
      matches: [{ id: "existing-m1", phase_id: "phase-1", group_id: "existing-g1", team1_id: "t1", team2_id: "t2" }],
    });

    await expect(RoundRobinGeneratorService.generateGroups("phase-1", 3)).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("Cannot create 3 groups with only 2 teams"),
    });

    expect(fake.rpcCalls).toHaveLength(0);
    expect(fake.writes).toHaveLength(0);
    expect(fake.tables.groups).toHaveLength(1);
    expect(fake.tables.matches).toHaveLength(1);
  });

  it("RR-01: rejette avec DomainError(400) sans toucher la base si groupCount < 1 ou non entier", async () => {
    const fake = setupPhaseTeams(seeded(2));

    for (const bad of [0, -2, 1.5]) {
      await expect(RoundRobinGeneratorService.generateGroups("phase-1", bad)).rejects.toThrow(DomainError);
    }
    expect(fake.rpcCalls).toHaveLength(0);
    expect(fake.reads).toHaveLength(0);
  });

  it("RR-01: délègue l'intégralité du plan (groupes + matchs) à une seule RPC, sans écriture directe", async () => {
    const fake = setupPhaseTeams(seeded(6));
    acceptRegeneration(fake);

    await RoundRobinGeneratorService.generateGroups("phase-1", 2);

    const plan = buildRoundRobinPlan(seeded(6), 2);
    expect(fake.rpcCalls).toEqual([
      {
        fnName: "regenerate_round_robin_groups",
        args: { p_phase_id: "phase-1", p_groups: plan.groups, p_matches: plan.matches },
      },
    ]);
    expect(fake.writes).toHaveLength(0);
  });

  it("recalcule le classement des seuls groupes d'au moins 2 équipes, avec les ids renvoyés par la RPC", async () => {
    const fake = setupPhaseTeams(seeded(3));
    acceptRegeneration(fake);

    await RoundRobinGeneratorService.generateGroups("phase-1", 2);

    expect(LeaderboardService.calculateGroupStandings).toHaveBeenCalledTimes(1);
    expect(LeaderboardService.calculateGroupStandings).toHaveBeenCalledWith("new-group-2");
  });

  it.each([
    ["P0001", "Cannot regenerate groups: some matches have already started."],
    ["22023", "Invalid group specification"],
  ])("traduit le refus SQL %s en DomainError(400) sans recalcul de classement", async (code, message) => {
    const fake = setupPhaseTeams(seeded(2));
    fake.rpcHandler = () => ({ data: null, error: { code, message } });

    await expect(RoundRobinGeneratorService.generateGroups("phase-1", 1)).rejects.toMatchObject({ status: 400, message });
    expect(LeaderboardService.calculateGroupStandings).not.toHaveBeenCalled();
  });

  it("propage une erreur technique de la RPC telle quelle (500 masqué en amont)", async () => {
    const fake = setupPhaseTeams(seeded(2));
    const technical = { code: "08006", message: "connection failure" };
    fake.rpcHandler = () => ({ data: null, error: technical });

    await expect(RoundRobinGeneratorService.generateGroups("phase-1", 1)).rejects.toBe(technical);
  });

  it("échoue bruyamment si la RPC renvoie un résultat hors contrat (aucun recalcul silencieux)", async () => {
    const fake = setupPhaseTeams(seeded(2));
    fake.rpcHandler = () => ({ data: [{ group_id: "g1", group_name: "Groupe 1" }], error: null });

    await expect(RoundRobinGeneratorService.generateGroups("phase-1", 1)).rejects.toThrow(/regenerate_round_robin_groups.*hors contrat/);
    expect(LeaderboardService.calculateGroupStandings).not.toHaveBeenCalled();
  });
});
