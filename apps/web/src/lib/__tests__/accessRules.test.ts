import { describe, it, expect } from "vitest";
import {
  buildBotInviteUrl,
  canAccessAdminPanel,
  canManageFromOAuth,
  canViewPrivateTournament,
  discordListQuery,
  managedTournamentIds,
  panelCapabilities,
  panelEntryPath,
  serverSetupChecklist,
  splitServers,
  tournamentNextStep,
} from "../accessRules";

describe("canViewPrivateTournament (SEC-10)", () => {
  const none = { isOrganizationMember: false, isTournamentStaff: false, isParticipant: false, hasValidInvite: false, isActiveDiscordMember: false };

  it("refuse par défaut", () => {
    expect(canViewPrivateTournament(none)).toBe(false);
  });

  it.each(Object.keys(none))("accepte %s à lui seul", (fact) => {
    expect(canViewPrivateTournament({ ...none, [fact]: true })).toBe(true);
  });
});

describe("canManageFromOAuth", () => {
  it("SEC-11: propriétaire, Administrateur ou Gérer le serveur", () => {
    expect(canManageFromOAuth({ owner: true, permissions: "0" })).toBe(true);
    expect(canManageFromOAuth({ owner: false, permissions: "8" })).toBe(true);
    expect(canManageFromOAuth({ owner: false, permissions: "32" })).toBe(true);
    expect(canManageFromOAuth({ owner: false, permissions: "2048" })).toBe(false);
  });
});

describe("serverSetupChecklist / serverCardState", () => {
  const complete = {
    to_role_id: "1",
    captain_role_id: "2",
    registration_channel_id: "3",
    announcement_channel_id: "4",
    checkin_channel_id: "5",
  };

  it("liste les réglages manquants dans l'ordre du guide", () => {
    const steps = serverSetupChecklist({ ...complete, to_role_id: null, checkin_channel_id: null });
    expect(steps.filter((s) => !s.done).map((s) => s.key)).toEqual(["toRole", "checkinChannel"]);
  });

});

describe("splitServers", () => {
  const complete = {
    to_role_id: "1",
    captain_role_id: "2",
    registration_channel_id: "3",
    announcement_channel_id: "4",
    checkin_channel_id: "5",
  };
  const g = (id: string, perms = "0", owner = false) => ({ id, name: id, icon: null, owner, permissions: perms });

  it("Mes serveurs : tous les serveurs où l'on est membre ET où le bot est présent, sans condition de droits", () => {
    const settings = new Map([
      ["with-bot", { ...complete, bot_present: true }],
      ["bot-left", { ...complete, bot_present: false }],
    ]);
    const { memberServers } = splitServers([g("with-bot"), g("bot-left"), g("unknown")], settings, new Map());
    expect(memberServers.map((s) => s.id)).toEqual(["with-bot"]);
  });

  it("Panel : serveurs gérables (OAuth ou rôle TO), bot installé ou non, avec l'état à traiter", () => {
    const settings = new Map([
      ["ready", { ...complete, bot_present: true }],
      ["setup", { ...complete, to_role_id: null, bot_present: true }],
      ["left", { ...complete, bot_present: false }],
      ["member-only", { ...complete, bot_present: true }],
    ]);
    const { managedServers } = splitServers(
      [g("ready", "8"), g("setup", "0", true), g("left", "32"), g("no-bot", "8"), g("to-role"), g("member-only")],
      settings,
      new Map([["to-role", "TO_ROLE"]]),
    );
    expect(managedServers.map((s) => [s.guild.id, s.state])).toEqual([
      ["setup", "setup"],
      ["ready", "ready"],
      ["left", "install"],
      ["no-bot", "install"],
      ["to-role", "install"],
    ]);
    expect(managedServers.every((s) => s.scope === "server")).toBe(true);
  });

  it("SEC-24: un TO de tournoi voit le serveur dans le panel avec une portée limitée à ses tournois", () => {
    const settings = new Map([
      ["t-only", { ...complete, bot_present: true }],
      ["both", { ...complete, bot_present: true }],
    ]);
    const { managedServers } = splitServers(
      [g("t-only"), g("both", "8")],
      settings,
      new Map([
        ["t-only", "TOURNAMENT_TO_ROLE"],
        ["both", "TOURNAMENT_TO_ROLE"],
      ]),
    );
    expect(managedServers.map((s) => [s.guild.id, s.scope])).toEqual([
      ["both", "server"],
      ["t-only", "tournament"],
    ]);
  });
});

describe("panelEntryPath (SEC-24)", () => {
  it("un TO de tournoi arrive toujours sur la liste filtrée de ses tournois, jamais sur les paramètres serveur", () => {
    for (const state of ["install", "setup", "ready"] as const) {
      expect(panelEntryPath("g1", state, "tournament")).toBe("/admin/g1/tournaments");
    }
  });

  it("le niveau serveur garde son parcours : configuration, puis tableau de bord", () => {
    expect(panelEntryPath("g1", "setup", "server")).toBe("/admin/g1/settings");
    expect(panelEntryPath("g1", "ready", "server")).toBe("/admin/g1");
    expect(panelEntryPath("g1", "install", "server")).toBeNull();
  });
});

describe("tournamentNextStep", () => {
  const base = {
    status: "DRAFT",
    is_registration_open: false,
    checkin_start_at: null,
    checkin_end_at: null,
    discord_registration_channel_id: "1",
  } as const;

  it("guide dans l'ordre : réglages Discord, structure, inscriptions, dates, participants, lancement", () => {
    const ctx = { phasesCount: 0, teamsCount: 0, serverSetupComplete: false };
    expect(tournamentNextStep(base, ctx)).toBe("serverSetup");
    expect(tournamentNextStep({ ...base, discord_registration_channel_id: null }, { ...ctx, serverSetupComplete: true })).toBe("registrationChannel");
    expect(tournamentNextStep(base, { ...ctx, serverSetupComplete: true })).toBe("structure");
    expect(tournamentNextStep(base, { ...ctx, serverSetupComplete: true, phasesCount: 1 })).toBe("openRegistrations");
    const open = { ...base, is_registration_open: true };
    expect(tournamentNextStep(open, { ...ctx, serverSetupComplete: true, phasesCount: 1 })).toBe("checkinDates");
    const dated = { ...open, status: "REGISTRATION", checkin_start_at: "x", checkin_end_at: "y" } as const;
    expect(tournamentNextStep(dated, { ...ctx, serverSetupComplete: true, phasesCount: 1 })).toBe("waitParticipants");
    expect(tournamentNextStep(dated, { ...ctx, serverSetupComplete: true, phasesCount: 1, teamsCount: 2 })).toBe("placementAndLaunch");
    expect(tournamentNextStep({ ...dated, status: "ACTIVE" }, ctx)).toBe("runMatches");
    expect(tournamentNextStep({ ...dated, status: "COMPLETED" }, ctx)).toBeNull();
  });

  it("CHK-05: si checkin_mode === 'DISABLED', saute l'étape checkinDates et passe directement à waitParticipants ou placementAndLaunch", () => {
    const ctx = { phasesCount: 1, teamsCount: 0, serverSetupComplete: true };
    const disabled = { ...base, is_registration_open: true, checkin_mode: "DISABLED" as const };
    expect(tournamentNextStep(disabled, ctx)).toBe("waitParticipants");
    expect(tournamentNextStep(disabled, { ...ctx, teamsCount: 2 })).toBe("placementAndLaunch");
  });

  it("AUTO-02: si automation_settings.checkin_mode === 'REQUIRED_MANUAL', saute l'étape checkinDates", () => {
    const ctx = { phasesCount: 1, teamsCount: 0, serverSetupComplete: true };
    const manual = {
      ...base,
      is_registration_open: true,
      checkin_mode: "ENABLED" as const,
      automation_settings: {
        registration_mode: "MANUAL" as const,
        checkin_mode: "REQUIRED_MANUAL" as const,
        score_validation: "TO_APPROVAL_ONLY" as const,
        bracket_progression: "MANUAL" as const,
      },
    };
    expect(tournamentNextStep(manual, ctx)).toBe("waitParticipants");
    expect(tournamentNextStep(manual, { ...ctx, teamsCount: 2 })).toBe("placementAndLaunch");
  });

  it("INT-02: si discordEnabled === false, saute serverSetup et registrationChannel pour un tournoi Web autonome", () => {
    const webTournament = { ...base, discord_registration_channel_id: null };
    const ctx = { phasesCount: 0, teamsCount: 0, serverSetupComplete: false, discordEnabled: false };
    expect(tournamentNextStep(webTournament, ctx)).toBe("structure");
    expect(tournamentNextStep(webTournament, { ...ctx, phasesCount: 1 })).toBe("openRegistrations");
  });
});

describe("buildBotInviteUrl", () => {
  it("pré-sélectionne le serveur et ne demande pas la permission Administrateur", () => {
    const url = new URL(buildBotInviteUrl("123", "456"));
    expect(url.origin + url.pathname).toBe("https://discord.com/oauth2/authorize");
    expect(url.searchParams.get("client_id")).toBe("123");
    expect(url.searchParams.get("guild_id")).toBe("456");
    expect(url.searchParams.get("disable_guild_select")).toBe("true");
    expect(BigInt(url.searchParams.get("permissions") ?? "0") & BigInt(8)).toBe(BigInt(0));
  });

  it("ignore le guild_id s'il s'agit d'un slug d'organisation non-numérique", () => {
    const url = new URL(buildBotInviteUrl("123", "inklings-arena"));
    expect(url.searchParams.get("guild_id")).toBeNull();
    expect(url.searchParams.get("disable_guild_select")).toBeNull();
  });
});

describe("SEC-21: panel d'un TO de tournoi", () => {
  const scoped = { level: "TOURNAMENT", tournamentIds: ["t1", "t2"] } as const;
  const serverTo = { level: "SERVER", reason: "TO_ROLE" } as const;

  it("la liste des tournois est bornée à ceux du TO ; le niveau SERVER voit tout le serveur", () => {
    expect(managedTournamentIds(scoped)).toEqual(["t1", "t2"]);
    expect(managedTournamentIds(serverTo)).toBeNull();
  });

  it("création et suppression masquées pour un TO de tournoi", () => {
    expect(panelCapabilities(scoped)).toEqual({ canCreate: false, canDelete: false, canConfigureServer: false });
    expect(panelCapabilities(serverTo)).toEqual({ canCreate: true, canDelete: true, canConfigureServer: false });
    expect(panelCapabilities({ level: "SERVER", reason: "ADMINISTRATOR" })).toEqual({ canCreate: true, canDelete: true, canConfigureServer: true });
  });

  it("les listes Discord désignent le tournoi (exigé par le bot pour ce niveau)", () => {
    expect(discordListQuery("g1", "t1")).toBe("guildId=g1&tournamentId=t1");
    expect(discordListQuery("g1")).toBe("guildId=g1");
  });

  it("UX-04: un casteur ou statisticien n'est pas listé comme gestionnaire du tournoi et n'a pas accès au panel de gestion", () => {
    const casterOnly = {
      level: "TOURNAMENT" as const,
      tournamentIds: ["t1"],
      tournamentRoles: { t1: "CASTER" as const },
    };
    const mixed = {
      level: "TOURNAMENT" as const,
      tournamentIds: ["t1", "t2", "t3"],
      tournamentRoles: { t1: "CASTER" as const, t2: "TOURNAMENT_TO" as const, t3: "STATISTICIAN" as const },
    };
    expect(managedTournamentIds(casterOnly)).toEqual([]);
    expect(canAccessAdminPanel(casterOnly)).toBe(false);
    expect(managedTournamentIds(mixed)).toEqual(["t2"]);
    expect(canAccessAdminPanel(mixed)).toBe(true);
    expect(canAccessAdminPanel(serverTo)).toBe(true);
  });
});
