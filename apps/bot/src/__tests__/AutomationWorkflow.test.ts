import { beforeEach, describe, expect, it, vi } from "vitest";
import schedule from "node-schedule";
import { FakeSupabase } from "./helpers/fakeSupabase";

const db = vi.hoisted(() => ({ current: null as FakeSupabase | null }));
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
const tenantMock = vi.hoisted(() => ({
  verifyTournamentOrganization: vi.fn(async (_tournamentId: string, tenantId: string) => tenantId === "org-a"),
  discordEnabled: false,
  discordGuildId: null as string | null,
}));
const swissMock = vi.hoisted(() => ({
  generateNextRound: vi.fn(async () => true),
}));
type StandingsOutcomeMock = "STANDINGS_UPDATED" | "STANDINGS_RECALC_FAILED";
const leaderboardMock = vi.hoisted(() => ({
  calculateGroupStandings: vi.fn(async (_groupId: string): Promise<StandingsOutcomeMock> => "STANDINGS_UPDATED"),
  calculateSwissStandings: vi.fn(async (_phaseId: string): Promise<StandingsOutcomeMock> => "STANDINGS_UPDATED"),
}));
const accessMock = vi.hoisted(() => ({
  staffIds: new Set<string>(),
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
vi.mock("../utils/logger", () => ({ logger: log }));
vi.mock("../utils/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../utils/tenant")>()),
  verifyTournamentOrganization: (tournamentId: string, tenantId: string) =>
    tenantMock.verifyTournamentOrganization(tournamentId, tenantId),
  resolveActiveDiscordGuild: async () => (tenantMock.discordEnabled ? tenantMock.discordGuildId : null),
  resolveOrganization: async (tenantId: string) =>
    tenantId === "org-a" || tenantId === "111111111111111111"
      ? {
          id: "org-a",
          slug: "org-a",
          name: "Org A",
          language: "fr",
          discordEnabled: tenantMock.discordEnabled,
          discordGuildId: tenantMock.discordEnabled ? tenantMock.discordGuildId : null,
          discordConfig: { to_role_id: "999888777666555444" },
        }
      : null,
}));
vi.mock("../services/SwissGeneratorService", () => ({
  SwissGeneratorService: { generateNextRound: swissMock.generateNextRound },
}));
vi.mock("../services/LeaderboardService", () => ({
  LeaderboardService: leaderboardMock,
}));
vi.mock("../services/MemberAccessService", () => ({
  resolveMemberAccess: async (_client: unknown, _tenant: string, userId: string) =>
    accessMock.staffIds.has(userId)
      ? {
          allowed: true,
          access: { level: "ORGANIZATION", role: "ORG_TO" },
        }
      : { allowed: false, reason: "NO_RIGHTS" },
}));
vi.mock("../services/AccessRefreshService", () => ({ refreshGuildAccess: vi.fn() }));
vi.mock("../services/IntegrationBus", () => ({
  IntegrationBus: { emit: vi.fn(async () => []) },
}));

import { AUTOMATION_PRESET_AUTO, AUTOMATION_PRESET_MANUAL } from "@hub/shared";
import type { AdminCheck } from "../middleware/auth";
import { SchedulerService } from "../services/SchedulerService";
import { LifecycleService } from "../services/LifecycleService";
import { ScoreService } from "../services/ScoreService";
import { PhaseAdvancementService } from "../services/PhaseAdvancementService";
import { tournamentRouter } from "../routes/TournamentRouter";
import { playerRouter } from "../routes/PlayerRouter";
import { callRoute } from "./helpers/route";

const ORG_A = "org-a";
const ORG_B = "org-b";
const GUILD_A = "111111111111111111";
const T_A = "11111111-1111-4111-8111-111111111111";
const PHASE_A = "22222222-2222-4222-8222-222222222222";
const MATCH_A = "33333333-3333-4333-8333-333333333333";
const MATCH_NEXT = "44444444-4444-4444-8444-444444444444";
const TEAM_1 = "55555555-5555-4555-8555-555555555551";
const TEAM_2 = "55555555-5555-4555-8555-555555555552";
const TEAM_3 = "55555555-5555-4555-8555-555555555553";
const CAP_1 = "123456789012345671";
const CAP_2 = "123456789012345672";
const STAFF_ID = "123456789012345699";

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

describe("Moteur d'automatisation granulaire — services et routes (#21)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    SchedulerService.cancelAllJobs();
    tenantMock.discordEnabled = false;
    tenantMock.discordGuildId = null;
    tenantMock.verifyTournamentOrganization.mockImplementation(async (_id, tenantId) => tenantId === ORG_A);
    accessMock.staffIds.clear();
  });

  // ─── AUTO-03 : SchedulerService & LifecycleService ───────────────────────────

  it("AUTO-03: SchedulerService en REQUIRED_MANUAL ne planifie aucun job et ne marque pas les équipes check-in", async () => {
    const scheduleSpy = vi.spyOn(schedule, "scheduleJob");
    db.current = new FakeSupabase({
      teams: [
        { id: TEAM_1, tournament_id: T_A, name: "Alpha", captain_discord_id: CAP_1, is_checked_in: false },
      ],
    });

    await SchedulerService.scheduleTournament({
      id: T_A,
      checkin_mode: "ENABLED",
      automation_settings: AUTOMATION_PRESET_MANUAL,
      checkin_start_at: "2030-01-01T10:00:00Z",
      checkin_end_at: "2030-01-01T11:00:00Z",
    });

    expect(scheduleSpy).not.toHaveBeenCalled();
    expect(db.current.tables.teams![0]!.is_checked_in).toBe(false);
  });

  it("AUTO-03 / LCH-04: SchedulerService.handleCloseCheckin délègue la purge atomique à la RPC purge_absent_teams (kill-switch exclu)", async () => {
    db.current = new FakeSupabase({
      tournaments: [
        {
          id: T_A,
          organization_id: ORG_A,
          status: "REGISTRATION",
          checkin_mode: "ENABLED",
          automation_settings: AUTOMATION_PRESET_AUTO,
        },
      ],
      teams: [{ id: TEAM_2, tournament_id: T_A, name: "Absent", is_checked_in: false }],
    });
    // Sémantique SQL (épargne check-in, placées LCH-04, autre tournoi, statut ≠ REGISTRATION) prouvée par rls_access.sql.
    db.current.rpcHandler = () => ({ data: [{ purged_count: 2, skipped_placed_count: 1 }], error: null });

    // Kill switch manuel (purgeAbsent: false) n'appelle jamais la RPC
    await SchedulerService.handleCloseCheckin(T_A, { purgeAbsent: false });
    expect(db.current.rpcCalls).toHaveLength(0);

    // Clôture automatique planifiée : un seul appel RPC, aucune suppression directe sur teams
    await SchedulerService.handleCloseCheckin(T_A, { purgeAbsent: true });
    expect(db.current.rpcCalls).toEqual([{ fnName: "purge_absent_teams", args: { p_tournament_id: T_A } }]);
    expect(db.current.writesTo("teams", "delete")).toHaveLength(0);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("Skipped purging 1 absent team(s)"));
    expect(log.info).toHaveBeenCalledWith(expect.stringContaining("Purged 2 absent team(s)"));
  });

  it("AUTO-03: un bilan purge_absent_teams hors contrat est journalisé en erreur, jamais lu comme « 0 purgée »", async () => {
    db.current = new FakeSupabase({
      tournaments: [
        {
          id: T_A,
          organization_id: ORG_A,
          status: "REGISTRATION",
          checkin_mode: "ENABLED",
          automation_settings: AUTOMATION_PRESET_AUTO,
        },
      ],
    });
    db.current.rpcHandler = () => ({ data: [{ purged_count: null }], error: null });

    await expect(SchedulerService.handleCloseCheckin(T_A, { purgeAbsent: true })).resolves.toBeUndefined();
    expect(log.error).toHaveBeenCalledWith(
      "[Scheduler] Failed closing checkin:",
      expect.objectContaining({ message: expect.stringContaining("purge_absent_teams") }),
    );
    expect(log.info).not.toHaveBeenCalledWith(expect.stringContaining("Purged"));
  });

  it("AUTO-03 / LCH-05: LifecycleService.launchTournament lance sans check-in si automation_settings.checkin_mode = DISABLED, mais bloque en REQUIRED_MANUAL", async () => {
    db.current = new FakeSupabase({
      tournaments: [
        {
          id: T_A,
          organization_id: ORG_A,
          status: "REGISTRATION",
          checkin_mode: "ENABLED",
          automation_settings: { ...AUTOMATION_PRESET_AUTO, checkin_mode: "DISABLED" },
        },
      ],
      phases: [{ id: PHASE_A, tournament_id: T_A }],
      teams: [
        { id: TEAM_1, tournament_id: T_A, is_checked_in: false },
        { id: TEAM_2, tournament_id: T_A, is_checked_in: false },
      ],
    });

    await LifecycleService.launchTournament(T_A);
    expect(db.current.tables.tournaments![0]!.status).toBe("ACTIVE");

    // En REQUIRED_MANUAL, le lancement sans décision uncheckedTeams renvoie 409 UNCHECKED_TEAMS
    db.current.tables.tournaments![0]!.status = "REGISTRATION";
    db.current.tables.tournaments![0]!.automation_settings = AUTOMATION_PRESET_MANUAL;
    await expect(LifecycleService.launchTournament(T_A)).rejects.toMatchObject({
      status: 409,
      details: { code: "UNCHECKED_TEAMS" },
    });
  });

  // ─── AUTO-04 : score_validation = TO_APPROVAL_ONLY ───────────────────────────

  it("AUTO-04: Web report-score et contest-score en TO_APPROVAL_ONLY bloquent les actions capitaine (reste WAITING_VALIDATION) mais autorisent le staff", async () => {
    accessMock.staffIds.add(STAFF_ID);
    db.current = new FakeSupabase({
      tournaments: [
        {
          id: T_A,
          organization_id: ORG_A,
          status: "ACTIVE",
          automation_settings: AUTOMATION_PRESET_MANUAL,
        },
      ],
      phases: [{ id: PHASE_A, tournament_id: T_A, format: "SINGLE_ELIM" }],
      teams: [
        { id: TEAM_1, tournament_id: T_A, name: "Alpha", captain_discord_id: CAP_1 },
        { id: TEAM_2, tournament_id: T_A, name: "Bravo", captain_discord_id: CAP_2 },
      ],
      matches: [
        {
          id: MATCH_A,
          phase_id: PHASE_A,
          round_number: 1,
          match_number: 1,
          team1_id: TEAM_1,
          team2_id: TEAM_2,
          team1_score: 0,
          team2_score: 0,
          status: "PENDING",
          reported_by_team_id: null,
          next_match_winner_id: MATCH_NEXT,
        },
        {
          id: MATCH_NEXT,
          phase_id: PHASE_A,
          round_number: 2,
          match_number: 2,
          team1_id: null,
          team2_id: null,
          team1_score: 0,
          team2_score: 0,
          status: "PENDING",
        },
      ],
    });
    const rpcSpy = vi.fn(async () => ({ data: [], error: null }));
    db.current.rpcHandler = rpcSpy;

    // 1. Capitaine 1 soumet le score -> passe en WAITING_VALIDATION
    const r1 = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_A}/report-score`,
      headers: { "x-discord-user-id": CAP_1 },
      body: { team1_score: 2, team2_score: 1 },
    });
    expect(r1.status).toBe(200);
    expect(db.current.tables.matches![0]!.status).toBe("WAITING_VALIDATION");

    // 2. Capitaine 2 tente de valider le même score -> refus 403 TO_APPROVAL_ONLY, reste WAITING_VALIDATION
    const r2 = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_A}/report-score`,
      headers: { "x-discord-user-id": CAP_2 },
      body: { team1_score: 2, team2_score: 1 },
    });
    expect(r2.status).toBe(403);
    expect(r2.body).toMatchObject({ code: "TO_APPROVAL_ONLY" });
    expect(db.current.tables.matches![0]!.status).toBe("WAITING_VALIDATION");
    expect(rpcSpy).not.toHaveBeenCalled();

    // 2b. Capitaine 2 tente de contester via API directe -> refus 403 TO_APPROVAL_ONLY (parité Discord)
    const rContest = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_A}/contest-score`,
      headers: { "x-discord-user-id": CAP_2 },
    });
    expect(rContest.status).toBe(403);
    expect(rContest.body).toMatchObject({ code: "TO_APPROVAL_ONLY" });
    expect(db.current.tables.matches![0]!.status).toBe("WAITING_VALIDATION");

    // 3. Staff arbitre valide -> COMPLETED, mais bracket_progression=MANUAL donc pas d'auto-avancement
    const r3 = await callRoute(playerRouter, {
      method: "POST",
      path: `/matches/${MATCH_A}/report-score`,
      headers: { "x-discord-user-id": STAFF_ID },
      body: { team1_score: 2, team2_score: 1 },
    });
    expect(r3.status).toBe(200);
    expect(db.current.tables.matches![0]!.status).toBe("COMPLETED");
    expect(rpcSpy).not.toHaveBeenCalled();
  });

  it("AUTO-04: Discord ScoreService en TO_APPROVAL_ONLY n'envoie pas de boutons capitaine et bloque handleButton", async () => {
    tenantMock.discordEnabled = true;
    tenantMock.discordGuildId = GUILD_A;
    db.current = new FakeSupabase({
      tournaments: [
        {
          id: T_A,
          organization_id: ORG_A,
          status: "ACTIVE",
          language: "fr",
          automation_settings: AUTOMATION_PRESET_MANUAL,
        },
      ],
      phases: [
        {
          id: PHASE_A,
          tournament_id: T_A,
          name: "Top 8",
          format: "SINGLE_ELIM",
          tournaments: {
            id: T_A,
            name: "LAN Cup",
            organization_id: ORG_A,
            status: "ACTIVE",
            language: "fr",
            automation_settings: AUTOMATION_PRESET_MANUAL,
          },
        },
      ],
      teams: [
        { id: TEAM_1, name: "Alpha", captain_discord_id: CAP_1, tournament_id: T_A },
        { id: TEAM_2, name: "Bravo", captain_discord_id: CAP_2, tournament_id: T_A },
      ],
      matches: [
        {
          id: MATCH_A,
          phase_id: PHASE_A,
          team1_id: TEAM_1,
          team2_id: TEAM_2,
          team1_score: 0,
          team2_score: 0,
          status: "PENDING",
          reported_by_team_id: null,
          teamA: { id: TEAM_1, name: "Alpha", captain_discord_id: CAP_1 },
          teamB: { id: TEAM_2, name: "Bravo", captain_discord_id: CAP_2 },
          phases: {
            id: PHASE_A,
            name: "Top 8",
            tournament_id: T_A,
            tournaments: {
              id: T_A,
              name: "LAN Cup",
              organization_id: ORG_A,
              status: "ACTIVE",
              language: "fr",
              automation_settings: AUTOMATION_PRESET_MANUAL,
            },
          },
        },
      ],
    });

    const channelSend = vi.fn(async () => ({}));
    const modalInteraction = {
      customId: `modal_score_${MATCH_A}_${TEAM_1}`,
      guildId: GUILD_A,
      locale: "fr",
      user: { id: CAP_1 },
      fields: {
        getTextInputValue: (key: string) => (key === "my_score" ? "2" : "0"),
      },
      channel: { send: channelSend },
      deferReply: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined),
      deleteReply: vi.fn(async () => undefined),
      reply: vi.fn(async () => undefined),
    };

    await ScoreService.handleModalSubmit(modalInteraction as never);
    expect(db.current.tables.matches![0]!.status).toBe("WAITING_VALIDATION");
    expect(channelSend).toHaveBeenCalledTimes(1);
    const sentPayload = (channelSend.mock.calls as unknown as Array<[{ components?: unknown[] }]>)[0]?.[0];
    expect(sentPayload?.components).toBeUndefined();

    // Défense en profondeur : un ancien bouton btn_score_val_* est bloqué en TO_APPROVAL_ONLY
    const btnInteraction = {
      customId: `btn_score_val_${MATCH_A}_${TEAM_2}`,
      guildId: GUILD_A,
      locale: "fr",
      user: { id: CAP_2 },
      message: { embeds: [], flags: { has: () => false } },
      deferUpdate: vi.fn(async () => undefined),
      followUp: vi.fn(async () => undefined),
      editReply: vi.fn(async () => undefined),
    };

    await ScoreService.handleButton(btnInteraction as never);
    expect(db.current.tables.matches![0]!.status).toBe("WAITING_VALIDATION");
    expect(btnInteraction.followUp).toHaveBeenCalledWith(
      expect.objectContaining({ ephemeral: true }),
    );
  });

  // ─── AUTO-05 : bracket_progression = MANUAL (Elim & Swiss) ───────────────────

  it("AUTO-05: PhaseAdvancementService.progressTeams bloque le routage bracket SINGLE_ELIM et la ronde suisse suivante en MANUAL sauf manualAdvance=true, mais annonce la fin de la dernière ronde suisse", async () => {
    // 1. SWISS ronde 1/3 : bloqué sans manualAdvance, généré avec manualAdvance
    db.current = new FakeSupabase({
      tournaments: [
        {
          id: T_A,
          organization_id: ORG_A,
          status: "ACTIVE",
          automation_settings: AUTOMATION_PRESET_MANUAL,
        },
      ],
      phases: [
        { id: PHASE_A, tournament_id: T_A, name: "Suisse", format: "SWISS", settings: { swiss_rounds_count: 3 } },
      ],
      matches: [
        { id: MATCH_A, phase_id: PHASE_A, round_number: 1, status: "COMPLETED" },
      ],
      phase_teams: [
        { phase_id: PHASE_A, team_id: TEAM_1, points: 3, wins: 1, draws: 0, played: 1, team: { name: "Alpha" } },
      ],
    });

    await PhaseAdvancementService.progressTeams(
      { id: MATCH_A, phase_id: PHASE_A, round_number: 1, status: "COMPLETED" },
      undefined,
      TEAM_1,
      TEAM_2,
    );
    expect(leaderboardMock.calculateSwissStandings).toHaveBeenCalledWith(PHASE_A);
    expect(swissMock.generateNextRound).not.toHaveBeenCalled();

    // Avec manualAdvance: true (arbitre), la ronde suivante est générée
    await PhaseAdvancementService.progressTeams(
      { id: MATCH_A, phase_id: PHASE_A, round_number: 1, status: "COMPLETED" },
      undefined,
      TEAM_1,
      TEAM_2,
      undefined,
      { manualAdvance: true },
    );
    expect(swissMock.generateNextRound).toHaveBeenCalledWith(PHASE_A, 2);

    // Dernière ronde suisse (3/3) en mode MANUAL : annonce finale Discord émise même sans manualAdvance
    const swissChannelSend = vi.fn(async () => ({}));
    db.current.tables.matches = [
      { id: MATCH_A, phase_id: PHASE_A, round_number: 3, status: "COMPLETED" },
    ];
    await PhaseAdvancementService.progressTeams(
      { id: MATCH_A, phase_id: PHASE_A, round_number: 3, status: "COMPLETED" },
      { guildId: GUILD_A, send: swissChannelSend } as never,
      TEAM_1,
      TEAM_2,
    );
    expect(swissChannelSend).toHaveBeenCalledTimes(1);

    // 2. SINGLE_ELIM en mode MANUAL : aucun routage automatique vers MATCH_NEXT sans manualAdvance
    db.current = new FakeSupabase({
      tournaments: [
        {
          id: T_A,
          organization_id: ORG_A,
          status: "ACTIVE",
          automation_settings: AUTOMATION_PRESET_MANUAL,
        },
      ],
      phases: [{ id: PHASE_A, tournament_id: T_A, format: "SINGLE_ELIM" }],
      matches: [
        {
          id: MATCH_A,
          phase_id: PHASE_A,
          round_number: 1,
          status: "COMPLETED",
          next_match_winner_id: MATCH_NEXT,
        },
        { id: MATCH_NEXT, phase_id: PHASE_A, round_number: 2, status: "PENDING", team1_id: null, team2_id: null },
      ],
    });
    const rpcSpy = vi.fn(async () => ({ data: [{ assigned_slot: "team1", match_id: MATCH_NEXT }], error: null }));
    db.current.rpcHandler = rpcSpy;

    await PhaseAdvancementService.progressTeams(
      { id: MATCH_A, phase_id: PHASE_A, round_number: 1, status: "COMPLETED", next_match_winner_id: MATCH_NEXT },
      undefined,
      TEAM_1,
      TEAM_2,
    );
    expect(rpcSpy).not.toHaveBeenCalled();

    await PhaseAdvancementService.progressTeams(
      { id: MATCH_A, phase_id: PHASE_A, round_number: 1, status: "COMPLETED", next_match_winner_id: MATCH_NEXT },
      undefined,
      TEAM_1,
      TEAM_2,
      undefined,
      { manualAdvance: true },
    );
    expect(rpcSpy).toHaveBeenCalledWith("assign_team_to_match", {
      p_target_match_id: MATCH_NEXT,
      p_team_id: TEAM_1,
    });
  });

  // ─── AUTO-01, AUTO-02, AUTO-03 & AUTO-06 : TournamentRouter & PlayerRouter ───

  it("LB-10 (#191) / SWS-06: classement suisse non recalculé ➜ aucune ronde générée, BRACKET_PROGRESSION_FAILED ; relance réussie ➜ ronde générée une fois", async () => {
    db.current = new FakeSupabase({
      tournaments: [{ id: T_A, organization_id: ORG_A, status: "ACTIVE", automation_settings: AUTOMATION_PRESET_AUTO }],
      phases: [{ id: PHASE_A, tournament_id: T_A, name: "Suisse", format: "SWISS", settings: { swiss_rounds_count: 3 } }],
      matches: [{ id: MATCH_A, phase_id: PHASE_A, round_number: 1, status: "COMPLETED" }],
      phase_teams: [{ phase_id: PHASE_A, team_id: TEAM_1, points: 3, wins: 1, draws: 0, played: 1, team: { name: "Alpha" } }],
    });
    const match = { id: MATCH_A, phase_id: PHASE_A, round_number: 1, status: "COMPLETED" };

    leaderboardMock.calculateSwissStandings.mockResolvedValueOnce("STANDINGS_RECALC_FAILED");
    const failed = await PhaseAdvancementService.progressAfterScore(match, undefined, TEAM_1, TEAM_2);
    expect(failed).toBe("BRACKET_PROGRESSION_FAILED");
    expect(swissMock.generateNextRound).not.toHaveBeenCalled();

    // Avancement manuel (TO) : l'échec du classement lève, jamais de ronde appariée sur un classement périmé.
    leaderboardMock.calculateSwissStandings.mockResolvedValueOnce("STANDINGS_RECALC_FAILED");
    await expect(
      PhaseAdvancementService.progressTeams(match, undefined, TEAM_1, TEAM_2, undefined, { manualAdvance: true }),
    ).rejects.toThrow(/standings/i);
    expect(swissMock.generateNextRound).not.toHaveBeenCalled();

    const retried = await PhaseAdvancementService.progressAfterScore(match, undefined, TEAM_1, TEAM_2);
    expect(retried).toBe("PROGRESSED");
    expect(swissMock.generateNextRound).toHaveBeenCalledTimes(1);
    expect(swissMock.generateNextRound).toHaveBeenCalledWith(PHASE_A, 2);
  });

  it("AUTO-01 / AUTO-03 / SEC-01: PUT /:id/settings persiste automation_settings, vide les dates de check-in en REQUIRED_MANUAL, rejette 400 invalide et 403 cross-guild", async () => {
    db.current = new FakeSupabase({
      tournaments: [
        {
          id: T_A,
          organization_id: ORG_A,
          name: "Cup",
          status: "DRAFT",
          checkin_mode: "ENABLED",
          checkin_start_at: "2030-01-01T10:00:00Z",
          checkin_end_at: "2030-01-01T11:00:00Z",
          automation_settings: AUTOMATION_PRESET_AUTO,
          discord_config: {},
          language: "fr",
        },
      ],
      teams: [],
    });

    const crossGuild = await callRoute(tournamentRouter, {
      method: "PUT",
      path: `/${T_A}/settings`,
      adminCheck: ownerB,
      body: { automation_settings: AUTOMATION_PRESET_MANUAL },
    });
    expect(crossGuild.status).toBe(403);

    const badPayload = await callRoute(tournamentRouter, {
      method: "PUT",
      path: `/${T_A}/settings`,
      adminCheck: ownerA,
      body: { automation_settings: { bracket_progression: "INVALID" } },
    });
    expect(badPayload.status).toBe(400);

    // Patch partiel passant en REQUIRED_MANUAL : les anciennes dates de check-in sont vidées (AUD-DAT-01)
    const ok = await callRoute(tournamentRouter, {
      method: "PUT",
      path: `/${T_A}/settings`,
      adminCheck: ownerA,
      body: { automation_settings: AUTOMATION_PRESET_MANUAL },
    });
    expect(ok.status).toBe(200);
    expect(db.current.tables.tournaments![0]!.automation_settings).toEqual(AUTOMATION_PRESET_MANUAL);
    expect(db.current.tables.tournaments![0]!.checkin_mode).toBe("ENABLED");
    expect(db.current.tables.tournaments![0]!.checkin_start_at).toBeNull();
    expect(db.current.tables.tournaments![0]!.checkin_end_at).toBeNull();
  });

  it("AUTO-02 / AUTO-03: registration_mode (AUTO vs MANUAL), Web register, kill-switch /checkin/stop et auto-checkin en REQUIRED_MANUAL", async () => {
    db.current = new FakeSupabase({
      tournaments: [
        {
          id: T_A,
          organization_id: ORG_A,
          name: "LAN Cup",
          status: "REGISTRATION",
          is_registration_open: false,
          is_public: true,
          participation_mode: "TEAM",
          checkin_mode: "ENABLED",
          checkin_start_at: "2020-01-01T10:00:00Z",
          checkin_end_at: "2030-01-01T10:00:00Z",
          automation_settings: AUTOMATION_PRESET_MANUAL,
        },
      ],
      teams: [
        { id: TEAM_1, tournament_id: T_A, name: "Alpha", captain_discord_id: CAP_1, is_checked_in: false },
      ],
      team_members: [],
    });

    // Ouverture manuelle acceptée malgré checkin_start_at dépassée
    const openRes = await callRoute(tournamentRouter, {
      method: "POST",
      path: `/${T_A}/registrations`,
      adminCheck: ownerA,
      body: { action: "open" },
    });
    expect(openRes.status).toBe(200);
    expect(db.current.tables.tournaments![0]!.is_registration_open).toBe(true);

    // En mode AUTO avec checkin_start_at dépassée, l'inscription Web est refusée (parité Discord/Web, AUD-BUG-02)
    db.current.tables.tournaments![0]!.automation_settings = AUTOMATION_PRESET_AUTO;
    const autoPastReg = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_A}/register`,
      headers: { "x-discord-user-id": CAP_2 },
      body: { name: "Bravo", captain_ingame_name: "Cap2", members: [] },
    });
    expect(autoPastReg.status).toBe(400);
    expect(autoPastReg.body).toMatchObject({ code: "REGISTRATION_CLOSED" });

    // Repasse en MANUAL : l'inscription Web réussit malgré checkin_start_at dépassée
    db.current.tables.tournaments![0]!.automation_settings = AUTOMATION_PRESET_MANUAL;
    const manualPastReg = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_A}/register`,
      headers: { "x-discord-user-id": CAP_2 },
      body: { name: "Bravo", captain_ingame_name: "Cap2", members: [] },
    });
    expect(manualPastReg.status).toBe(201);

    // Fermeture manuelle acceptée
    const closeRes = await callRoute(tournamentRouter, {
      method: "POST",
      path: `/${T_A}/registrations`,
      adminCheck: ownerA,
      body: { action: "close" },
    });
    expect(closeRes.status).toBe(200);
    expect(db.current.tables.tournaments![0]!.is_registration_open).toBe(false);

    // Kill-switch /checkin/stop refusé en REQUIRED_MANUAL (AUD-DAT-01)
    const stopManual = await callRoute(tournamentRouter, {
      method: "POST",
      path: `/${T_A}/checkin/stop`,
      adminCheck: ownerA,
    });
    expect(stopManual.status).toBe(400);
    expect(stopManual.body).toMatchObject({ code: "CHECKIN_MANUAL_ONLY" });

    // Auto-checkin joueur refusé en REQUIRED_MANUAL
    const checkinRes = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_A}/checkin`,
      headers: { "x-discord-user-id": CAP_1 },
    });
    expect(checkinRes.status).toBe(400);
    expect(checkinRes.body).toMatchObject({ code: "CHECKIN_MANUAL_ONLY" });
    expect(db.current.tables.teams![0]!.is_checked_in).toBe(false);
  });
});
