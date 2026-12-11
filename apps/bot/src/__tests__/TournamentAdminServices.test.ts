import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSupabase } from "./helpers/fakeSupabase";

// #182 : logique métier extraite de TournamentRouter, testée sans passer par Express.
const db = vi.hoisted(() => ({ current: null as FakeSupabase | null }));
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
const scheduler = vi.hoisted(() => ({
  scheduleTournament: vi.fn(async () => undefined),
  cancelTournamentJobs: vi.fn(),
  handleCloseCheckin: vi.fn(async () => undefined),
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
vi.mock("../services/SchedulerService", () => ({ SchedulerService: scheduler }));
const accessRefresh = vi.hoisted(() => ({ refreshGuildAccess: vi.fn() }));
vi.mock("../services/AccessRefreshService", () => accessRefresh);
vi.mock("../utils/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../utils/tenant")>()),
  resolveOrganization: async (tenantId: string) =>
    tenantId === "org-a"
      ? { id: "org-a", slug: "org-a", name: "Org A", language: "en", discordEnabled: false, discordGuildId: null, discordConfig: { to_role_id: "999" } }
      : tenantId === "org-d"
        ? {
            id: "org-d",
            slug: "org-d",
            name: "Org D",
            language: "fr",
            discordEnabled: true,
            discordGuildId: "222222222222222222",
            discordConfig: {
              registration_channel_id: "333333333333333333",
              to_role_id: "444444444444444444",
              modules: { announce_checkin: false },
            },
          }
        : null,
}));

import { UpdateTournamentSettingsSchema, CreateTournamentSchema, type OrganizationAccess } from "@hub/shared";
import { DomainError } from "../utils/serverError";
import { createTournament, updateTournamentSettings } from "../services/TournamentSettingsService";
import { setRegistrationOpen, stopCheckin } from "../services/TournamentRegistrationAdminService";

const T_A = "11111111-1111-4111-8111-111111111111";
const ownerAccess: OrganizationAccess = { level: "SERVER", reason: "SERVER_OWNER", nativeRole: "ORG_OWNER" };
const tournamentToAccess: OrganizationAccess = { level: "TOURNAMENT", tournamentIds: [T_A] };
const noDiscord = { discordId: null, discordClient: undefined };
const TO_ROLE = "123456789012345678";

function seed(extra: Record<string, unknown> = {}): FakeSupabase {
  db.current = new FakeSupabase({
    tournaments: [
      {
        id: T_A,
        organization_id: "org-a",
        status: "REGISTRATION",
        language: "fr",
        is_registration_open: false,
        participation_mode: "TEAM",
        team_size: null,
        checkin_mode: "ENABLED",
        automation_settings: { checkin_mode: "REQUIRED_AUTO", registration_mode: "MANUAL" },
        checkin_start_at: new Date(Date.now() + 3_600_000).toISOString(),
        checkin_end_at: new Date(Date.now() + 7_200_000).toISOString(),
        discord_config: { to_role_id: null, captain_role_id: null },
        ...extra,
      },
    ],
  });
  return db.current;
}

async function expectDomainError(promise: Promise<unknown>, status: number, details: Record<string, unknown> = {}) {
  const error = await promise.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).status).toBe(status);
  expect((error as DomainError).details).toMatchObject(details);
}

beforeEach(() => {
  vi.clearAllMocks();
  seed();
});

describe("TournamentSettingsService.createTournament", () => {
  it("404 si l'organisation est introuvable, sans insertion", async () => {
    const fake = seed();
    await expectDomainError(createTournament("org-x", CreateTournamentSchema.parse({ name: "Cup" }), noDiscord), 404);
    expect(fake.writes).toEqual([]);
  });

  it("AUD-DAT-03 : crée en DRAFT sans hériter la config Discord d'une organisation sans Discord actif", async () => {
    const created = await createTournament("org-a", CreateTournamentSchema.parse({ name: "Cup" }), noDiscord);
    expect(created).toMatchObject({ status: "DRAFT", organization_id: "org-a", language: "en" });
    expect((created as { discord_config: Record<string, unknown> }).discord_config.to_role_id ?? null).toBeNull();
  });

  it("AUD-DAT-03 : hérite des salons, du rôle TO et des modules d'une organisation à Discord actif", async () => {
    const created = await createTournament("org-d", CreateTournamentSchema.parse({ name: "Cup" }), noDiscord);
    expect(created).toMatchObject({
      organization_id: "org-d",
      discord_config: {
        registration_channel_id: "333333333333333333",
        to_role_id: "444444444444444444",
        modules: { announce_checkin: false },
      },
    });
    // SEC-05 / DISC-08 : le rôle TO hérité ouvre l'accès au panel, même sans client Discord connecté.
    expect(accessRefresh.refreshGuildAccess).toHaveBeenCalledWith(undefined, "org-d");
  });

  it("SEC-05 : sans rôle TO, la création ne rafraîchit pas les accès", async () => {
    await createTournament("org-a", CreateTournamentSchema.parse({ name: "Cup" }), noDiscord);
    expect(accessRefresh.refreshGuildAccess).not.toHaveBeenCalled();
  });
});

describe("TournamentSettingsService.updateTournamentSettings", () => {
  it("SEC-22 : un TO de tournoi ne peut pas changer le rôle TO (403 TOURNAMENT_ROLES_RESERVED, aucune écriture)", async () => {
    const fake = seed();
    const input = UpdateTournamentSettingsSchema.parse({ discord_to_role_id: TO_ROLE });
    await expectDomainError(
      updateTournamentSettings(T_A, "org-a", input, { ...noDiscord, access: tournamentToAccess }),
      403,
      { code: "TOURNAMENT_ROLES_RESERVED" },
    );
    expect(fake.writes).toEqual([]);
  });

  it("SEC-05 / DISC-08 : un changement de rôle TO par un gérant rafraîchit les accès de l'organisation", async () => {
    const input = UpdateTournamentSettingsSchema.parse({ discord_to_role_id: TO_ROLE });
    const updated = await updateTournamentSettings(T_A, "org-a", input, { ...noDiscord, access: ownerAccess });
    expect(updated).toMatchObject({ discord_config: { to_role_id: TO_ROLE } });
    expect(accessRefresh.refreshGuildAccess).toHaveBeenCalledWith(undefined, "org-a");
  });

  it("SEC-05 : rôle TO inchangé ➜ aucun rafraîchissement des accès", async () => {
    seed({ discord_config: { to_role_id: TO_ROLE, captain_role_id: null } });
    const input = UpdateTournamentSettingsSchema.parse({ discord_to_role_id: TO_ROLE });
    await updateTournamentSettings(T_A, "org-a", input, { ...noDiscord, access: ownerAccess });
    expect(accessRefresh.refreshGuildAccess).not.toHaveBeenCalled();
  });

  it("404 si le tournoi n'existe pas", async () => {
    seed({ id: "other" });
    await expectDomainError(
      updateTournamentSettings(T_A, "org-a", UpdateTournamentSettingsSchema.parse({}), { ...noDiscord, access: ownerAccess }),
      404,
    );
  });

  it("LIFE-01 : DRAFT + check-in désactivé ➜ REGISTRATION et planification", async () => {
    seed({ status: "DRAFT" });
    const input = UpdateTournamentSettingsSchema.parse({ automation_settings: { checkin_mode: "DISABLED" } });
    const updated = await updateTournamentSettings(T_A, "org-a", input, { ...noDiscord, access: ownerAccess });
    expect(updated).toMatchObject({ status: "REGISTRATION", checkin_start_at: null, checkin_end_at: null });
    expect(scheduler.scheduleTournament).toHaveBeenCalledTimes(1);
  });

  it("une panne de planification est journalisée via logger.error sans annuler la mise à jour", async () => {
    scheduler.scheduleTournament.mockRejectedValueOnce(new Error("cron down"));
    const updated = await updateTournamentSettings(T_A, "org-a", UpdateTournamentSettingsSchema.parse({}), {
      ...noDiscord,
      access: ownerAccess,
    });
    expect(updated).toMatchObject({ id: T_A });
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining("Scheduling failed"), expect.any(Error));
  });
});

describe("TournamentRegistrationAdminService.setRegistrationOpen", () => {
  it("400 si le tournoi a déjà démarré, sans écriture", async () => {
    const fake = seed({ status: "ACTIVE" });
    await expectDomainError(setRegistrationOpen(T_A, "open"), 400);
    expect(fake.writes).toEqual([]);
  });

  it("REG-08 / AUTO-02 : ouvre en mode MANUAL avant le check-in puis ferme", async () => {
    const fake = seed();
    await setRegistrationOpen(T_A, "open");
    expect(fake.tables.tournaments?.[0]?.is_registration_open).toBe(true);
    await setRegistrationOpen(T_A, "close");
    expect(fake.tables.tournaments?.[0]?.is_registration_open).toBe(false);
  });

  it("AUTO-02 : refuse l'ouverture une fois le check-in commencé", async () => {
    seed({
      automation_settings: { checkin_mode: "REQUIRED_AUTO", registration_mode: "AUTO" },
      checkin_start_at: new Date(Date.now() - 60_000).toISOString(),
    });
    await expectDomainError(setRegistrationOpen(T_A, "open"), 400);
  });
});

describe("TournamentRegistrationAdminService.stopCheckin (kill switch, AUTO-03)", () => {
  it("400 CHECKIN_MANUAL_ONLY hors check-in automatique", async () => {
    seed({ automation_settings: { checkin_mode: "REQUIRED_MANUAL" } });
    await expectDomainError(stopCheckin(T_A), 400, { code: "CHECKIN_MANUAL_ONLY" });
  });

  it("400 si le tournoi n'est pas en REGISTRATION", async () => {
    seed({ status: "DRAFT" });
    await expectDomainError(stopCheckin(T_A), 400);
  });

  it("#182 : pannes du scheduler et de Discord journalisées via logger.error, la clôture est tout de même enregistrée", async () => {
    scheduler.cancelTournamentJobs.mockImplementationOnce(() => {
      throw new Error("scheduler boom");
    });
    scheduler.handleCloseCheckin.mockRejectedValueOnce(new Error("discord boom"));
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const updated = await stopCheckin(T_A);

    expect(scheduler.handleCloseCheckin).toHaveBeenCalledWith(T_A, { purgeAbsent: false });
    expect(updated).toMatchObject({ id: T_A });
    expect(typeof (updated as { checkin_end_at: unknown }).checkin_end_at).toBe("string");
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining("cancel scheduled jobs"), expect.any(Error));
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining("Discord check-in message"), expect.any(Error));
    expect(consoleSpy).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });
});
