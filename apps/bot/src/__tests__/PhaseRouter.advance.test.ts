import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSupabase } from "./helpers/fakeSupabase";

const db = vi.hoisted(() => ({ current: null as FakeSupabase | null }));
const tenant = vi.hoisted(() => ({
  verifyPhaseOrganization: vi.fn(async (_phaseId: string, tenantId: string) => tenantId === "org-a"),
}));
const swissMock = vi.hoisted(() => ({
  generateNextRound: vi.fn(async () => true),
}));
const leaderboardMock = vi.hoisted(() => ({
  calculateGroupStandings: vi.fn(async () => undefined),
  calculateSwissStandings: vi.fn(async () => undefined),
}));

vi.mock("../lib/supabase", () => ({
  supabase: {
    from: (table: string) => {
      if (!db.current) throw new Error("FakeSupabase non initialisé");
      return db.current.from(table);
    },
    rpc: (fn: string, args: Record<string, unknown>) => {
      if (!db.current) throw new Error("FakeSupabase non initialisé");
      return db.current.rpc(fn, args);
    },
  },
}));
vi.mock("../utils/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../utils/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../utils/tenant")>()),
  verifyPhaseOrganization: (phaseId: string, tenantId: string) =>
    tenant.verifyPhaseOrganization(phaseId, tenantId),
  resolveOrganization: async (tenantId: string) =>
    tenantId === "org-a"
      ? {
          id: "org-a",
          slug: "org-a",
          name: "Org A",
          language: "fr",
          discordEnabled: false,
          discordGuildId: null,
          discordConfig: {},
        }
      : null,
}));
vi.mock("../services/SwissGeneratorService", () => ({
  SwissGeneratorService: { generateNextRound: swissMock.generateNextRound },
}));
vi.mock("../services/LeaderboardService", () => ({
  LeaderboardService: leaderboardMock,
}));
vi.mock("../services/BracketGeneratorService", () => ({ BracketGeneratorService: {} }));
vi.mock("../services/RoundRobinGeneratorService", () => ({ RoundRobinGeneratorService: {} }));
vi.mock("../services/LifecycleService", () => ({
  LifecycleService: { syncPhaseChannels: vi.fn(async () => undefined) },
}));
vi.mock("../services/IntegrationBus", () => ({
  IntegrationBus: { emit: vi.fn(async () => []) },
}));

import { AUTOMATION_PRESET_MANUAL } from "@hub/shared";
import type { AdminCheck } from "../middleware/auth";
import { phaseRouter } from "../routes/PhaseRouter";
import { callRoute } from "./helpers/route";

const ORG_A = "org-a";
const ORG_B = "org-b";
const TOURNAMENT_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_TOURNAMENT_ID = "99999999-9999-4999-8999-999999999999";
const PHASE_ID = "22222222-2222-4222-8222-222222222222";

const ownerA: AdminCheck = {
  discordId: "owner-a",
  guildId: ORG_A,
  access: { level: "SERVER", reason: "SERVER_OWNER", nativeRole: "ORG_OWNER" },
};
const ownerB: AdminCheck = {
  discordId: "owner-b",
  guildId: ORG_B,
  access: { level: "SERVER", reason: "SERVER_OWNER", nativeRole: "ORG_OWNER" },
};
const otherTournamentTo: AdminCheck = {
  discordId: "to-other",
  guildId: ORG_A,
  access: { level: "TOURNAMENT", tournamentIds: [OTHER_TOURNAMENT_ID] },
};

function setupBracketDb() {
  db.current = new FakeSupabase({
    tournaments: [
      {
        id: TOURNAMENT_ID,
        organization_id: ORG_A,
        status: "ACTIVE",
        automation_settings: AUTOMATION_PRESET_MANUAL,
      },
    ],
    phases: [
      {
        id: PHASE_ID,
        tournament_id: TOURNAMENT_ID,
        name: "Top 4",
        format: "SINGLE_ELIM",
        settings: {},
      },
    ],
    matches: [
      {
        id: "m-1",
        phase_id: PHASE_ID,
        round_number: 1,
        match_number: 1,
        team1_id: "t-1",
        team2_id: "t-2",
        team1_score: 2,
        team2_score: 0,
        status: "COMPLETED",
        next_match_winner_id: "m-final",
        next_match_loser_id: null,
      },
      {
        id: "m-2",
        phase_id: PHASE_ID,
        round_number: 1,
        match_number: 2,
        team1_id: "t-3",
        team2_id: "t-4",
        team1_score: 1,
        team2_score: 1,
        status: "COMPLETED",
        next_match_winner_id: "m-final",
        next_match_loser_id: null,
      },
      {
        id: "m-final",
        phase_id: PHASE_ID,
        round_number: 2,
        match_number: 3,
        team1_id: null,
        team2_id: null,
        team1_score: 0,
        team2_score: 0,
        status: "PENDING",
        next_match_winner_id: null,
        next_match_loser_id: null,
      },
    ],
  });

  db.current.rpcHandler = async (fn, args) => {
    if (fn === "assign_team_to_match") {
      const target = db.current?.tables.matches?.find((m) => m.id === args.p_target_match_id);
      if (!target) return { data: [], error: null };
      if (!target.team1_id) {
        target.team1_id = args.p_team_id;
        return { data: [target], error: null };
      }
      if (!target.team2_id && target.team1_id !== args.p_team_id) {
        target.team2_id = args.p_team_id;
        return { data: [target], error: null };
      }
      return { data: [], error: null };
    }
    return { data: null, error: null };
  };
}

describe("POST /api/phases/:id/advance — avancement manuel (AUTO-05, #21)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tenant.verifyPhaseOrganization.mockImplementation(async (_phaseId, tenantId) => tenantId === ORG_A);
  });

  it("SEC-01 / SEC-21: refuse 403 cross-organisation et cross-tournoi sans écriture", async () => {
    setupBracketDb();
    const crossOrg = await callRoute(phaseRouter, { method: "POST", path: `/${PHASE_ID}/advance`, adminCheck: ownerB });
    expect(crossOrg.status).toBe(403);

    const crossTourney = await callRoute(phaseRouter, { method: "POST", path: `/${PHASE_ID}/advance`, adminCheck: otherTournamentTo });
    expect(crossTourney.status).toBe(403);

    const finalMatch = db.current?.tables.matches?.find((m) => m.id === "m-final");
    expect(finalMatch?.team1_id).toBeNull();
  });

  it("AUTO-05: avance les matchs terminés avec vainqueur (ignore égalités) et reste idempotent au double appel", async () => {
    setupBracketDb();
    const first = await callRoute(phaseRouter, { method: "POST", path: `/${PHASE_ID}/advance`, adminCheck: ownerA });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ advancedCount: 1, nextRoundGenerated: false });

    const finalMatch = db.current?.tables.matches?.find((m) => m.id === "m-final");
    expect(finalMatch?.team1_id).toBe("t-1");
    expect(finalMatch?.team2_id).toBeNull();

    // Double clic / second appel : ne ré-avance pas t-1 dans team2_id
    const second = await callRoute(phaseRouter, { method: "POST", path: `/${PHASE_ID}/advance`, adminCheck: ownerA });
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ advancedCount: 0, nextRoundGenerated: false });
    expect(finalMatch?.team1_id).toBe("t-1");
    expect(finalMatch?.team2_id).toBeNull();
  });

  it("AUTO-05: en SWISS, génère la ronde suivante quand la ronde courante est terminée, et refuse si incomplète", async () => {
    db.current = new FakeSupabase({
      tournaments: [
        {
          id: TOURNAMENT_ID,
          organization_id: ORG_A,
          status: "ACTIVE",
          automation_settings: AUTOMATION_PRESET_MANUAL,
        },
      ],
      phases: [
        {
          id: PHASE_ID,
          tournament_id: TOURNAMENT_ID,
          name: "Suisse",
          format: "SWISS",
          settings: { swiss_rounds_count: 3 },
        },
      ],
      matches: [
        { id: "s-1", phase_id: PHASE_ID, round_number: 1, match_number: 1, team1_id: "t-1", team2_id: "t-2", status: "COMPLETED" },
        { id: "s-2", phase_id: PHASE_ID, round_number: 1, match_number: 2, team1_id: "t-3", team2_id: "t-4", status: "PENDING" },
      ],
    });

    const incomplete = await callRoute(phaseRouter, { method: "POST", path: `/${PHASE_ID}/advance`, adminCheck: ownerA });
    expect(incomplete.status).toBe(400);
    expect(swissMock.generateNextRound).not.toHaveBeenCalled();

    // Termine le 2e match -> la ronde 1 est complète -> génération ronde 2
    db.current.tables.matches![1]!.status = "FF";
    const ready = await callRoute(phaseRouter, { method: "POST", path: `/${PHASE_ID}/advance`, adminCheck: ownerA });
    expect(ready.status).toBe(200);
    expect(ready.body).toMatchObject({ advancedCount: 1, nextRoundGenerated: true, nextRound: 2 });
    expect(swissMock.generateNextRound).toHaveBeenCalledWith(PHASE_ID, 2);

    // Concurrence SWS-06 : si generateNextRound renvoie false, l'API ne ment pas avec nextRoundGenerated: true
    swissMock.generateNextRound.mockResolvedValueOnce(false);
    const race = await callRoute(phaseRouter, { method: "POST", path: `/${PHASE_ID}/advance`, adminCheck: ownerA });
    expect(race.status).toBe(200);
    expect(race.body).toMatchObject({ advancedCount: 0, nextRoundGenerated: false });
  });

  it("AUTO-05 / AUD-ARC-01: refuse 400 TOURNAMENT_NOT_ACTIVE si le tournoi n'est pas ACTIVE et évite les lectures N+1 sur phases", async () => {
    setupBracketDb();
    db.current!.tables.tournaments![0]!.status = "COMPLETED";

    const inactive = await callRoute(phaseRouter, { method: "POST", path: `/${PHASE_ID}/advance`, adminCheck: ownerA });
    expect(inactive.status).toBe(400);
    expect(inactive.body).toMatchObject({ code: "TOURNAMENT_NOT_ACTIVE" });

    // Réactive le tournoi et ajoute un 2e match gagnant à avancer en une passe -> 1 seule lecture `phases`
    db.current!.tables.tournaments![0]!.status = "ACTIVE";
    db.current!.tables.matches![1]!.team1_score = 2;
    db.current!.tables.matches![1]!.team2_score = 0;
    db.current!.reads.length = 0;

    const ok = await callRoute(phaseRouter, { method: "POST", path: `/${PHASE_ID}/advance`, adminCheck: ownerA });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ advancedCount: 2, nextRoundGenerated: false });

    const phaseReads = db.current!.reads.filter((r) => r.table === "phases");
    expect(phaseReads).toHaveLength(1);
  });
});
