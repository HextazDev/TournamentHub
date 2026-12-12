import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSupabase } from "./helpers/fakeSupabase";

const db = vi.hoisted(() => ({ current: null as FakeSupabase | null }));
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
const progressAfterScore = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]): Promise<"PROGRESSED" | "BRACKET_PROGRESSION_FAILED"> => "PROGRESSED"),
);
const calculateGroupStandings = vi.hoisted(() =>
  vi.fn<(groupId: string) => Promise<"STANDINGS_UPDATED" | "STANDINGS_RECALC_FAILED">>(async () => "STANDINGS_UPDATED"),
);
const removePresence = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => ({ status: "done", nickname: "applied", role: "applied" })),
);
const hasPresenceFailure = vi.hoisted(() =>
  vi.fn((report: { status?: string; nickname?: string; role?: string }) =>
    report?.status === "done" && (report.nickname === "failed" || report.role === "failed"),
  ),
);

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
vi.mock("../utils/logger", () => ({ logger: log }));
vi.mock("../services/PhaseAdvancementService", () => ({
  PhaseAdvancementService: { progressAfterScore },
}));
vi.mock("../services/LeaderboardService", () => ({
  LeaderboardService: { calculateGroupStandings },
}));
vi.mock("../services/CaptainPresenceService", () => ({
  removePresence,
  hasPresenceFailure,
}));

import { playerRouter } from "../routes/PlayerRouter";
import { tournamentRouter } from "../routes/TournamentRouter";
import type { AdminCheck } from "../middleware/auth";
import { callRoute } from "./helpers/route";

const ORG_ID = "00000000-0000-0000-0000-000000000011";
const T_WEB = "00000000-0000-0000-0000-0000000000a1";
const PHASE_1 = "00000000-0000-0000-0000-0000000001a1";
const MATCH_1 = "00000000-0000-0000-0000-0000000002a1";
const TEAM_1 = "00000000-0000-0000-0000-0000000003a1";
const TEAM_2 = "00000000-0000-0000-0000-0000000003a2";

const orgOwnerCheck: AdminCheck = {
  discordId: "u-owner",
  guildId: ORG_ID,
  access: { level: "SERVER", reason: "SERVER_OWNER", nativeRole: "ORG_OWNER", source: "NATIVE" },
};

beforeEach(() => {
  vi.clearAllMocks();
  db.current = new FakeSupabase({
    organizations: [{ id: ORG_ID, slug: "web-org", name: "Web Esports", language: "fr" }],
    organization_members: [{ organization_id: ORG_ID, user_id: "u-owner", role: "ORG_OWNER" }],
    organization_integrations: [], // Aucune intégration Discord !
    tournaments: [
      {
        id: T_WEB,
        organization_id: ORG_ID,
        name: "Web Cup #1",
        status: "REGISTRATION",
        is_public: true,
        is_registration_open: false,
        checkin_mode: "ENABLED",
        discord_config: {},
      },
    ],
    phases: [{ id: PHASE_1, tournament_id: T_WEB, name: "Bracket", format: "SINGLE_ELIM", phase_order: 1 }],
    teams: [
      { id: TEAM_1, tournament_id: T_WEB, name: "Squids", captain_discord_id: "cap-1", is_checked_in: false },
      { id: TEAM_2, tournament_id: T_WEB, name: "Octos", captain_discord_id: "cap-2", is_checked_in: true },
    ],
    team_members: [],
    matches: [
      {
        id: MATCH_1,
        phase_id: PHASE_1,
        team1_id: TEAM_1,
        team2_id: TEAM_2,
        team1_score: 0,
        team2_score: 0,
        status: "PENDING",
      },
    ],
  });
});

describe("INT-02 / SEC-30 : Cycle de tournoi 100 % Web sans intégration Discord", () => {
  it("INT-02: crée un tournoi pour une organisation Web même lorsque la table server_settings est supprimée (Option 5A)", async () => {
    db.current!.tableErrors.server_settings = {
      code: "42P01",
      message: 'relation "public.server_settings" does not exist',
    };

    const createRes = await callRoute(tournamentRouter, {
      method: "POST",
      path: "/",
      adminCheck: orgOwnerCheck,
      body: {
        organization_id: ORG_ID,
        name: "Web Cup #2",
        language: "fr",
      },
    });

    expect(createRes.status).toBe(201);
    expect(createRes.body).toMatchObject({
      organization_id: ORG_ID,
      name: "Web Cup #2",
      status: "DRAFT",
      language: "fr",
    });
    expect(createRes.body).not.toHaveProperty("guild_id");
  });

  it("AUD-DAT-03: ne recopie pas les salons/rôles d'une intégration Discord désactivée dans un nouveau tournoi Web", async () => {
    db.current!.tables.organization_integrations!.push({
      id: "int-disabled",
      organization_id: ORG_ID,
      provider: "DISCORD",
      external_id: "111111111111111111",
      enabled: false,
      status: "DISCONNECTED",
      config: {
        to_role_id: "222222222222222222",
        captain_role_id: "333333333333333333",
        registration_channel_id: "444444444444444444",
      },
    });

    const createRes = await callRoute(tournamentRouter, {
      method: "POST",
      path: "/",
      adminCheck: orgOwnerCheck,
      body: {
        organization_id: ORG_ID,
        name: "Web Cup Disabled Discord",
        language: "fr",
      },
    });

    expect(createRes.status).toBe(201);
    expect(createRes.body).toMatchObject({
      organization_id: ORG_ID,
      discord_config: {},
    });
  });

  it("INT-02: ouvre les inscriptions, lance et clôture un tournoi d'une organisation Web sans salon ni bot Discord", async () => {
    db.current!.tables.teams![0]!.is_checked_in = true;
    const openRes = await callRoute(tournamentRouter, {
      method: "POST",
      path: `/${T_WEB}/registrations`,
      adminCheck: orgOwnerCheck,
      body: { action: "open" },
    });
    expect(openRes.status).toBe(200);
    expect(db.current?.tables.tournaments?.[0]?.is_registration_open).toBe(true);

    const launchRes = await callRoute(tournamentRouter, {
      method: "POST",
      path: `/${T_WEB}/launch`,
      adminCheck: orgOwnerCheck,
    });
    expect(launchRes.status).toBe(200);
    expect(db.current?.tables.tournaments?.[0]?.status).toBe("ACTIVE");

    const closeRes = await callRoute(tournamentRouter, {
      method: "POST",
      path: `/${T_WEB}/close`,
      adminCheck: orgOwnerCheck,
    });
    expect(closeRes.status).toBe(200);
    expect(db.current?.tables.tournaments?.[0]?.status).toBe("COMPLETED");
  });

  it("INT-02: permet à un joueur de s'inscrire avec son équipe depuis le Web quand les inscriptions sont ouvertes", async () => {
    db.current!.tables.tournaments![0]!.is_registration_open = true;

    const regRes = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_WEB}/register`,
      headers: { "x-discord-user-id": "cap-3" },
      body: {
        name: "Deep Cut",
        captain_ingame_name: "Shiver",
        captain_friend_code: "SW-1234-5678-9012",
        members: [{ ingame_name: "Frye", friend_code: "SW-0000-1111-2222" }],
      },
    });

    expect(regRes.status).toBe(201);
    expect(db.current?.tables.teams?.some((t) => t.name === "Deep Cut" && t.captain_discord_id === "cap-3")).toBe(true);
    expect(db.current?.tables.team_members).toHaveLength(2);
  });

  it("PERF-02: contrôle capacité et doublons par des count() ciblés sans charger toutes les équipes", async () => {
    db.current!.tables.tournaments![0]!.is_registration_open = true;
    db.current!.reads.length = 0;

    const regRes = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_WEB}/register`,
      headers: { "x-discord-user-id": "cap-3" },
      body: { name: "Deep Cut", captain_ingame_name: "Shiver", captain_friend_code: "SW-1234-5678-9012" },
    });

    expect(regRes.status).toBe(201);
    const teamReads = db.current!.reads.filter((r) => r.table === "teams");
    expect(teamReads.length).toBeGreaterThan(0);
    for (const read of teamReads) {
      expect(read.counting).toBe(true);
    }
  });

  it("PERF-02: refuse l'inscription quand la capacité MAX_FAKE_TEAMS est atteinte", async () => {
    db.current!.tables.tournaments![0]!.is_registration_open = true;
    const { MAX_FAKE_TEAMS } = await import("@hub/shared");
    db.current!.tables.teams = Array.from({ length: MAX_FAKE_TEAMS }, (_, i) => ({
      id: `team-cap-${i}`, tournament_id: T_WEB, name: `Team ${i}`, captain_discord_id: `cap-${i}`,
    }));

    const res = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_WEB}/register`,
      headers: { "x-discord-user-id": "cap-3" },
      body: { name: "Deep Cut", captain_ingame_name: "Shiver", captain_friend_code: "SW-1234-5678-9012" },
    });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: "TOURNAMENT_FULL" });
  });

  it("PERF-02: refuse un doublon de capitaine ou de nom d'équipe (insensible à la casse)", async () => {
    db.current!.tables.tournaments![0]!.is_registration_open = true;

    const dupCaptain = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_WEB}/register`,
      headers: { "x-discord-user-id": "cap-1" },
      body: { name: "Fresh Name", captain_ingame_name: "x", captain_friend_code: "SW-1234-5678-9012" },
    });
    expect(dupCaptain.status).toBe(409);
    expect(dupCaptain.body).toMatchObject({ code: "ALREADY_REGISTERED" });

    const dupName = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_WEB}/register`,
      headers: { "x-discord-user-id": "cap-3" },
      body: { name: "squids", captain_ingame_name: "x", captain_friend_code: "SW-1234-5678-9012" },
    });
    expect(dupName.status).toBe(409);
    expect(dupName.body).toMatchObject({ code: "ALREADY_REGISTERED" });
  });

  it("REG-09: une erreur DB sur les contrôles teams répond 500 au lieu de laisser passer l'inscription", async () => {
    db.current!.tables.tournaments![0]!.is_registration_open = true;
    db.current!.tableErrors.teams = { code: "08006", message: "db error" };

    const res = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_WEB}/register`,
      headers: { "x-discord-user-id": "cap-err" },
      body: { name: "Ghost Team", captain_ingame_name: "A", captain_friend_code: "SW-1234-5678-9012" },
    });
    expect(res.status).toBe(500);
  });

  it("REG-10: une équipe nommée '*' n'est pas rejetée comme doublon quand d'autres équipes existent", async () => {
    db.current!.tables.tournaments![0]!.is_registration_open = true;

    const star = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_WEB}/register`,
      headers: { "x-discord-user-id": "cap-star" },
      body: { name: "*", captain_ingame_name: "Star", captain_friend_code: "SW-1234-5678-9012" },
    });
    expect(star.status).toBe(201);

    const dupStar = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_WEB}/register`,
      headers: { "x-discord-user-id": "cap-star-2" },
      body: { name: "*", captain_ingame_name: "Star2", captain_friend_code: "SW-1234-5678-9013" },
    });
    expect(dupStar.status).toBe(409);
  });

  it("SEC-30 / ARC-01: respecte la fenêtre de check-in et refuse le check-in hors fenêtre ou désactivé", async () => {
    const future = new Date(Date.now() + 3600000).toISOString();
    const past = new Date(Date.now() - 3600000).toISOString();

    // 1. Fenêtre pas encore ouverte (start_at dans le futur)
    db.current!.tables.tournaments![0]!.checkin_start_at = future;
    db.current!.tables.tournaments![0]!.checkin_end_at = new Date(Date.now() + 7200000).toISOString();
    const tooEarly = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_WEB}/checkin`,
      headers: { "x-discord-user-id": "cap-1" },
    });
    expect(tooEarly.status).toBe(400);
    expect((tooEarly.body as { error: string }).error).toContain("pas encore ouverte");

    // 2. Fenêtre terminée (end_at dans le passé)
    db.current!.tables.tournaments![0]!.checkin_start_at = new Date(Date.now() - 7200000).toISOString();
    db.current!.tables.tournaments![0]!.checkin_end_at = past;
    const tooLate = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_WEB}/checkin`,
      headers: { "x-discord-user-id": "cap-1" },
    });
    expect(tooLate.status).toBe(400);
    expect((tooLate.body as { error: string }).error).toContain("terminée");

    // 3. Check-in désactivé
    db.current!.tables.tournaments![0]!.checkin_mode = "DISABLED";
    db.current!.tables.tournaments![0]!.checkin_start_at = null;
    db.current!.tables.tournaments![0]!.checkin_end_at = null;
    const disabledRes = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_WEB}/checkin`,
      headers: { "x-discord-user-id": "cap-1" },
    });
    expect(disabledRes.status).toBe(400);
    expect((disabledRes.body as { error: string }).error).toContain("désactivé");

    // 4. Fenêtre ouverte ➜ succès
    db.current!.tables.tournaments![0]!.checkin_mode = "ENABLED";
    db.current!.tables.tournaments![0]!.checkin_start_at = past;
    db.current!.tables.tournaments![0]!.checkin_end_at = future;

    const intruder = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_WEB}/checkin`,
      headers: { "x-discord-user-id": "random-user" },
    });
    expect(intruder.status).toBe(403);

    const captainCheckin = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_WEB}/checkin`,
      headers: { "x-discord-user-id": "cap-1" },
    });
    expect(captainCheckin.status).toBe(200);
    expect(db.current?.tables.teams?.find((t) => t.id === TEAM_1)?.is_checked_in).toBe(true);
  });

  it("ARC-02: refuse de relancer un tournoi déjà ACTIVE", async () => {
    db.current!.tables.tournaments![0]!.status = "ACTIVE";
    const res = await callRoute(tournamentRouter, {
      method: "POST",
      path: `/${T_WEB}/launch`,
      adminCheck: orgOwnerCheck,
      body: { uncheckedTeams: "keep" },
    });
    expect(res.status).toBe(400);
  });

  it("LCH-01: sans choix du TO, des équipes non check-in bloquent le lancement sans rien supprimer", async () => {
    const res = await callRoute(tournamentRouter, {
      method: "POST",
      path: `/${T_WEB}/launch`,
      adminCheck: orgOwnerCheck,
    });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: "UNCHECKED_TEAMS", uncheckedCount: 1 });
    expect(db.current?.tables.teams).toHaveLength(2);
    expect(db.current?.tables.tournaments?.[0]?.status).toBe("REGISTRATION");
  });

  it("LCH-02: `keep` conserve les équipes non check-in et lance", async () => {
    const res = await callRoute(tournamentRouter, {
      method: "POST",
      path: `/${T_WEB}/launch`,
      adminCheck: orgOwnerCheck,
      body: { uncheckedTeams: "keep" },
    });
    expect(res.status).toBe(200);
    expect(db.current?.tables.teams).toHaveLength(2);
    expect(db.current?.tables.tournaments?.[0]?.status).toBe("ACTIVE");
  });

  it("LCH-03: `remove` retire uniquement les non check-in, après le passage à ACTIVE", async () => {
    db.current!.tables.teams!.push({ id: "t3", tournament_id: T_WEB, name: "Third", captain_discord_id: "cap-x", is_checked_in: true });
    const res = await callRoute(tournamentRouter, {
      method: "POST",
      path: `/${T_WEB}/launch`,
      adminCheck: orgOwnerCheck,
      body: { uncheckedTeams: "remove" },
    });
    expect(res.status).toBe(200);
    expect(db.current?.tables.teams?.map((t) => t.id).sort()).toEqual([TEAM_2, "t3"].sort());
    expect(db.current?.tables.tournaments?.[0]?.status).toBe("ACTIVE");
    const writes = db.current!.writes.map((w) => `${w.table}:${w.op}`);
    expect(writes.indexOf("tournaments:update")).toBeLessThan(writes.indexOf("teams:delete"));
  });

  it("LCH-04: `remove` refuse de retirer une équipe déjà placée dans une phase", async () => {
    db.current!.tables.phase_teams = [{ phase_id: PHASE_1, team_id: TEAM_1 }];
    db.current!.tables.teams!.push({ id: "t3", tournament_id: T_WEB, name: "Third", captain_discord_id: "cap-x", is_checked_in: true });
    const res = await callRoute(tournamentRouter, {
      method: "POST",
      path: `/${T_WEB}/launch`,
      adminCheck: orgOwnerCheck,
      body: { uncheckedTeams: "remove" },
    });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: "UNCHECKED_TEAMS_PLACED" });
    expect(db.current?.tables.teams).toHaveLength(3);
    expect(db.current?.tables.tournaments?.[0]?.status).toBe("REGISTRATION");
  });

  it("LCH-05: check-in DISABLED ➜ aucune équipe n'est considérée non check-in", async () => {
    db.current!.tables.tournaments![0]!.checkin_mode = "DISABLED";
    const res = await callRoute(tournamentRouter, {
      method: "POST",
      path: `/${T_WEB}/launch`,
      adminCheck: orgOwnerCheck,
    });
    expect(res.status).toBe(200);
    expect(db.current?.tables.teams).toHaveLength(2);
  });

  it("LCH-06: refuse un lancement sans phase ou avec moins de 2 équipes restantes", async () => {
    db.current!.tables.tournaments![0]!.checkin_mode = "DISABLED";
    db.current!.tables.phases = [];
    const noPhase = await callRoute(tournamentRouter, {
      method: "POST",
      path: `/${T_WEB}/launch`,
      adminCheck: orgOwnerCheck,
    });
    expect(noPhase.status).toBe(400);
    db.current!.tables.phases = [{ id: PHASE_1, tournament_id: T_WEB, name: "Bracket", format: "SINGLE_ELIM", phase_order: 1 }];
    db.current!.tables.tournaments![0]!.checkin_mode = "ENABLED";
    const tooFew = await callRoute(tournamentRouter, {
      method: "POST",
      path: `/${T_WEB}/launch`,
      adminCheck: orgOwnerCheck,
      body: { uncheckedTeams: "remove" },
    });
    expect(tooFew.status).toBe(400);
    expect(db.current?.tables.teams).toHaveLength(2);
    expect(db.current?.tables.tournaments?.[0]?.status).toBe("REGISTRATION");
  });

  it("LCH-07: la clôture exige un tournoi ACTIVE", async () => {
    const res = await callRoute(tournamentRouter, {
      method: "POST",
      path: `/${T_WEB}/close`,
      adminCheck: orgOwnerCheck,
    });
    expect(res.status).toBe(400);
    expect(db.current?.tables.tournaments?.[0]?.status).toBe("REGISTRATION");
  });

  it("DAT-02 / REG-11: refuse un code ami invalide sur un tournoi configuré en SWITCH_FC, capitaine comme joueur", async () => {
    db.current!.tables.tournaments![0]!.is_registration_open = true;
    db.current!.tables.tournaments![0]!.player_id_type = "SWITCH_FC";
    db.current!.tables.tournaments![0]!.player_id_required = true;
    for (const body of [
      { name: "Bad", captain_ingame_name: "x", captain_friend_code: "pas-un-code" },
      { name: "Bad", captain_ingame_name: "x", captain_friend_code: "" },
      { name: "Bad", captain_ingame_name: "x", captain_friend_code: "SW-1234-5678-9012", members: [{ ingame_name: "y", friend_code: "1234" }] },
    ]) {
      const res = await callRoute(playerRouter, {
        method: "POST",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "cap-9" },
        body,
      });
      expect(res.status).toBe(400);
    }
    expect(db.current?.tables.teams).toHaveLength(2);
  });

  it("SCR-11: un score adverse différent ne valide pas le match et ne fait rien progresser", async () => {
    db.current!.tables.tournaments![0]!.status = "ACTIVE";
    await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "cap-1" },
      body: { team1_score: 2, team2_score: 0 },
    });
    const res = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "cap-2" },
      body: { team1_score: 0, team2_score: 2 },
    });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: "SCORE_MISMATCH" });
    expect(db.current?.tables.matches?.[0]).toMatchObject({ status: "WAITING_VALIDATION", team1_score: 2, team2_score: 0 });
    expect(progressAfterScore).not.toHaveBeenCalled();
  });

  it("SCR-11: la validation fait progresser le vainqueur du score enregistré", async () => {
    db.current!.tables.tournaments![0]!.status = "ACTIVE";
    await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "cap-1" },
      body: { team1_score: 2, team2_score: 0 },
    });
    const res = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "cap-2" },
      body: { team1_score: 2, team2_score: 0 },
    });
    expect(res.status).toBe(200);
    expect(progressAfterScore).toHaveBeenCalledTimes(1);
    expect(progressAfterScore.mock.calls[0]?.[2]).toBe(TEAM_1);
    expect(progressAfterScore.mock.calls[0]?.[3]).toBe(TEAM_2);
  });

  it("SCR-12: le capitaine adverse conteste ➜ CONTESTED, sans progression ; le déclarant et un tiers sont refusés", async () => {
    db.current!.tables.tournaments![0]!.status = "ACTIVE";
    await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "cap-1" },
      body: { team1_score: 2, team2_score: 0 },
    });
    for (const user of ["cap-1", "random-user"]) {
      const denied = await callRoute(playerRouter, {
        method: "POST",
        path: `/matches/${MATCH_1}/contest-score`,
        headers: { "x-discord-user-id": user },
      });
      expect(denied.status).toBe(403);
    }
    const res = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/contest-score`,
      headers: { "x-discord-user-id": "cap-2" },
    });
    expect(res.status).toBe(200);
    expect(db.current?.tables.matches?.[0]?.status).toBe("CONTESTED");
    expect(progressAfterScore).not.toHaveBeenCalled();
    const again = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/contest-score`,
      headers: { "x-discord-user-id": "cap-2" },
    });
    expect(again.status).toBe(400);
  });

  it("SEC-31: le staff ne peut pas saisir le score d'un match sans ses deux équipes", async () => {
    db.current!.tables.tournaments![0]!.status = "ACTIVE";
    db.current!.tables.matches![0]!.team2_id = null;
    const res = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "u-owner" },
      body: { team1_score: 3, team2_score: 0 },
    });
    expect(res.status).toBe(400);
    expect(db.current?.tables.matches?.[0]?.status).toBe("PENDING");
    expect(progressAfterScore).not.toHaveBeenCalled();
  });

  it("SEC-31: le staff résout un match contesté", async () => {
    db.current!.tables.tournaments![0]!.status = "ACTIVE";
    db.current!.tables.matches![0]!.status = "CONTESTED";
    const res = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "u-owner" },
      body: { team1_score: 3, team2_score: 0 },
    });
    expect(res.status).toBe(200);
    expect(db.current?.tables.matches?.[0]?.status).toBe("COMPLETED");
  });

  it("SCR-07 (#179): validation capitaine Web avec progression en échec ➜ 200 + progressionWarning, match COMPLETED", async () => {
    db.current!.tables.tournaments![0]!.status = "ACTIVE";
    progressAfterScore.mockResolvedValueOnce("BRACKET_PROGRESSION_FAILED");
    await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "cap-1" },
      body: { team1_score: 2, team2_score: 0 },
    });
    const res = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "cap-2" },
      body: { team1_score: 2, team2_score: 0 },
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ progressionWarning: "BRACKET_PROGRESSION_FAILED", integrationWarnings: [] });
    expect(db.current?.tables.matches?.[0]?.status).toBe("COMPLETED");
  });

  it("SCR-07 (#179): validation staff Web avec progression en échec ➜ 200 + progressionWarning ; succès ➜ aucun champ ajouté", async () => {
    db.current!.tables.tournaments![0]!.status = "ACTIVE";
    db.current!.tables.matches![0]!.status = "CONTESTED";
    progressAfterScore.mockResolvedValueOnce("BRACKET_PROGRESSION_FAILED");
    const res = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "u-owner" },
      body: { team1_score: 3, team2_score: 0 },
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ progressionWarning: "BRACKET_PROGRESSION_FAILED" });
    expect(db.current?.tables.matches?.[0]?.status).toBe("COMPLETED");

    db.current!.tables.matches![0]!.status = "CONTESTED";
    const ok = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "u-owner" },
      body: { team1_score: 3, team2_score: 0 },
    });
    expect(ok.status).toBe(200);
    expect(ok.body).not.toHaveProperty("progressionWarning");
  });

  it("LB-10 (#191): validation capitaine Web d'un match de poule, recalcul du classement en échec ➜ 200 + standingsWarning, match COMPLETED", async () => {
    db.current!.tables.tournaments![0]!.status = "ACTIVE";
    db.current!.tables.matches![0]!.group_id = "group-1";
    calculateGroupStandings.mockResolvedValueOnce("STANDINGS_RECALC_FAILED");
    await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "cap-1" },
      body: { team1_score: 2, team2_score: 0 },
    });
    const res = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "cap-2" },
      body: { team1_score: 2, team2_score: 0 },
    });
    expect(res.status).toBe(200);
    expect(calculateGroupStandings).toHaveBeenCalledWith("group-1");
    expect(res.body).toMatchObject({ standingsWarning: "STANDINGS_RECALC_FAILED" });
    expect(res.body).not.toHaveProperty("progressionWarning");
    expect(db.current?.tables.matches?.[0]?.status).toBe("COMPLETED");
  });

  it("LB-10 (#191): validation staff Web d'un match de poule, recalcul en échec ➜ standingsWarning ; succès ➜ aucun champ ajouté", async () => {
    db.current!.tables.tournaments![0]!.status = "ACTIVE";
    db.current!.tables.matches![0]!.group_id = "group-1";
    db.current!.tables.matches![0]!.status = "CONTESTED";
    calculateGroupStandings.mockResolvedValueOnce("STANDINGS_RECALC_FAILED");
    const res = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "u-owner" },
      body: { team1_score: 3, team2_score: 0 },
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ standingsWarning: "STANDINGS_RECALC_FAILED" });

    db.current!.tables.matches![0]!.status = "CONTESTED";
    const ok = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "u-owner" },
      body: { team1_score: 3, team2_score: 0 },
    });
    expect(ok.status).toBe(200);
    expect(ok.body).not.toHaveProperty("standingsWarning");
  });

  it("SEC-02 / SEC-30: flux de score complet avec validation adverse, atomicité et contrôle tournoi ACTIVE", async () => {
    // 1. Refus si le tournoi n'est pas ACTIVE
    db.current!.tables.tournaments![0]!.status = "REGISTRATION";
    const notActiveRes = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "cap-1" },
      body: { team1_score: 3, team2_score: 1 },
    });
    expect(notActiveRes.status).toBe(400);
    expect((notActiveRes.body as { error: string }).error).toContain("actif");

    // Le tournoi passe ACTIVE
    db.current!.tables.tournaments![0]!.status = "ACTIVE";

    // 2. Refus pour un utilisateur tiers
    const outsider = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "random-user" },
      body: { team1_score: 3, team2_score: 1 },
    });
    expect(outsider.status).toBe(403);
    expect(db.current?.tables.matches?.[0]?.status).toBe("PENDING");

    // 3. Le capitaine de Team 1 soumet le score ➜ WAITING_VALIDATION (sans progression de bracket)
    const cap1Report = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "cap-1" },
      body: { team1_score: 3, team2_score: 1 },
    });
    expect(cap1Report.status).toBe(200);
    expect(db.current?.tables.matches?.[0]).toMatchObject({
      team1_score: 3,
      team2_score: 1,
      status: "WAITING_VALIDATION",
      reported_by_team_id: TEAM_1,
    });
    expect(progressAfterScore).not.toHaveBeenCalled();

    // 4. Le même capitaine tente de revalider son propre score ➜ refus 400
    const cap1SelfConfirm = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "cap-1" },
      body: { team1_score: 3, team2_score: 1 },
    });
    expect(cap1SelfConfirm.status).toBe(400);
    expect((cap1SelfConfirm.body as { error: string }).error).toContain("capitaine adverse");

    // 5. Le capitaine adverse (Team 2) confirme ➜ COMPLETED et progression
    const cap2Confirm = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "cap-2" },
      body: { team1_score: 3, team2_score: 1 },
    });
    expect(cap2Confirm.status).toBe(200);
    expect(db.current?.tables.matches?.[0]?.status).toBe("COMPLETED");
    expect(progressAfterScore).toHaveBeenCalledTimes(1);

    // 6. Concurrence : une seconde confirmation sur le match déjà COMPLETED ➜ refusé (0 progression supplémentaire)
    const duplicateConfirm = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_1}/report-score`,
      headers: { "x-discord-user-id": "cap-2" },
      body: { team1_score: 3, team2_score: 1 },
    });
    expect(duplicateConfirm.status).toBe(400);
    expect(progressAfterScore).toHaveBeenCalledTimes(1); // Toujours 1 seule fois !
  });

  describe("SEC-10: inscription et lien de partage d'un tournoi privé", () => {
    const body = { name: "Private", captain_ingame_name: "x", captain_friend_code: "SW-1234-5678-9012" };
    beforeEach(() => {
      const row = db.current!.tables.tournaments![0]!;
      row.is_public = false;
      row.is_registration_open = true;
    });

    it("refuse un inconnu, sans jeton ni appartenance", async () => {
      const res = await callRoute(playerRouter, {
        method: "POST", path: `/tournaments/${T_WEB}/register`, headers: { "x-discord-user-id": "stranger" }, body,
      });
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ code: "PRIVATE_TOURNAMENT" });
    });

    it("le TO génère un lien, stocké haché, et son jeton ouvre l'inscription", async () => {
      const link = await callRoute(tournamentRouter, {
        method: "POST", path: `/${T_WEB}/invite-link`, adminCheck: orgOwnerCheck,
      });
      expect(link.status).toBe(201);
      const { token } = link.body as { token: string };
      expect(db.current?.tables.tournament_invite_tokens?.[0]?.token_hash).not.toBe(token);

      const wrong = await callRoute(playerRouter, {
        method: "POST", path: `/tournaments/${T_WEB}/register`, headers: { "x-discord-user-id": "stranger" },
        body: { ...body, invite_token: "x".repeat(43) },
      });
      expect(wrong.status).toBe(403);

      const ok = await callRoute(playerRouter, {
        method: "POST", path: `/tournaments/${T_WEB}/register`, headers: { "x-discord-user-id": "stranger" },
        body: { ...body, invite_token: token },
      });
      expect(ok.status).toBe(201);
    });

    it("régénérer invalide l'ancien lien, révoquer le supprime", async () => {
      const first = await callRoute(tournamentRouter, { method: "POST", path: `/${T_WEB}/invite-link`, adminCheck: orgOwnerCheck });
      await callRoute(tournamentRouter, { method: "POST", path: `/${T_WEB}/invite-link`, adminCheck: orgOwnerCheck });
      expect(db.current?.tables.tournament_invite_tokens).toHaveLength(1);
      const stale = await callRoute(playerRouter, {
        method: "POST", path: `/tournaments/${T_WEB}/register`, headers: { "x-discord-user-id": "stranger" },
        body: { ...body, invite_token: (first.body as { token: string }).token },
      });
      expect(stale.status).toBe(403);
      const revoke = await callRoute(tournamentRouter, { method: "DELETE", path: `/${T_WEB}/invite-link`, adminCheck: orgOwnerCheck });
      expect(revoke.status).toBe(200);
      expect(db.current?.tables.tournament_invite_tokens).toEqual([]);
    });

    it("sans auteur identifié, refuse (403) sans supprimer le lien existant (created_by NOT NULL)", async () => {
      const first = await callRoute(tournamentRouter, { method: "POST", path: `/${T_WEB}/invite-link`, adminCheck: orgOwnerCheck });
      expect(first.status).toBe(201);
      const before = db.current?.tables.tournament_invite_tokens;

      const res = await callRoute(tournamentRouter, {
        method: "POST", path: `/${T_WEB}/invite-link`, adminCheck: { ...orgOwnerCheck, discordId: "" },
      });

      expect(res.status).toBe(403);
      expect(db.current?.tables.tournament_invite_tokens).toEqual(before);
      expect(db.current?.tables.tournament_invite_tokens).toHaveLength(1);
    });

    it("un staff du tournoi peut s'inscrire", async () => {
      db.current!.tables.tournament_staff = [{ tournament_id: T_WEB, user_id: "staff-1", role: "CASTER" }];
      const res = await callRoute(playerRouter, {
        method: "POST", path: `/tournaments/${T_WEB}/register`, headers: { "x-discord-user-id": "staff-1" }, body,
      });
      expect(res.status).toBe(201);
    });
  });

  it("DISC-18 (#102): validation d'un score Web avec Discord actif émet onMatchCompleted et transmet expectedGuildId à progressAfterScore", async () => {
    db.current!.tables.tournaments![0]!.status = "ACTIVE";
    db.current!.tables.matches![0]!.status = "WAITING_VALIDATION";
    db.current!.tables.matches![0]!.team1_score = 2;
    db.current!.tables.matches![0]!.team2_score = 0;
    db.current!.tables.matches![0]!.reported_by_team_id = TEAM_1;
    db.current!.tables.organization_integrations = [
      { id: "int-d", organization_id: ORG_ID, provider: "DISCORD", external_id: "111111111111111111", enabled: true, status: "CONNECTED", config: {} },
    ];

    const onMatchCompleted = vi.fn(async () => undefined);
    const { IntegrationBus } = await import("../services/IntegrationBus");
    IntegrationBus.clearPlugins();
    IntegrationBus.registerPlugin({ provider: "DISCORD", onMatchCompleted });

    const fakeClient = { channels: { fetch: vi.fn() } };

    try {
      const res = await callRoute(playerRouter, {
        method: "POST",
        path: `/matches/${MATCH_1}/report-score`,
        headers: { "x-discord-user-id": "cap-2" },
        body: { team1_score: 2, team2_score: 0 },
        locals: { discordClient: fakeClient },
      });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ integrationWarnings: [] });
      expect(onMatchCompleted).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: ORG_ID,
          matchId: MATCH_1,
          guildId: "111111111111111111",
          data: expect.objectContaining({ source: "WEB_CAPTAIN", status: "COMPLETED", team1_score: 2, team2_score: 0 }),
        }),
      );
      expect(progressAfterScore).toHaveBeenCalledWith(
        expect.objectContaining({ id: MATCH_1 }),
        undefined,
        TEAM_1,
        TEAM_2,
        fakeClient,
        { expectedGuildId: "111111111111111111" },
      );
    } finally {
      IntegrationBus.clearPlugins();
    }
  });

  describe("REG-11 (#153): identifiant joueur opt-in configuré par le tournoi (NONE / SWITCH_FC / presets / CUSTOM)", () => {
    it("REG-11: en mode NONE (défaut), accepte l'inscription sans aucun code ami et stocke ''", async () => {
      db.current!.tables.tournaments![0]!.is_registration_open = true;
      db.current!.tables.tournaments![0]!.player_id_type = "NONE";
      db.current!.tables.tournaments![0]!.player_id_required = false;

      const res = await callRoute(playerRouter, {
        method: "POST",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "cap-none" },
        body: {
          name: "PC Squad",
          captain_ingame_name: "JettMain",
          members: [{ ingame_name: "SovaMain" }],
        },
      });

      expect(res.status).toBe(201);
      const inserted = db.current!.tables.team_members!.filter((m) => m.ingame_name === "JettMain" || m.ingame_name === "SovaMain");
      expect(inserted).toHaveLength(2);
      expect(inserted.every((m) => m.friend_code === "")).toBe(true);
    });

    it("REG-11: en mode RIOT_ID ou CUSTOM, accepte des identifiants longs (≤ 50 car.) et respecte player_id_required", async () => {
      db.current!.tables.tournaments![0]!.is_registration_open = true;
      db.current!.tables.tournaments![0]!.player_id_type = "RIOT_ID";
      db.current!.tables.tournaments![0]!.player_id_required = true;

      const missing = await callRoute(playerRouter, {
        method: "POST",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "cap-riot-miss" },
        body: { name: "Valo Team", captain_ingame_name: "TenZ", captain_friend_code: "" },
      });
      expect(missing.status).toBe(400);
      expect(missing.body).toMatchObject({ code: "PLAYER_ID_REQUIRED" });

      const longRiotId = "SuperLongValorantPlayerName#EUW123";
      const ok = await callRoute(playerRouter, {
        method: "POST",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "cap-riot-ok" },
        body: {
          name: "Valo Team",
          captain_ingame_name: "TenZ",
          captain_friend_code: longRiotId,
          members: [{ ingame_name: "Aspas", friend_code: "Aspas#BR1" }],
        },
      });
      expect(ok.status).toBe(201);
      expect(db.current!.tables.team_members!.find((m) => m.ingame_name === "TenZ")?.friend_code).toBe(longRiotId);

      // En optionnel (player_id_required = false), une valeur vide passe
      db.current!.tables.tournaments![0]!.player_id_type = "CUSTOM";
      db.current!.tables.tournaments![0]!.player_id_label = "BattleTag";
      db.current!.tables.tournaments![0]!.player_id_required = false;

      const optOk = await callRoute(playerRouter, {
        method: "POST",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "cap-custom-opt" },
        body: { name: "OW Squad", captain_ingame_name: "Tracer", captain_friend_code: "" },
      });
      expect(optOk.status).toBe(201);
    });

    it("REG-11: en mode SWITCH_FC optionnel, accepte vide mais refuse un format non SW-... et normalise en majuscules", async () => {
      db.current!.tables.tournaments![0]!.is_registration_open = true;
      db.current!.tables.tournaments![0]!.player_id_type = "SWITCH_FC";
      db.current!.tables.tournaments![0]!.player_id_required = false;

      const bad = await callRoute(playerRouter, {
        method: "POST",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "cap-sw-bad" },
        body: { name: "Bad Switch", captain_ingame_name: "Link", captain_friend_code: "not-a-fc" },
      });
      expect(bad.status).toBe(400);
      expect(bad.body).toMatchObject({ code: "INVALID_FRIEND_CODE" });

      const good = await callRoute(playerRouter, {
        method: "POST",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "cap-sw-ok" },
        body: {
          name: "Good Switch",
          captain_ingame_name: "Link",
          captain_friend_code: "sw-1234-5678-9012",
          members: [{ ingame_name: "Zelda", friend_code: "" }],
        },
      });
      expect(good.status).toBe(201);
      expect(db.current!.tables.team_members!.find((m) => m.ingame_name === "Link")?.friend_code).toBe("SW-1234-5678-9012");
      expect(db.current!.tables.team_members!.find((m) => m.ingame_name === "Zelda")?.friend_code).toBe("");
    });

    it("REG-11: rejette les caractères de contrôle et les identifiants > 50 caractères", async () => {
      db.current!.tables.tournaments![0]!.is_registration_open = true;
      db.current!.tables.tournaments![0]!.player_id_type = "RIOT_ID";

      for (const body of [
        { name: "Bad\nTeam", captain_ingame_name: "Ok", captain_friend_code: "Ok#1" },
        { name: "Ok Team", captain_ingame_name: "Bad\tNick", captain_friend_code: "Ok#1" },
        { name: "Ok Team", captain_ingame_name: "Ok", captain_friend_code: "A".repeat(51) },
        { name: "Ok Team", captain_ingame_name: "Ok", captain_friend_code: "Bad\u0000ID" },
      ]) {
        const res = await callRoute(playerRouter, {
          method: "POST",
          path: `/tournaments/${T_WEB}/register`,
          headers: { "x-discord-user-id": "cap-ctrl" },
          body,
        });
        expect(res.status).toBe(400);
      }
    });
  });

  describe("REG-12 (#153): mode FFA, édition atomique du roster (PUT) et garde-fou check-in", () => {
    it("REG-12: en mode FFA, autorise l'inscription solo (avec ou sans name distinct) et refuse les coéquipiers (400 FFA_NO_TEAMMATES)", async () => {
      db.current!.tables.tournaments![0]!.is_registration_open = true;
      db.current!.tables.tournaments![0]!.participation_mode = "FFA";
      db.current!.tables.tournaments![0]!.player_id_type = "NONE";

      const withTeammates = await callRoute(playerRouter, {
        method: "POST",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "ffa-bad" },
        body: {
          name: "SoloPlayer",
          captain_ingame_name: "SoloPlayer",
          members: [{ ingame_name: "Duo" }],
        },
      });
      expect(withTeammates.status).toBe(400);
      expect(withTeammates.body).toMatchObject({ code: "FFA_NO_TEAMMATES" });

      const solo = await callRoute(playerRouter, {
        method: "POST",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "ffa-ok" },
        body: {
          captain_ingame_name: "MKLeo",
        },
      });
      expect(solo.status).toBe(201);
      expect(db.current!.tables.teams!.some((t) => t.name === "MKLeo" && t.captain_discord_id === "ffa-ok")).toBe(true);
    });

    it("REG-12 / CHK-06: PUT met à jour le roster atomiquement et débloque le check-in", async () => {
      const tourney = db.current!.tables.tournaments![0]!;
      tourney.participation_mode = "TEAM";
      tourney.team_size = 3;
      tourney.player_id_type = "RIOT_ID";
      tourney.player_id_required = true;
      tourney.checkin_start_at = new Date(Date.now() - 60_000).toISOString();
      tourney.checkin_end_at = new Date(Date.now() + 3_600_000).toISOString();

      db.current!.tables.team_members = [
        { id: "m-cap-1", team_id: TEAM_1, user_id: "cap-1", ingame_name: "Shiver", friend_code: "Shiver#1", is_captain: true },
      ];

      // Avant édition : check-in refusé (1/3)
      const blockedCheckin = await callRoute(playerRouter, {
        method: "POST",
        path: `/tournaments/${T_WEB}/checkin`,
        headers: { "x-discord-user-id": "cap-1" },
      });
      expect(blockedCheckin.status).toBe(400);
      expect(blockedCheckin.body).toMatchObject({ code: "ROSTER_TOO_SMALL", current: 1, required: 3 });

      // Édition du roster pour ajouter 2 coéquipiers + 1 remplaçant (4/3)
      const editRes = await callRoute(playerRouter, {
        method: "PUT",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "cap-1" },
        body: {
          captain_ingame_name: "ShiverUpdated",
          captain_friend_code: "Shiver#EUW",
          members: [
            { ingame_name: "Frye", friend_code: "Frye#EUW" },
            { ingame_name: "BigMan", friend_code: "BigMan#EUW" },
            { ingame_name: "Sub1", friend_code: "Sub1#EUW" },
          ],
        },
      });
      expect(editRes.status).toBe(200);
      expect(db.current!.tables.team_members!.filter((m) => m.team_id === TEAM_1)).toHaveLength(4);

      // Après édition : check-in accepté
      const okCheckin = await callRoute(playerRouter, {
        method: "POST",
        path: `/tournaments/${T_WEB}/checkin`,
        headers: { "x-discord-user-id": "cap-1" },
      });
      expect(okCheckin.status).toBe(200);
      expect(db.current!.tables.teams!.find((t) => t.id === TEAM_1)?.is_checked_in).toBe(true);
    });

    it("REG-12 / SEC-30: PUT refuse sans identité (401), un non-capitaine (404), ou un tournoi ACTIVE/COMPLETED/ARCHIVED (400 ROSTER_LOCKED)", async () => {
      const noAuth = await callRoute(playerRouter, {
        method: "PUT",
        path: `/tournaments/${T_WEB}/register`,
        body: { captain_ingame_name: "X", members: [] },
      });
      expect(noAuth.status).toBe(401);

      const outsider = await callRoute(playerRouter, {
        method: "PUT",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "stranger" },
        body: { captain_ingame_name: "X", members: [] },
      });
      expect(outsider.status).toBe(404);
      expect(outsider.body).toMatchObject({ code: "TEAM_NOT_FOUND" });

      for (const lockedStatus of ["ACTIVE", "COMPLETED", "ARCHIVED"]) {
        db.current!.tables.tournaments![0]!.status = lockedStatus;
        const locked = await callRoute(playerRouter, {
          method: "PUT",
          path: `/tournaments/${T_WEB}/register`,
          headers: { "x-discord-user-id": "cap-1" },
          body: { captain_ingame_name: "X", members: [] },
        });
        expect(locked.status).toBe(400);
        expect(locked.body).toMatchObject({ code: "ROSTER_LOCKED" });
      }
    });

    it("REG-12 / CHK-06: une équipe déjà check-in qui passe sous team_size renvoie 409 CHECKIN_INVALIDATION_REQUIRED par défaut, puis invalide le check-in et retire la présence Discord sur confirmation", async () => {
      const tourney = db.current!.tables.tournaments![0]!;
      tourney.participation_mode = "TEAM";
      tourney.team_size = 3;
      tourney.checkin_mode = "ENABLED";
      db.current!.tables.teams![1]!.captain_discord_id = "123456789012345678"; // cap-2 snowflake valide
      db.current!.tables.teams![1]!.is_checked_in = true;
      db.current!.tables.team_members = [
        { id: "m-1", team_id: TEAM_2, user_id: "123456789012345678", ingame_name: "Cap2", friend_code: "", is_captain: true },
        { id: "m-2", team_id: TEAM_2, user_id: null, ingame_name: "Mate1", friend_code: "", is_captain: false },
        { id: "m-3", team_id: TEAM_2, user_id: null, ingame_name: "Mate2", friend_code: "", is_captain: false },
      ];
      db.current!.tables.organization_integrations = [
        { id: "int-d", organization_id: ORG_ID, provider: "DISCORD", external_id: "111111111111111111", enabled: true, status: "CONNECTED", config: {} },
      ];
      const fakeClient = { guilds: { fetch: vi.fn() } };

      // Sans confirmation explicite : 409, aucune écriture, check-in préservé
      const refused = await callRoute(playerRouter, {
        method: "PUT",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "123456789012345678" },
        body: {
          captain_ingame_name: "Cap2",
          members: [{ ingame_name: "Mate1" }],
        },
        locals: { discordClient: fakeClient },
      });
      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({ code: "CHECKIN_INVALIDATION_REQUIRED", current: 2, required: 3 });
      expect(db.current!.tables.teams![1]!.is_checked_in).toBe(true);
      expect(db.current!.tables.team_members!.filter((m) => m.team_id === TEAM_2)).toHaveLength(3);
      expect(removePresence).not.toHaveBeenCalled();

      // Avec confirm_checkin_invalidation: true : met à jour le roster, repasse is_checked_in = false et retire la présence Discord
      const confirmed = await callRoute(playerRouter, {
        method: "PUT",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "123456789012345678" },
        body: {
          captain_ingame_name: "Cap2",
          members: [{ ingame_name: "Mate1" }],
          confirm_checkin_invalidation: true,
        },
        locals: { discordClient: fakeClient },
      });
      expect(confirmed.status).toBe(200);
      expect(confirmed.body).toMatchObject({ is_checked_in: false, checkin_invalidated: true });
      expect(db.current!.tables.teams![1]!.is_checked_in).toBe(false);
      expect(db.current!.tables.team_members!.filter((m) => m.team_id === TEAM_2)).toHaveLength(2);
      expect(removePresence).toHaveBeenCalledTimes(1);
    });

    it("REG-12: avec checkin_mode = DISABLED, éditer le roster sous team_size ne demande pas d'invalidation de check-in", async () => {
      const tourney = db.current!.tables.tournaments![0]!;
      tourney.participation_mode = "TEAM";
      tourney.team_size = 4;
      tourney.checkin_mode = "DISABLED";
      db.current!.tables.teams![1]!.is_checked_in = true;

      const res = await callRoute(playerRouter, {
        method: "PUT",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "cap-2" },
        body: {
          captain_ingame_name: "SoloCap",
          members: [],
        },
      });
      expect(res.status).toBe(200);
      expect(db.current!.tables.teams![1]!.is_checked_in).toBe(true);
    });

    it("REG-12 / AUD-DAT-01: si la RPC replace_team_members échoue, le roster ET is_checked_in restent intacts et 500 est renvoyé", async () => {
      const tourney = db.current!.tables.tournaments![0]!;
      tourney.participation_mode = "TEAM";
      tourney.team_size = 3;
      db.current!.tables.teams![0]!.is_checked_in = true;
      db.current!.tables.team_members = [
        { id: "m-orig", team_id: TEAM_1, user_id: "cap-1", ingame_name: "Original", friend_code: "", is_captain: true },
      ];
      db.current!.tableErrors.team_members = { code: "08006", message: "db error" };

      const res = await callRoute(playerRouter, {
        method: "PUT",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "cap-1" },
        body: {
          captain_ingame_name: "NewName",
          members: [{ ingame_name: "Sub" }],
          confirm_checkin_invalidation: true,
        },
      });
      expect(res.status).toBe(500);
      expect(db.current!.tables.team_members).toHaveLength(1);
      expect(db.current!.tables.team_members![0]!.ingame_name).toBe("Original");
      expect(db.current!.tables.teams![0]!.is_checked_in).toBe(true);
    });

    it("REG-12 / AUD-FUN-01: en mode FFA, PUT met à jour teams.name, refuse > 32 car., les coéquipiers et les doublons", async () => {
      const tourney = db.current!.tables.tournaments![0]!;
      tourney.participation_mode = "FFA";
      tourney.player_id_type = "NONE";
      db.current!.tables.teams![0]!.name = "MKLeo";
      db.current!.tables.teams![1]!.name = "Sparg0";

      // Coéquipier refusé en FFA sur PUT
      const withTeammate = await callRoute(playerRouter, {
        method: "PUT",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "cap-1" },
        body: { captain_ingame_name: "MKLeo", members: [{ ingame_name: "Duo" }] },
      });
      expect(withTeammate.status).toBe(400);
      expect(withTeammate.body).toMatchObject({ code: "FFA_NO_TEAMMATES" });

      // Pseudo > 32 car. refusé en FFA sur PUT (teams.name VARCHAR(32))
      const tooLong = await callRoute(playerRouter, {
        method: "PUT",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "cap-1" },
        body: { captain_ingame_name: "A".repeat(33), members: [] },
      });
      expect(tooLong.status).toBe(400);

      // Collision insensible à la casse avec un autre participant -> 409 ALREADY_REGISTERED
      const collision = await callRoute(playerRouter, {
        method: "PUT",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "cap-1" },
        body: { captain_ingame_name: "sparg0", members: [] },
      });
      expect(collision.status).toBe(409);
      expect(collision.body).toMatchObject({ code: "ALREADY_REGISTERED" });
      expect(db.current!.tables.teams![0]!.name).toBe("MKLeo");

      // Changement de casse de son propre pseudo autorisé (ne collisionne pas avec soi-même)
      const selfCase = await callRoute(playerRouter, {
        method: "PUT",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "cap-1" },
        body: { captain_ingame_name: "mkleo", members: [] },
      });
      expect(selfCase.status).toBe(200);
      expect(db.current!.tables.teams![0]!.name).toBe("mkleo");

      // Renommage valide -> teams.name et team_members.ingame_name mis à jour atomiquement
      const renamed = await callRoute(playerRouter, {
        method: "PUT",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "cap-1" },
        body: { captain_ingame_name: "Sonix", members: [] },
      });
      expect(renamed.status).toBe(200);
      expect(renamed.body).toMatchObject({ name: "Sonix" });
      expect(db.current!.tables.teams![0]!.name).toBe("Sonix");
      expect(db.current!.tables.team_members!.find((m) => m.team_id === TEAM_1)?.ingame_name).toBe("Sonix");
    });

    it("SEC-30 / AUD-SEC-01: un non-capitaine reçoit toujours 404 TEAM_NOT_FOUND sans fuite du statut ni de la config du tournoi privé", async () => {
      const tourney = db.current!.tables.tournaments![0]!;
      tourney.is_public = false;
      tourney.status = "ACTIVE";
      tourney.participation_mode = "FFA";
      tourney.player_id_type = "SWITCH_FC";
      tourney.player_id_required = true;

      const probe = await callRoute(playerRouter, {
        method: "PUT",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "uninvited-outsider" },
        body: {
          captain_ingame_name: "Probe",
          captain_friend_code: "",
          members: [{ ingame_name: "Teammate" }],
        },
      });
      expect(probe.status).toBe(404);
      expect(probe.body).toMatchObject({ code: "TEAM_NOT_FOUND" });
    });

    it("REG-12 / AUD-DAT-02: PUT préserve le user_id Discord des coéquipiers existants et ignore les IDs étrangers", async () => {
      const mate1Id = "11111111-1111-4111-8111-111111111111";
      const foreignMateId = "22222222-2222-4222-8222-222222222222";
      db.current!.tables.team_members = [
        { id: "33333333-3333-4333-8333-333333333333", team_id: TEAM_1, user_id: "cap-1", ingame_name: "Cap1", friend_code: "", is_captain: true },
        { id: mate1Id, team_id: TEAM_1, user_id: "987654321098765432", ingame_name: "MateLinked", friend_code: "", is_captain: false },
        { id: foreignMateId, team_id: TEAM_2, user_id: "555555555555555555", ingame_name: "OtherTeamMate", friend_code: "", is_captain: false },
      ];

      const res = await callRoute(playerRouter, {
        method: "PUT",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "cap-1" },
        body: {
          captain_ingame_name: "Cap1",
          members: [
            { id: mate1Id, ingame_name: "MateLinkedRenamed", friend_code: "" },
            { id: foreignMateId, ingame_name: "AttemptedForeignReuse", friend_code: "" },
            { ingame_name: "BrandNewSub", friend_code: "" },
          ],
        },
      });

      expect(res.status).toBe(200);
      const team1Members = db.current!.tables.team_members!.filter((m) => m.team_id === TEAM_1);
      expect(team1Members).toHaveLength(4);
      expect(team1Members.find((m) => m.ingame_name === "MateLinkedRenamed")?.user_id).toBe("987654321098765432");
      expect(team1Members.find((m) => m.ingame_name === "AttemptedForeignReuse")?.user_id).toBeNull();
      expect(team1Members.find((m) => m.ingame_name === "AttemptedForeignReuse")?.id).not.toBe(foreignMateId);
      expect(team1Members.find((m) => m.ingame_name === "BrandNewSub")?.user_id).toBeNull();
    });

    it("REG-12 / AUD-ARC-02: un échec ou une exception de removePresence reste fail-safe et remonte integrationWarnings", async () => {
      const tourney = db.current!.tables.tournaments![0]!;
      tourney.participation_mode = "TEAM";
      tourney.team_size = 3;
      tourney.checkin_mode = "ENABLED";
      db.current!.tables.teams![1]!.captain_discord_id = "123456789012345678";
      db.current!.tables.teams![1]!.is_checked_in = true;
      db.current!.tables.organization_integrations = [
        { id: "int-d", organization_id: ORG_ID, provider: "DISCORD", external_id: "111111111111111111", enabled: true, status: "CONNECTED", config: {} },
      ];
      const fakeClient = { guilds: { fetch: vi.fn() } };

      removePresence.mockRejectedValueOnce(new Error("Discord 50013 Missing Permissions"));
      const resThrow = await callRoute(playerRouter, {
        method: "PUT",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "123456789012345678" },
        body: { captain_ingame_name: "Cap2", members: [], confirm_checkin_invalidation: true },
        locals: { discordClient: fakeClient },
      });
      expect(resThrow.status).toBe(200);
      expect(resThrow.body).toMatchObject({
        is_checked_in: false,
        checkin_invalidated: true,
        integrationWarnings: [{ provider: "DISCORD", code: "INTEGRATION_FAILED" }],
      });

      // Rapport partiel en échec (hasPresenceFailure = true)
      db.current!.tables.teams![1]!.is_checked_in = true;
      removePresence.mockResolvedValueOnce({ status: "done", nickname: "applied", role: "failed" });
      const resFailedReport = await callRoute(playerRouter, {
        method: "PUT",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "123456789012345678" },
        body: { captain_ingame_name: "Cap2", members: [], confirm_checkin_invalidation: true },
        locals: { discordClient: fakeClient },
      });
      expect(resFailedReport.status).toBe(200);
      expect(resFailedReport.body).toMatchObject({
        integrationWarnings: [{ provider: "DISCORD", code: "INTEGRATION_FAILED" }],
      });
    });

    it("REG-12 / AUD-TST-01: POST refuse TEAM sans nom d'équipe et FFA avec pseudo > 32 caractères", async () => {
      const tourney = db.current!.tables.tournaments![0]!;
      tourney.is_registration_open = true;
      tourney.participation_mode = "TEAM";

      const teamNoName = await callRoute(playerRouter, {
        method: "POST",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "cap-noname" },
        body: { captain_ingame_name: "OnlyNick" },
      });
      expect(teamNoName.status).toBe(400);

      tourney.participation_mode = "FFA";
      const ffaTooLong = await callRoute(playerRouter, {
        method: "POST",
        path: `/tournaments/${T_WEB}/register`,
        headers: { "x-discord-user-id": "ffa-long" },
        body: { captain_ingame_name: "X".repeat(33) },
      });
      expect(ffaTooLong.status).toBe(400);
    });
  });
});

