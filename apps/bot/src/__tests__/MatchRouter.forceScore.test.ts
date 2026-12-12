import { describe, it, expect, vi, beforeEach } from "vitest";
import { FakeSupabase } from "./helpers/fakeSupabase";
import { callRoute } from "./helpers/route";
import { hasProgressionWarning, hasStandingsWarning } from "@hub/shared";
import type { AdminCheck } from "../middleware/auth";

const db = vi.hoisted(() => ({ current: null as FakeSupabase | null }));
const tenant = vi.hoisted(() => ({ allowed: true }));

const rpc = vi.hoisted(() => ({ calls: [] as { name: string; args: Record<string, unknown> }[], fail: false }));

vi.mock("../lib/supabase", () => ({
  supabase: {
    from: (table: string) => {
      if (!db.current) throw new Error("FakeSupabase non initialisé");
      return db.current.from(table);
    },
    // assign_team_to_match (SCR-07) : place l'équipe dans le premier slot libre du match cible.
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpc.calls.push({ name, args });
      // LB-10 (#191) : le classement s'écrit via la RPC atomique émulée par FakeSupabase.
      if (name === "update_phase_standings") return db.current?.rpc(name, args);
      if (rpc.fail) return { data: null, error: { message: "RPC error", code: "PGRST_ERROR" } };
      const target = db.current?.tables.matches?.find((m) => m.id === args.p_target_match_id);
      if (!target) return { data: [], error: null };
      if (!target.team1_id) target.team1_id = args.p_team_id;
      else if (!target.team2_id) target.team2_id = args.p_team_id;
      else return { data: [], error: null };
      return { data: [{ ...target }], error: null };
    },
  },
}));
vi.mock("../utils/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../utils/tenant", () => ({
  getAuthenticatedGuildId: (req: { adminCheck?: AdminCheck }) => req.adminCheck?.guildId ?? null,
  verifyMatchOrganization: vi.fn(async () => tenant.allowed),
  resolveOrganization: vi.fn(async () => ({ id: "org-1", slug: "org", discordEnabled: true, discordGuildId: "guild-1" })),
}));

import { matchRouter } from "../routes/MatchRouter";

const adminCheck: AdminCheck = { discordId: "to-1", guildId: "guild-1", access: { level: "SERVER", reason: "TO_ROLE" } };

function seedGroupPhase(settings: Record<string, unknown> = {}) {
  db.current = new FakeSupabase({
    phases: [{ id: "phase-1", format: "ROUND_ROBIN", settings }],
    groups: [{ id: "group-1", phase_id: "phase-1" }],
    phase_teams: [
      { phase_id: "phase-1", team_id: "A", group_id: "group-1", points: 0, wins: 0 },
      { phase_id: "phase-1", team_id: "B", group_id: "group-1", points: 0, wins: 0 },
    ],
    matches: [{
      id: "match-1", phase_id: "phase-1", group_id: "group-1",
      team1_id: "A", team2_id: "B", team1_score: 0, team2_score: 0, status: "PENDING",
      next_match_winner_id: null, next_match_loser_id: null, discord_channel_id: null,
    }],
  });
  return db.current;
}

function seedEliminationPhase() {
  db.current = new FakeSupabase({
    phases: [{ id: "phase-e", format: "SINGLE_ELIM", settings: {} }],
    matches: [
      {
        id: "match-1", phase_id: "phase-e", group_id: null,
        team1_id: "A", team2_id: "B", team1_score: 0, team2_score: 0, status: "PENDING",
        next_match_winner_id: "match-2", next_match_loser_id: null, discord_channel_id: null,
      },
      {
        id: "match-2", phase_id: "phase-e", group_id: null,
        team1_id: null, team2_id: "C", team1_score: 0, team2_score: 0, status: "PENDING",
        next_match_winner_id: null, next_match_loser_id: null, discord_channel_id: null,
      },
    ],
  });
  return db.current;
}

function putForceScore(body: unknown) {
  return callRoute(matchRouter, { method: "PUT", path: "/match-1/force-score", body, adminCheck });
}

function forceScore(team1_score: number, team2_score: number, status: "COMPLETED" | "FF" = "COMPLETED") {
  return putForceScore({ team1_score, team2_score, status, guildId: "guild-1" });
}

const statusOf = (fake: FakeSupabase, id: string) => fake.tables.matches?.find((m) => m.id === id)?.status;

describe("PUT /:id/force-score — classement des poules (#51)", () => {
  beforeEach(() => {
    tenant.allowed = true;
    rpc.calls = [];
  });

  it("LB-06: score forcé sur un match de poule ➜ phase_teams recalculé (Discord = web)", async () => {
    const fake = seedGroupPhase();
    const res = await forceScore(2, 1);

    expect(res.status).toBe(200);
    const teams = fake.tables.phase_teams ?? [];
    expect(teams.find((t) => t.team_id === "A")).toMatchObject({ played: 1, wins: 1, points: 3, differential: 1 });
    expect(teams.find((t) => t.team_id === "B")).toMatchObject({ played: 1, losses: 1, points: 0, differential: -1 });
  });

  it("LB-10: lecture des équipes du groupe en échec ➜ 200 + standingsWarning, score persisté, classement précédent conservé", async () => {
    const fake = seedGroupPhase();
    const before = (fake.tables.phase_teams ?? []).map((t) => ({ ...t }));
    fake.tableErrors.phase_teams = { code: "XX000", message: "read phase_teams failed" };

    const res = await forceScore(2, 1);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ standingsWarning: "STANDINGS_RECALC_FAILED", match: { id: "match-1", status: "COMPLETED" } });
    expect(hasStandingsWarning(res.body)).toBe(true);
    expect(statusOf(fake, "match-1")).toBe("COMPLETED");
    expect(fake.tables.phase_teams).toEqual(before);
  });

  it("LB-10: RPC update_phase_standings en échec ➜ 200 + standingsWarning ; re-forcer recalcule sans avertissement", async () => {
    const fake = seedGroupPhase();
    fake.tableErrors.update_phase_standings = { code: "XX000", message: "rpc down" };

    const failed = await forceScore(2, 1);
    expect(failed.status).toBe(200);
    expect(hasStandingsWarning(failed.body)).toBe(true);
    expect(fake.tables.phase_teams?.find((t) => t.team_id === "A")).toMatchObject({ points: 0 });

    delete fake.tableErrors.update_phase_standings;
    const retried = await forceScore(2, 1);
    expect(retried.body).not.toHaveProperty("standingsWarning");
    expect(fake.tables.phase_teams?.find((t) => t.team_id === "A")).toMatchObject({ played: 1, points: 3 });
  });

  it("SEC: match d'un autre serveur ➜ 403, aucun score ni classement écrit", async () => {
    const fake = seedGroupPhase();
    tenant.allowed = false;
    const res = await forceScore(2, 1);

    expect(res.status).toBe(403);
    expect(fake.writes).toEqual([]);
  });
});

describe("PUT /:id/force-score — forfait déclaré par un TO (#77)", () => {
  beforeEach(() => {
    tenant.allowed = true;
    rpc.calls = [];
  });

  it("SCR-10: forfait 3-0 ➜ match enregistré FF, forfait exclusif appliqué au perdant (LB-05)", async () => {
    const fake = seedGroupPhase({ points_win: 3, points_loss: 1, points_forfeit: -1 });
    const res = await forceScore(3, 0, "FF");

    expect(res.status).toBe(200);
    expect(statusOf(fake, "match-1")).toBe("FF");
    const teams = fake.tables.phase_teams ?? [];
    expect(teams.find((t) => t.team_id === "A")).toMatchObject({ played: 1, wins: 1, forfeits: 0, points: 3 });
    expect(teams.find((t) => t.team_id === "B")).toMatchObject({ played: 1, losses: 0, forfeits: 1, points: -1 });
  });

  it("SCR-10: score ordinaire ➜ match enregistré COMPLETED, le perdant prend une défaite", async () => {
    const fake = seedGroupPhase({ points_win: 3, points_loss: 1, points_forfeit: -1 });
    const res = await forceScore(2, 1, "COMPLETED");

    expect(res.status).toBe(200);
    expect(statusOf(fake, "match-1")).toBe("COMPLETED");
    const teams = fake.tables.phase_teams ?? [];
    expect(teams.find((t) => t.team_id === "B")).toMatchObject({ played: 1, losses: 1, forfeits: 0, points: 1 });
  });

  it.each([
    ["statut hors liste (BYE)", { team1_score: 1, team2_score: 0, status: "BYE" }],
    ["statut absent", { team1_score: 1, team2_score: 0 }],
    ["score décimal", { team1_score: 1.5, team2_score: 0, status: "COMPLETED" }],
    ["score négatif", { team1_score: -1, team2_score: 0, status: "FF" }],
    ["score > 99", { team1_score: 100, team2_score: 0, status: "COMPLETED" }],
    ["score en chaîne", { team1_score: "3", team2_score: 0, status: "FF" }],
  ])("SCR-01 / SCR-10: corps invalide (%s) ➜ 400, aucune écriture", async (_label, body) => {
    const fake = seedGroupPhase();
    const res = await putForceScore({ ...body, guildId: "guild-1" });

    expect(res.status).toBe(400);
    expect(fake.writes).toEqual([]);
    expect(statusOf(fake, "match-1")).toBe("PENDING");
  });

  it("SCR-10: forfait 2-0 en élimination ➜ match FF, le vainqueur progresse au match suivant", async () => {
    const fake = seedEliminationPhase();
    const res = await forceScore(2, 0, "FF");

    expect(res.status).toBe(200);
    expect(statusOf(fake, "match-1")).toBe("FF");
    expect(rpc.calls).toEqual([
      { name: "assign_team_to_match", args: { p_target_match_id: "match-2", p_team_id: "A" } },
    ]);
    expect(fake.tables.matches?.find((m) => m.id === "match-2")).toMatchObject({ team1_id: "A", team2_id: "C" });
  });

  it("DISC-18 (#102): score forcé en élimination annonce le résultat ET le match suivant dans phases.discord_channel_id", async () => {
    const fake = seedEliminationPhase();
    fake.tables.phases![0]!.discord_channel_id = "ch-phase-e";
    fake.tables.phases![0]!.tournament_id = "tour-1";
    fake.tables.tournaments = [{ id: "tour-1", organization_id: "org-1", language: "fr" }];
    fake.tables.organization_integrations = [
      { id: "int-1", organization_id: "org-1", provider: "DISCORD", external_id: "guild-1", enabled: true, status: "CONNECTED", config: {} },
    ];
    fake.tables.teams = [
      { id: "A", name: "Alpha", captain_discord_id: "111111111111111111", tournament_id: "tour-1" },
      { id: "B", name: "Bravo", captain_discord_id: "222222222222222222", tournament_id: "tour-1" },
      { id: "C", name: "Charlie", captain_discord_id: "333333333333333333", tournament_id: "tour-1" },
    ];

    const { IntegrationBus } = await import("../services/IntegrationBus");
    const { discordIntegrationPlugin } = await import("../services/integrations/DiscordIntegrationPlugin");
    IntegrationBus.clearPlugins();
    IntegrationBus.registerPlugin(discordIntegrationPlugin);

    const phaseChannel = {
      id: "ch-phase-e",
      guildId: "guild-1",
      isTextBased: () => true,
      send: vi.fn().mockResolvedValue({ id: "msg-1" }),
    };
    const discordClient = { channels: { fetch: vi.fn(async (id: string) => (id === "ch-phase-e" ? phaseChannel : null)) } };

    const res = await callRoute(matchRouter, {
      method: "PUT",
      path: "/match-1/force-score",
      body: { team1_score: 2, team2_score: 1, status: "COMPLETED", guildId: "guild-1" },
      adminCheck,
      locals: { discordClient },
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ integrationWarnings: [] });
    expect(phaseChannel.send).toHaveBeenCalledTimes(2);
    // 1er message : embed du score arbitré
    const firstArg = phaseChannel.send.mock.calls[0]?.[0] as { embeds?: { data?: { description?: string } }[] };
    expect(firstArg?.embeds?.[0]?.data?.description).toContain("Alpha");
    expect(firstArg?.embeds?.[0]?.data?.description).toContain("Bravo");
    // 2e message : annonce du match suivant (Alpha vs Charlie)
    expect(phaseChannel.send.mock.calls[1]?.[0]).toContain("NOUVEAU MATCH DE BRACKET");
    expect(phaseChannel.send.mock.calls[1]?.[0]).toContain("Alpha");
    expect(phaseChannel.send.mock.calls[1]?.[0]).toContain("Charlie");
    IntegrationBus.clearPlugins();
  });

  it("AUD-SEC-01: un salon cross-guild rejeté ne doit jamais être réutilisé par progressTeams", async () => {
    const fake = seedEliminationPhase();
    fake.tables.phases![0]!.discord_channel_id = "ch-foreign";
    fake.tables.phases![0]!.tournament_id = "tour-1";
    fake.tables.tournaments = [{ id: "tour-1", organization_id: "org-1", language: "fr" }];
    fake.tables.organization_integrations = [
      { id: "int-1", organization_id: "org-1", provider: "DISCORD", external_id: "guild-1", enabled: true, status: "CONNECTED", config: {} },
    ];
    fake.tables.teams = [
      { id: "A", name: "Alpha", captain_discord_id: "111111111111111111", tournament_id: "tour-1" },
      { id: "B", name: "Bravo", captain_discord_id: "222222222222222222", tournament_id: "tour-1" },
      { id: "C", name: "Charlie", captain_discord_id: "333333333333333333", tournament_id: "tour-1" },
    ];

    const { IntegrationBus } = await import("../services/IntegrationBus");
    const { discordIntegrationPlugin } = await import("../services/integrations/DiscordIntegrationPlugin");
    IntegrationBus.clearPlugins();
    IntegrationBus.registerPlugin(discordIntegrationPlugin);

    const foreignChannel = {
      id: "ch-foreign",
      guildId: "guild-other",
      isTextBased: () => true,
      send: vi.fn().mockResolvedValue({ id: "msg-foreign" }),
    };
    const discordClient = { channels: { fetch: vi.fn(async () => foreignChannel) } };

    try {
      const res = await callRoute(matchRouter, {
        method: "PUT",
        path: "/match-1/force-score",
        body: { team1_score: 2, team2_score: 1, status: "COMPLETED", guildId: "guild-1" },
        adminCheck,
        locals: { discordClient },
      });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ integrationWarnings: [{ provider: "DISCORD", code: "INTEGRATION_FAILED" }] });
      // Ni l'annonce de score ni le match suivant ne doivent fuiter dans le serveur tiers
      expect(foreignChannel.send).not.toHaveBeenCalled();
      expect(fake.tables.matches?.find((m) => m.id === "match-2")).toMatchObject({ team1_id: "A", team2_id: "C" });
    } finally {
      IntegrationBus.clearPlugins();
    }
  });

  it("AUD-BUG-01: une égalité légitime en poules (ROUND_ROBIN) ne déclenche pas d'alerte MATCH NUL / @TO", async () => {
    const fake = seedGroupPhase();
    fake.tables.phases![0]!.tournament_id = "tour-1";
    fake.tables.groups![0]!.discord_channel_id = "ch-group-1";
    fake.tables.tournaments = [{ id: "tour-1", organization_id: "org-1", language: "fr" }];
    fake.tables.organization_integrations = [
      { id: "int-1", organization_id: "org-1", provider: "DISCORD", external_id: "guild-1", enabled: true, status: "CONNECTED", config: {} },
    ];
    fake.tables.teams = [
      { id: "A", name: "Alpha", captain_discord_id: "111111111111111111", tournament_id: "tour-1" },
      { id: "B", name: "Bravo", captain_discord_id: "222222222222222222", tournament_id: "tour-1" },
    ];

    const { IntegrationBus } = await import("../services/IntegrationBus");
    const { discordIntegrationPlugin } = await import("../services/integrations/DiscordIntegrationPlugin");
    IntegrationBus.clearPlugins();
    IntegrationBus.registerPlugin(discordIntegrationPlugin);

    const groupChannel = {
      id: "ch-group-1",
      guildId: "guild-1",
      isTextBased: () => true,
      send: vi.fn().mockResolvedValue({ id: "msg-grp" }),
    };
    const discordClient = { channels: { fetch: vi.fn(async () => groupChannel) } };

    try {
      const res = await callRoute(matchRouter, {
        method: "PUT",
        path: "/match-1/force-score",
        body: { team1_score: 1, team2_score: 1, status: "COMPLETED", guildId: "guild-1" },
        adminCheck,
        locals: { discordClient },
      });

      expect(res.status).toBe(200);
      // Uniquement l'embed du score 1-1 ; jamais l'alerte d'auto-routing MATCH NUL
      expect(groupChannel.send).toHaveBeenCalledTimes(1);
      expect(groupChannel.send).not.toHaveBeenCalledWith(expect.stringContaining("MATCH NUL"));
    } finally {
      IntegrationBus.clearPlugins();
    }
  });
});

describe("PUT /:id/force-score — échec de progression après persistance (SCR-07, #179)", () => {
  beforeEach(() => {
    tenant.allowed = true;
    rpc.calls = [];
    rpc.fail = false;
  });

  it("SCR-07: RPC assign_team_to_match en échec ➜ 200 + progressionWarning, score persisté, aucune écriture directe sur le match suivant", async () => {
    const fake = seedEliminationPhase();
    rpc.fail = true;

    const res = await forceScore(2, 0);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      message: "Score forced; bracket progression failed",
      progressionWarning: "BRACKET_PROGRESSION_FAILED",
      match: { id: "match-1", status: "COMPLETED" },
    });
    expect(hasProgressionWarning(res.body)).toBe(true);
    expect(statusOf(fake, "match-1")).toBe("COMPLETED");
    expect(fake.tables.matches?.find((m) => m.id === "match-2")).toMatchObject({ team1_id: null, team2_id: "C" });
    const updatedIds = fake.writesTo("matches", "update").flatMap((w) => w.filters.flatMap((f) => (f.column === "id" && "value" in f ? [f.value] : [])));
    expect(updatedIds).toEqual(["match-1"]);
  });

  it("SCR-07: re-forcer le score rejoue la progression ➜ vainqueur placé, sans progressionWarning", async () => {
    const fake = seedEliminationPhase();
    rpc.fail = true;
    await forceScore(2, 0);

    rpc.fail = false;
    const res = await forceScore(2, 0);

    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty("progressionWarning");
    expect(res.body).toMatchObject({ message: "Score forced and bracket updated" });
    expect(hasProgressionWarning(res.body)).toBe(false);
    expect(fake.tables.matches?.find((m) => m.id === "match-2")).toMatchObject({ team1_id: "A", team2_id: "C" });
  });
});
