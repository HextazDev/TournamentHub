import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSupabase } from "./helpers/fakeSupabase";

const db = vi.hoisted(() => ({ current: null as FakeSupabase | null }));
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
const tenantMock = vi.hoisted(() => ({
  verifyTournamentOrganization: vi.fn(async (_tournamentId: string, tenantId: string) => tenantId === "org-a"),
  discordEnabled: false,
  discordConfig: {} as Record<string, unknown>,
}));

vi.mock("../lib/supabase", () => ({
  supabase: {
    from: (table: string) => {
      if (!db.current) throw new Error("FakeSupabase non initialisé");
      return db.current.from(table);
    },
  },
}));
vi.mock("../utils/logger", () => ({ logger: log }));
vi.mock("../utils/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../utils/tenant")>()),
  verifyTournamentOrganization: (tournamentId: string, tenantId: string) =>
    tenantMock.verifyTournamentOrganization(tournamentId, tenantId),
  resolveOrganization: async (tenantId: string) =>
    tenantId === "org-a"
      ? {
          id: "org-a",
          slug: "org-a",
          name: "Org A",
          language: "fr",
          discordEnabled: tenantMock.discordEnabled,
          discordGuildId: tenantMock.discordEnabled ? "111111111111111111" : null,
          discordConfig: tenantMock.discordConfig,
        }
      : null,
}));
vi.mock("../services/SchedulerService", () => ({
  SchedulerService: { scheduleTournament: vi.fn(), cancelTournamentJobs: vi.fn(), handleCloseCheckin: vi.fn() },
}));
vi.mock("../services/AccessRefreshService", () => ({
  refreshGuildAccess: vi.fn(),
}));
vi.mock("../services/IntegrationBus", () => ({
  IntegrationBus: { emit: vi.fn(async () => []) },
}));

import {
  CreateTournamentSchema,
  UpdateTournamentSettingsSchema,
  checkRosterMinimum,
  getRequiredTeamSize,
} from "@hub/shared";
import type { AdminCheck } from "../middleware/auth";
import { tournamentRouter } from "../routes/TournamentRouter";
import { playerRouter } from "../routes/PlayerRouter";
import { verifyTeamRosterForCheckin } from "../services/RosterCheckinService";
import { callRoute } from "./helpers/route";

const ORG_A = "org-a";
const ORG_B = "org-b";
const T_A = "11111111-1111-4111-8111-111111111111";
const TEAM_1 = "22222222-2222-4222-8222-222222222222";
const CAPTAIN_ID = "123456789012345678";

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
const tournamentToA: AdminCheck = {
  discordId: "to-a",
  guildId: ORG_A,
  access: { level: "TOURNAMENT", tournamentIds: [T_A] },
};

function seed(
  tournamentExtra: Record<string, unknown> = {},
  memberCount = 0,
) {
  const members = Array.from({ length: memberCount }, (_, idx) => ({
    id: `m-${idx + 1}`,
    team_id: TEAM_1,
    ingame_name: `Player ${idx + 1}`,
    friend_code: `SW-1111-2222-333${idx}`,
    is_captain: idx === 0,
  }));

  db.current = new FakeSupabase({
    tournaments: [
      {
        id: T_A,
        organization_id: ORG_A,
        name: "Existing Cup",
        status: "REGISTRATION",
        language: "fr",
        is_public: true,
        is_registration_open: true,
        game_type: "GENERIC",
        participation_mode: "TEAM",
        team_size: null,
        platform: "CROSSPLAY",
        match_format_summary: null,
        checkin_mode: "ENABLED",
        checkin_start_at: new Date(Date.now() - 60_000).toISOString(),
        checkin_end_at: new Date(Date.now() + 3_600_000).toISOString(),
        discord_config: {},
        ...tournamentExtra,
      },
    ],
    teams: [
      {
        id: TEAM_1,
        tournament_id: T_A,
        name: "Alpha Squad",
        captain_discord_id: CAPTAIN_ID,
        is_checked_in: false,
      },
    ],
    team_members: members,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  seed();
});

describe("TRN-01 / TRN-02 : Validation Zod des métadonnées compétitives (@hub/shared)", () => {
  it("TRN-01 : applique les défauts rétrocompatibles à la création (GENERIC, TEAM, CROSSPLAY, null)", () => {
    const parsed = CreateTournamentSchema.parse({ name: "Open Cup" });
    expect(parsed.game_type).toBe("GENERIC");
    expect(parsed.participation_mode).toBe("TEAM");
    expect(parsed.team_size).toBeNull();
    expect(parsed.platform).toBe("CROSSPLAY");
    expect(parsed.match_format_summary).toBeNull();
  });

  it("TRN-01 : force team_size à null quand participation_mode = FFA", () => {
    const parsed = CreateTournamentSchema.parse({
      name: "Smash FFA",
      game_type: "SMASH_BROS",
      participation_mode: "FFA",
      team_size: 4,
      platform: "SWITCH",
      match_format_summary: "  Bo3, Bo5 en finale  ",
    });
    expect(parsed.participation_mode).toBe("FFA");
    expect(parsed.team_size).toBeNull();
    expect(parsed.platform).toBe("SWITCH");
    expect(parsed.match_format_summary).toBe("Bo3, Bo5 en finale");
  });

  it("TRN-02 : accepte les jeux prédéfinis, les jeux personnalisés valides et la taille d'équipe entière", () => {
    const parsed = CreateTournamentSchema.parse({
      name: "Tekken Clash",
      game_type: "  Tekken 8  ",
      participation_mode: "TEAM",
      team_size: 3,
      platform: "PC",
      match_format_summary: "FT3, FT5 en Grande Finale",
    });
    expect(parsed.game_type).toBe("Tekken 8");
    expect(parsed.team_size).toBe(3);
  });

  it.each([
    ["game_type vide", { name: "Cup", game_type: "" }],
    ["game_type espaces seuls", { name: "Cup", game_type: "    " }],
    ["game_type > 50 car.", { name: "Cup", game_type: "A".repeat(51) }],
    ["game_type avec caractère de contrôle", { name: "Cup", game_type: "Valorant\nHack" }],
    ["team_size = 0", { name: "Cup", team_size: 0 }],
    ["team_size négatif", { name: "Cup", team_size: -2 }],
    ["team_size décimal", { name: "Cup", team_size: 2.5 }],
    ["team_size > 20", { name: "Cup", team_size: 21 }],
    ["platform inconnue", { name: "Cup", platform: "MOBILE" }],
    ["participation_mode inconnu", { name: "Cup", participation_mode: "SOLO" }],
    ["match_format_summary vide", { name: "Cup", match_format_summary: "" }],
    ["match_format_summary espaces seuls", { name: "Cup", match_format_summary: "   " }],
    ["match_format_summary > 120 car.", { name: "Cup", match_format_summary: "X".repeat(121) }],
    ["match_format_summary avec contrôle", { name: "Cup", match_format_summary: "Bo3\tBo5" }],
  ])("TRN-02 : rejette %s sur CreateTournamentSchema", (_label, payload) => {
    const res = CreateTournamentSchema.safeParse(payload);
    expect(res.success).toBe(false);
  });

  it("TRN-02 : UpdateTournamentSettingsSchema accepte null pour vider team_size et match_format_summary", () => {
    const res = UpdateTournamentSettingsSchema.safeParse({
      team_size: null,
      match_format_summary: null,
    });
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.team_size).toBeNull();
      expect(res.data.match_format_summary).toBeNull();
    }
  });
});

describe("TRN-01 / TRN-02 / SEC-01 : Routes TournamentRouter (création et paramètres compétitifs)", () => {
  it("POST /api/tournaments persiste jeu, mode, taille d'équipe, plateforme et résumé de format", async () => {
    const out = await callRoute(tournamentRouter, {
      method: "POST",
      path: "/",
      adminCheck: ownerA,
      body: {
        organization_id: ORG_A,
        name: "Valorant Spring Cup",
        game_type: "VALORANT",
        participation_mode: "TEAM",
        team_size: 5,
        platform: "PC",
        match_format_summary: "Bo3, Bo5 en finale",
      },
    });

    expect(out.status).toBe(201);
    expect(out.body).toMatchObject({
      name: "Valorant Spring Cup",
      game_type: "VALORANT",
      participation_mode: "TEAM",
      team_size: 5,
      platform: "PC",
      match_format_summary: "Bo3, Bo5 en finale",
    });
  });

  it("POST /api/tournaments applique les défauts rétrocompatibles et force team_size = null en FFA", async () => {
    const defaultRes = await callRoute(tournamentRouter, {
      method: "POST",
      path: "/",
      adminCheck: ownerA,
      body: { organization_id: ORG_A, name: "Legacy Cup" },
    });
    expect(defaultRes.status).toBe(201);
    expect(defaultRes.body).toMatchObject({
      game_type: "GENERIC",
      participation_mode: "TEAM",
      team_size: null,
      platform: "CROSSPLAY",
      match_format_summary: null,
    });

    const ffaRes = await callRoute(tournamentRouter, {
      method: "POST",
      path: "/",
      adminCheck: ownerA,
      body: { organization_id: ORG_A, name: "SF6 Solo", game_type: "STREET_FIGHTER_6", participation_mode: "FFA", team_size: 4 },
    });
    expect(ffaRes.status).toBe(201);
    expect(ffaRes.body).toMatchObject({
      game_type: "STREET_FIGHTER_6",
      participation_mode: "FFA",
      team_size: null,
    });
  });

  it("POST /api/tournaments rejette en 400 sans écriture un payload compétitif invalide", async () => {
    const out = await callRoute(tournamentRouter, {
      method: "POST",
      path: "/",
      adminCheck: ownerA,
      body: {
        organization_id: ORG_A,
        name: "Bad Cup",
        game_type: "   ",
        platform: "GAMEBOY",
      },
    });
    expect(out.status).toBe(400);
    expect(db.current?.writes).toEqual([]);
  });

  it("SEC-21 : un TO de tournoi ne peut pas créer de tournoi (403 SERVER_LEVEL_REQUIRED)", async () => {
    const out = await callRoute(tournamentRouter, {
      method: "POST",
      path: "/",
      adminCheck: tournamentToA,
      body: { organization_id: ORG_A, name: "Unauthorized Cup", game_type: "CS2" },
    });
    expect(out.status).toBe(403);
    expect(out.body).toMatchObject({ code: "SERVER_LEVEL_REQUIRED" });
    expect(db.current?.writes).toEqual([]);
  });

  it("PUT /api/tournaments/:id/settings met à jour les métadonnées et préserve les champs omis", async () => {
    const first = await callRoute(tournamentRouter, {
      method: "PUT",
      path: `/${T_A}/settings`,
      adminCheck: ownerA,
      body: {
        game_type: "ROCKET_LEAGUE",
        participation_mode: "TEAM",
        team_size: 3,
        platform: "CROSSPLAY",
        match_format_summary: "Bo5, Bo7 en finale",
      },
    });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      game_type: "ROCKET_LEAGUE",
      participation_mode: "TEAM",
      team_size: 3,
      platform: "CROSSPLAY",
      match_format_summary: "Bo5, Bo7 en finale",
    });

    // PUT partiel : ne touche qu'à la langue, préserve toutes les métadonnées compétitives
    const partial = await callRoute(tournamentRouter, {
      method: "PUT",
      path: `/${T_A}/settings`,
      adminCheck: ownerA,
      body: { language: "en" },
    });
    expect(partial.status).toBe(200);
    expect(partial.body).toMatchObject({
      language: "en",
      game_type: "ROCKET_LEAGUE",
      participation_mode: "TEAM",
      team_size: 3,
      platform: "CROSSPLAY",
      match_format_summary: "Bo5, Bo7 en finale",
    });

    // Passage en FFA : remet team_size à null automatiquement
    const toFfa = await callRoute(tournamentRouter, {
      method: "PUT",
      path: `/${T_A}/settings`,
      adminCheck: ownerA,
      body: { participation_mode: "FFA", match_format_summary: null },
    });
    expect(toFfa.status).toBe(200);
    expect(toFfa.body).toMatchObject({
      participation_mode: "FFA",
      team_size: null,
      match_format_summary: null,
    });
  });

  it("SEC-01 : PUT /api/tournaments/:id/settings refuse 403 cross-organisation sans aucune écriture", async () => {
    const out = await callRoute(tournamentRouter, {
      method: "PUT",
      path: `/${T_A}/settings`,
      adminCheck: ownerB,
      body: { game_type: "CS2", platform: "PC" },
    });
    expect(out.status).toBe(403);
    expect(db.current?.writes).toEqual([]);
  });

  it("TRN-02 : PUT /api/tournaments/:id/settings rejette en 400 sans écriture une métadonnée invalide", async () => {
    for (const badBody of [
      { match_format_summary: "   " },
      { game_type: "   " },
      { team_size: 0 },
      { team_size: 21 },
      { platform: "ATARI" },
      { participation_mode: "DUO" },
      { start_at: "not-a-date" },
    ]) {
      const out = await callRoute(tournamentRouter, {
        method: "PUT",
        path: `/${T_A}/settings`,
        adminCheck: ownerA,
        body: badBody,
      });
      expect(out.status).toBe(400);
    }
    expect(db.current?.writes).toEqual([]);
  });

  it("TRN-01 : PUT /api/tournaments/:id/settings force team_size = null si FFA et team_size sont envoyés ensemble", async () => {
    const out = await callRoute(tournamentRouter, {
      method: "PUT",
      path: `/${T_A}/settings`,
      adminCheck: ownerA,
      body: { participation_mode: "FFA", team_size: 4 },
    });
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({ participation_mode: "FFA", team_size: null });
  });

  it("AUD-SEC-01 : POST /api/tournaments rejette une date invalide en 400 et un salon Discord inaccessible en 403", async () => {
    const badDate = await callRoute(tournamentRouter, {
      method: "POST",
      path: "/",
      adminCheck: ownerA,
      body: { organization_id: ORG_A, name: "Bad Date Cup", start_at: "not-a-date" },
    });
    expect(badDate.status).toBe(400);

    const blankDate = CreateTournamentSchema.parse({ name: "Blank Date Cup", start_at: "   " });
    expect(blankDate.start_at).toBeNull();

    const blockedChannel = await callRoute(tournamentRouter, {
      method: "POST",
      path: "/",
      adminCheck: ownerA,
      body: {
        organization_id: ORG_A,
        name: "Channel Cup",
        discord_registration_channel_id: "123456789012345678",
      },
    });
    expect(blockedChannel.status).toBe(403);
    expect(blockedChannel.body).toMatchObject({ code: "CHANNEL_NOT_ACCESSIBLE" });
    expect(db.current?.writes).toEqual([]);
  });
});

describe("CHK-06 : Garde-fou taille minimale d'équipe au check-in (remplaçants autorisés)", () => {
  it("getRequiredTeamSize & checkRosterMinimum (fonctions pures) bloquent si < team_size, acceptent >= team_size, ignorent FFA et null", () => {
    expect(getRequiredTeamSize({ participation_mode: "TEAM", team_size: 4 })).toBe(4);
    expect(getRequiredTeamSize({ participation_mode: "FFA", team_size: 4 })).toBeNull();
    expect(getRequiredTeamSize({ participation_mode: "TEAM", team_size: null })).toBeNull();

    expect(checkRosterMinimum({ participation_mode: "TEAM", team_size: 4 }, 3)).toEqual({
      ok: false,
      required: 4,
      current: 3,
    });
    expect(checkRosterMinimum({ participation_mode: "TEAM", team_size: 4 }, 4)).toEqual({ ok: true });
    // Remplaçants au-delà du minimum autorisés (ex. 4 titulaires + 2 remplaçants = 6)
    expect(checkRosterMinimum({ participation_mode: "TEAM", team_size: 4 }, 6)).toEqual({ ok: true });
    // FFA ou team_size null : aucun blocage
    expect(checkRosterMinimum({ participation_mode: "FFA", team_size: 4 }, 1)).toEqual({ ok: true });
    expect(checkRosterMinimum({ participation_mode: "TEAM", team_size: null }, 1)).toEqual({ ok: true });
  });

  it("verifyTeamRosterForCheckin (service partagé Web & Discord) court-circuite FFA/null, vérifie < / = / > et propage les erreurs DB", async () => {
    seed({ participation_mode: "FFA", team_size: 4 }, 0);
    const ffaRes = await verifyTeamRosterForCheckin({ participation_mode: "FFA", team_size: 4 }, TEAM_1);
    expect(ffaRes).toEqual({ ok: true });
    expect(db.current?.reads).toEqual([]);

    seed({ participation_mode: "TEAM", team_size: 4 }, 3);
    expect(await verifyTeamRosterForCheckin({ participation_mode: "TEAM", team_size: 4 }, TEAM_1)).toEqual({
      ok: false,
      required: 4,
      current: 3,
    });

    seed({ participation_mode: "TEAM", team_size: 4 }, 4);
    expect(await verifyTeamRosterForCheckin({ participation_mode: "TEAM", team_size: 4 }, TEAM_1)).toEqual({
      ok: true,
    });

    seed({ participation_mode: "TEAM", team_size: 4 }, 2);
    db.current!.tableErrors.team_members = { code: "XX000", message: "db failure" };
    await expect(verifyTeamRosterForCheckin({ participation_mode: "TEAM", team_size: 4 }, TEAM_1)).rejects.toEqual({
      code: "XX000",
      message: "db failure",
    });
  });

  it("POST /api/player/tournaments/:id/checkin refuse en 400 ROSTER_TOO_SMALL si membres < team_size", async () => {
    seed({ participation_mode: "TEAM", team_size: 4 }, 2);

    const out = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_A}/checkin`,
      headers: { "x-discord-user-id": CAPTAIN_ID },
    });

    expect(out.status).toBe(400);
    expect(out.body).toMatchObject({ code: "ROSTER_TOO_SMALL", required: 4, current: 2 });
    expect(db.current?.writes).toEqual([]);
    expect(db.current?.tables.teams?.[0]?.is_checked_in).toBe(false);
  });

  it("POST /api/player/tournaments/:id/checkin accepte à la borne exacte (membres === team_size) et avec remplaçants (> team_size)", async () => {
    seed({ participation_mode: "TEAM", team_size: 4 }, 4);

    const exact = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_A}/checkin`,
      headers: { "x-discord-user-id": CAPTAIN_ID },
    });
    expect(exact.status).toBe(200);
    expect(db.current?.tables.teams?.[0]?.is_checked_in).toBe(true);

    seed({ participation_mode: "TEAM", team_size: 4 }, 6);
    const withSubs = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_A}/checkin`,
      headers: { "x-discord-user-id": CAPTAIN_ID },
    });
    expect(withSubs.status).toBe(200);
    expect(db.current?.tables.teams?.[0]?.is_checked_in).toBe(true);
  });

  it("POST /api/player/tournaments/:id/checkin accepte en mode FFA et en mode TEAM sans team_size", async () => {
    seed({ participation_mode: "FFA", team_size: null }, 1);
    const ffaOut = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_A}/checkin`,
      headers: { "x-discord-user-id": CAPTAIN_ID },
    });
    expect(ffaOut.status).toBe(200);
    expect(db.current?.tables.teams?.[0]?.is_checked_in).toBe(true);

    seed({ participation_mode: "TEAM", team_size: null }, 1);
    const teamFlexibleOut = await callRoute(playerRouter, {
      method: "POST",
      path: `/tournaments/${T_A}/checkin`,
      headers: { "x-discord-user-id": CAPTAIN_ID },
    });
    expect(teamFlexibleOut.status).toBe(200);
    expect(db.current?.tables.teams?.[0]?.is_checked_in).toBe(true);
  });
});

describe("REG-11 (#153) : Configuration opt-in d'identifiant joueur sur TournamentRouter", () => {
  it("POST /api/tournaments applique les défauts NONE / null / false et persiste preset ou CUSTOM", async () => {
    const defRes = await callRoute(tournamentRouter, {
      method: "POST",
      path: "/",
      adminCheck: ownerA,
      body: { organization_id: ORG_A, name: "Default ID Cup" },
    });
    expect(defRes.status).toBe(201);
    expect(defRes.body).toMatchObject({
      player_id_type: "NONE",
      player_id_label: null,
      player_id_required: false,
    });

    const customRes = await callRoute(tournamentRouter, {
      method: "POST",
      path: "/",
      adminCheck: ownerA,
      body: {
        organization_id: ORG_A,
        name: "OW Custom ID",
        player_id_type: "CUSTOM",
        player_id_label: "  BattleTag  ",
        player_id_required: true,
      },
    });
    expect(customRes.status).toBe(201);
    expect(customRes.body).toMatchObject({
      player_id_type: "CUSTOM",
      player_id_label: "BattleTag",
      player_id_required: true,
    });
  });

  it("POST /api/tournaments rejette CUSTOM sans libellé et force required=false / label=null pour NONE ou preset", async () => {
    const badCustom = await callRoute(tournamentRouter, {
      method: "POST",
      path: "/",
      adminCheck: ownerA,
      body: { organization_id: ORG_A, name: "Bad Custom", player_id_type: "CUSTOM", player_id_label: "   " },
    });
    expect(badCustom.status).toBe(400);

    const noneForced = await callRoute(tournamentRouter, {
      method: "POST",
      path: "/",
      adminCheck: ownerA,
      body: {
        organization_id: ORG_A,
        name: "None Forced",
        player_id_type: "NONE",
        player_id_label: "Ignored",
        player_id_required: true,
      },
    });
    expect(noneForced.status).toBe(201);
    expect(noneForced.body).toMatchObject({
      player_id_type: "NONE",
      player_id_label: null,
      player_id_required: false,
    });
  });

  it("PUT /api/tournaments/:id/settings met à jour player_id_* et préserve les champs omis", async () => {
    const first = await callRoute(tournamentRouter, {
      method: "PUT",
      path: `/${T_A}/settings`,
      adminCheck: ownerA,
      body: {
        player_id_type: "RIOT_ID",
        player_id_required: true,
      },
    });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      player_id_type: "RIOT_ID",
      player_id_label: null,
      player_id_required: true,
    });

    // Mise à jour partielle sans player_id_* : préserve RIOT_ID / true
    const partial = await callRoute(tournamentRouter, {
      method: "PUT",
      path: `/${T_A}/settings`,
      adminCheck: ownerA,
      body: { platform: "PC" },
    });
    expect(partial.status).toBe(200);
    expect(partial.body).toMatchObject({
      player_id_type: "RIOT_ID",
      player_id_label: null,
      player_id_required: true,
    });

    // Passage en CUSTOM sans libellé -> 400
    const badCustomUpdate = await callRoute(tournamentRouter, {
      method: "PUT",
      path: `/${T_A}/settings`,
      adminCheck: ownerA,
      body: { player_id_type: "CUSTOM" },
    });
    expect(badCustomUpdate.status).toBe(400);

    // Retour en NONE -> force player_id_label = null et player_id_required = false
    const backToNone = await callRoute(tournamentRouter, {
      method: "PUT",
      path: `/${T_A}/settings`,
      adminCheck: ownerA,
      body: { player_id_type: "NONE" },
    });
    expect(backToNone.status).toBe(200);
    expect(backToNone.body).toMatchObject({
      player_id_type: "NONE",
      player_id_label: null,
      player_id_required: false,
    });
  });

  it("DISC-20 / REG-13 / SEC-01: hérite des modules par défaut de l'org, persiste modules/templates/modal_mode et refuse les abus", async () => {
    try {
      // 1. Héritage des modules par défaut de l'organisation lorsque Discord est actif
      tenantMock.discordEnabled = true;
      tenantMock.discordConfig = {
        modules: { rename_captain_nickname: false, auto_create_channels: false },
      };

      const created = await callRoute(tournamentRouter, {
        method: "POST",
        path: "/",
        adminCheck: ownerA,
        body: { organization_id: ORG_A, name: "Inherited Cup" },
      });
      expect(created.status).toBe(201);
      expect((created.body as { discord_config?: Record<string, unknown> }).discord_config).toMatchObject({
        modules: { rename_captain_nickname: false, auto_create_channels: false },
      });

      // 1b. SEC-26 : si Discord est coupé, aucun module par défaut n'est hérité
      tenantMock.discordEnabled = false;
      const createdOffline = await callRoute(tournamentRouter, {
        method: "POST",
        path: "/",
        adminCheck: ownerA,
        body: { organization_id: ORG_A, name: "Web Only Cup" },
      });
      expect(createdOffline.status).toBe(201);
      expect((createdOffline.body as { discord_config?: Record<string, unknown> }).discord_config).toEqual({});

      // 2. Mise à jour des modules, templates et verrouillage auto sur MULTILINE_ROSTER quand team_size > 4
      const updated = await callRoute(tournamentRouter, {
        method: "PUT",
        path: `/${T_A}/settings`,
        adminCheck: ownerA,
        body: {
          team_size: 5,
          discord_modules: { announce_match_results: false, announce_tournament_end: true },
          discord_templates: { tournament_end: "Bravo {winner} ! {podium}" },
          discord_registration_modal_mode: "INDIVIDUAL_FIELDS",
        },
      });
      expect(updated.status).toBe(200);
      expect((updated.body as { discord_config?: Record<string, unknown> }).discord_config).toMatchObject({
        modules: { announce_match_results: false, announce_tournament_end: true },
        templates: { tournament_end: "Bravo {winner} ! {podium}" },
        registration_modal_mode: "MULTILINE_ROSTER",
      });

      // 3. Rejet 400 sur template > 1500 caractères ou module inconnu
      const badTemplate = await callRoute(tournamentRouter, {
        method: "PUT",
        path: `/${T_A}/settings`,
        adminCheck: ownerA,
        body: { discord_templates: { registration_open: "x".repeat(1501) } },
      });
      expect(badTemplate.status).toBe(400);

      const badModule = await callRoute(tournamentRouter, {
        method: "PUT",
        path: `/${T_A}/settings`,
        adminCheck: ownerA,
        body: { discord_modules: { fake_module: true } },
      });
      expect(badModule.status).toBe(400);

      // 4. SEC-01 : refus 403 cross-organisation
      const crossOrg = await callRoute(tournamentRouter, {
        method: "PUT",
        path: `/${T_A}/settings`,
        adminCheck: ownerB,
        body: { discord_modules: { announce_checkin: false } },
      });
      expect(crossOrg.status).toBe(403);
    } finally {
      tenantMock.discordEnabled = false;
      tenantMock.discordConfig = {};
    }
  });
});

