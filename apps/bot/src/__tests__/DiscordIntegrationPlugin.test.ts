import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSupabase } from "./helpers/fakeSupabase";

const db = vi.hoisted(() => ({ current: null as FakeSupabase | null }));
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
const presence = vi.hoisted(() => ({
  applyPresence: vi.fn(async () => ({ status: "done" as const, nickname: "applied" as const, role: "applied" as const })),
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
vi.mock("../services/CaptainPresenceService", () => ({
  applyPresence: presence.applyPresence,
}));

import { IntegrationBus, INTEGRATION_EVENT_NAMES } from "../services/IntegrationBus";
import { discordIntegrationPlugin } from "../services/integrations/DiscordIntegrationPlugin";
import { SchedulerService } from "../services/SchedulerService";

const ORG_ID = "00000000-0000-0000-0000-000000000011";
const GUILD_ID = "111111111111111111";
const OTHER_GUILD_ID = "999999999999999999";
const T_ID = "00000000-0000-0000-0000-0000000000a1";
const PHASE_ID = "00000000-0000-0000-0000-0000000001a1";
const GROUP_ID = "00000000-0000-0000-0000-0000000001b1";
const TEAM_1 = "00000000-0000-0000-0000-0000000002a1";
const TEAM_2 = "00000000-0000-0000-0000-0000000002a2";
const MATCH_1 = "00000000-0000-0000-0000-0000000003a1";
const MATCH_GRP = "00000000-0000-0000-0000-0000000003a2";

function makeTextChannel(id: string, guildId = GUILD_ID) {
  const send = vi.fn(async (_payload: unknown) => ({ id: `sent-${id}` }));
  const edit = vi.fn(async (_payload: unknown) => undefined);
  const fetchMsg = vi.fn(async () => ({ id: "msg-checkin", edit }));
  return {
    id,
    guildId,
    isTextBased: () => true,
    send,
    messages: { fetch: fetchMsg },
    _edit: edit,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  IntegrationBus.clearPlugins();
  IntegrationBus.registerPlugin(discordIntegrationPlugin);

  db.current = new FakeSupabase({
    organizations: [{ id: ORG_ID, slug: "splat-org", name: "Splat Org", language: "fr" }],
    organization_integrations: [
      {
        id: "int-discord",
        organization_id: ORG_ID,
        provider: "DISCORD",
        external_id: GUILD_ID,
        enabled: true,
        status: "CONNECTED",
        config: {},
      },
    ],
    tournaments: [
      {
        id: T_ID,
        organization_id: ORG_ID,
        name: "Autumn Cup",
        status: "ACTIVE",
        language: "fr",
        checkin_mode: "ENABLED",
        checkin_end_at: "2026-12-01T12:00:00.000Z",
        checkin_message_id: null,
        discord_config: {
          registration_channel_id: "ch-reg",
          checkin_channel_id: "ch-checkin",
          captain_role_id: "role-cap",
        },
      },
    ],
    phases: [
      { id: PHASE_ID, tournament_id: T_ID, name: "Top 8", format: "SINGLE_ELIM", discord_channel_id: "ch-phase" },
    ],
    groups: [
      { id: GROUP_ID, phase_id: PHASE_ID, name: "A", discord_channel_id: "ch-group" },
    ],
    teams: [
      { id: TEAM_1, tournament_id: T_ID, name: "Alpha", captain_discord_id: "123456789012345678", is_checked_in: true },
      { id: TEAM_2, tournament_id: T_ID, name: "Bravo", captain_discord_id: "234567890123456789", is_checked_in: true },
    ],
    team_members: [
      { id: "m-1", team_id: TEAM_1, user_id: "123456789012345678", ingame_name: "Alice", friend_code: "SW-1111-1111-1111", is_captain: true },
      { id: "m-2", team_id: TEAM_1, user_id: null, ingame_name: "Bob", friend_code: "SW-2222-2222-2222", is_captain: false },
    ],
    matches: [
      {
        id: MATCH_1,
        phase_id: PHASE_ID,
        group_id: null,
        match_number: 4,
        team1_id: TEAM_1,
        team2_id: TEAM_2,
        team1_score: 2,
        team2_score: 1,
        status: "COMPLETED",
        discord_channel_id: null,
      },
      {
        id: MATCH_GRP,
        phase_id: PHASE_ID,
        group_id: GROUP_ID,
        match_number: 2,
        team1_id: TEAM_1,
        team2_id: TEAM_2,
        team1_score: 3,
        team2_score: 0,
        status: "FF",
        discord_channel_id: null,
      },
    ],
  });
});

describe("INT-04 (#102): parité du contrat IntegrationBus / DiscordIntegrationPlugin", () => {
  it("chaque événement déclaré dans INTEGRATION_EVENT_NAMES possède un handler sur discordIntegrationPlugin (plus de onTournamentCreated mort)", () => {
    expect(INTEGRATION_EVENT_NAMES).not.toContain("onTournamentCreated");
    for (const eventName of INTEGRATION_EVENT_NAMES) {
      expect(typeof discordIntegrationPlugin[eventName], `handler manquant pour ${eventName}`).toBe("function");
    }
  });
});

describe("INT-04 (#102): handlers DiscordIntegrationPlugin", () => {
  it("onTeamRegistered: annonce l'inscription Web dans registration_channel_id et applique la présence uniquement si checkin DISABLED", async () => {
    const regChannel = makeTextChannel("ch-reg");
    const client = { channels: { fetch: vi.fn(async (id: string) => (id === "ch-reg" ? regChannel : null)) } };

    const warnings = await IntegrationBus.emit("onTeamRegistered", {
      organizationId: ORG_ID,
      tournamentId: T_ID,
      teamId: TEAM_1,
      discordClient: client as never,
    });

    expect(warnings).toEqual([]);
    expect(regChannel.send).toHaveBeenCalledTimes(1);
    expect(presence.applyPresence).not.toHaveBeenCalled();

    // Check-in désactivé ➜ présence appliquée immédiatement pour un vrai capitaine Discord
    db.current!.tables.tournaments![0]!.checkin_mode = "DISABLED";
    await IntegrationBus.emit("onTeamRegistered", {
      organizationId: ORG_ID,
      tournamentId: T_ID,
      teamId: TEAM_1,
      discordClient: client as never,
    });
    expect(presence.applyPresence).toHaveBeenCalledTimes(1);
  });

  it("SEC-01: onTeamRegistered refuse de publier dans un salon appartenant à un autre serveur", async () => {
    const foreignChannel = makeTextChannel("ch-reg", OTHER_GUILD_ID);
    const client = { channels: { fetch: vi.fn(async () => foreignChannel) } };

    const warnings = await IntegrationBus.emit("onTeamRegistered", {
      organizationId: ORG_ID,
      tournamentId: T_ID,
      teamId: TEAM_1,
      discordClient: client as never,
    });

    expect(warnings).toEqual([{ provider: "DISCORD", code: "INTEGRATION_FAILED" }]);
    expect(foreignChannel.send).not.toHaveBeenCalled();
  });

  it("onCheckinCompleted: applique la présence Discord sur check-in Web et ignore les capitaines synthétiques", async () => {
    const client = { channels: { fetch: vi.fn() } };
    const warnings = await IntegrationBus.emit("onCheckinCompleted", {
      organizationId: ORG_ID,
      tournamentId: T_ID,
      teamId: TEAM_1,
      discordClient: client as never,
    });

    expect(warnings).toEqual([]);
    expect(presence.applyPresence).toHaveBeenCalledWith(
      client,
      expect.objectContaining({ id: TEAM_1, tournament_id: T_ID, name: "Alpha", captain_discord_id: "123456789012345678" }),
    );

    vi.clearAllMocks();
    db.current!.tables.teams![0]!.captain_discord_id = "000000123456789012";
    await IntegrationBus.emit("onCheckinCompleted", {
      organizationId: ORG_ID,
      tournamentId: T_ID,
      teamId: TEAM_1,
      discordClient: client as never,
    });
    expect(presence.applyPresence).not.toHaveBeenCalled();
  });

  it("onCheckinOpened & onCheckinClosed: SchedulerService émet sur le bus et publie/édite l'embed de check-in", async () => {
    const checkinChannel = makeTextChannel("ch-checkin");
    const client = { channels: { fetch: vi.fn(async (id: string) => (id === "ch-checkin" ? checkinChannel : null)) } };
    Reflect.set(SchedulerService, "client", client);

    await Reflect.get(SchedulerService, "handleOpenCheckin").call(SchedulerService, T_ID);
    expect(checkinChannel.send).toHaveBeenCalledTimes(1);
    expect(db.current?.tables.tournaments?.[0]?.checkin_message_id).toBe("sent-ch-checkin");

    await SchedulerService.handleCloseCheckin(T_ID);
    expect(checkinChannel._edit).toHaveBeenCalledWith(expect.objectContaining({ components: [] }));
  });

  it("DISC-18 (#102): onMatchCompleted annonce un score Web dans le salon de phase et un forfait dans le salon de groupe", async () => {
    const phaseChannel = makeTextChannel("ch-phase");
    const groupChannel = makeTextChannel("ch-group");
    const client = {
      channels: {
        fetch: vi.fn(async (id: string) => (id === "ch-phase" ? phaseChannel : id === "ch-group" ? groupChannel : null)),
      },
    };

    const webWarnings = await IntegrationBus.emit("onMatchCompleted", {
      organizationId: ORG_ID,
      phaseId: PHASE_ID,
      matchId: MATCH_1,
      discordClient: client as never,
      data: { source: "WEB_CAPTAIN", status: "COMPLETED", team1_score: 2, team2_score: 1 },
    });
    expect(webWarnings).toEqual([]);
    expect(phaseChannel.send).toHaveBeenCalledTimes(1);
    const webEmbed = (phaseChannel.send.mock.calls[0]?.[0] as { embeds: { data: { title?: string; description?: string } }[] }).embeds[0]?.data;
    expect(webEmbed?.description).toContain("Alpha");
    expect(webEmbed?.description).toContain("Bravo");
    expect(webEmbed?.description).toContain("2");
    expect(webEmbed?.description).toContain("1");

    const ffWarnings = await IntegrationBus.emit("onMatchCompleted", {
      organizationId: ORG_ID,
      phaseId: PHASE_ID,
      matchId: MATCH_GRP,
      discordClient: client as never,
      data: { source: "TO_FORCE", status: "FF", team1_score: 3, team2_score: 0 },
    });
    expect(ffWarnings).toEqual([]);
    expect(groupChannel.send).toHaveBeenCalledTimes(1);
    const ffEmbed = (groupChannel.send.mock.calls[0]?.[0] as { embeds: { data: { title?: string } }[] }).embeds[0]?.data;
    expect(ffEmbed?.title).toContain("Forfait");
  });

  it("DISC-18: onMatchCompleted n'envoie pas de doublon si source === 'DISCORD' et refuse un salon hors serveur", async () => {
    const phaseChannel = makeTextChannel("ch-phase");
    const foreignChannel = makeTextChannel("ch-phase", OTHER_GUILD_ID);
    const client = { channels: { fetch: vi.fn(async () => phaseChannel) } };

    await IntegrationBus.emit("onMatchCompleted", {
      organizationId: ORG_ID,
      phaseId: PHASE_ID,
      matchId: MATCH_1,
      discordClient: client as never,
      data: { source: "DISCORD", status: "COMPLETED", team1_score: 2, team2_score: 1 },
    });
    expect(phaseChannel.send).not.toHaveBeenCalled();

    const foreignClient = { channels: { fetch: vi.fn(async () => foreignChannel) } };
    const warnings = await IntegrationBus.emit("onMatchCompleted", {
      organizationId: ORG_ID,
      phaseId: PHASE_ID,
      matchId: MATCH_1,
      discordClient: foreignClient as never,
      data: { source: "TO_FORCE", status: "COMPLETED", team1_score: 2, team2_score: 1 },
    });
    expect(warnings).toEqual([{ provider: "DISCORD", code: "INTEGRATION_FAILED" }]);
    expect(foreignChannel.send).not.toHaveBeenCalled();
  });

  it("SEC-26: aucun handler n'est invoqué quand l'intégration Discord est désactivée", async () => {
    db.current!.tables.organization_integrations![0]!.enabled = false;
    const fetch = vi.fn();
    const client = { channels: { fetch } };

    await IntegrationBus.emit("onTeamRegistered", { organizationId: ORG_ID, tournamentId: T_ID, teamId: TEAM_1, discordClient: client as never });
    await IntegrationBus.emit("onCheckinCompleted", { organizationId: ORG_ID, tournamentId: T_ID, teamId: TEAM_1, discordClient: client as never });
    await IntegrationBus.emit("onMatchCompleted", {
      organizationId: ORG_ID,
      phaseId: PHASE_ID,
      matchId: MATCH_1,
      discordClient: client as never,
      data: { source: "WEB_CAPTAIN", status: "COMPLETED", team1_score: 2, team2_score: 1 },
    });

    expect(fetch).not.toHaveBeenCalled();
    expect(presence.applyPresence).not.toHaveBeenCalled();
  });

  it("AUD-SEC-02: refuse en fail-closed un salon sans guildId (ex. DMChannel) sur inscription, check-in et score", async () => {
    const dmChannel = {
      id: "ch-dm",
      isTextBased: () => true,
      send: vi.fn(async () => ({ id: "sent-dm" })),
      messages: { fetch: vi.fn(async () => ({ id: "msg-dm", edit: vi.fn() })) },
    };
    const client = { channels: { fetch: vi.fn(async () => dmChannel) } };

    const regWarnings = await IntegrationBus.emit("onTeamRegistered", {
      organizationId: ORG_ID,
      tournamentId: T_ID,
      teamId: TEAM_1,
      discordClient: client as never,
    });
    expect(regWarnings).toEqual([{ provider: "DISCORD", code: "INTEGRATION_FAILED" }]);

    const openWarnings = await IntegrationBus.emit("onCheckinOpened", {
      organizationId: ORG_ID,
      tournamentId: T_ID,
      discordClient: client as never,
    });
    expect(openWarnings).toEqual([{ provider: "DISCORD", code: "INTEGRATION_FAILED" }]);

    db.current!.tables.tournaments![0]!.checkin_message_id = "msg-dm";
    const closeWarnings = await IntegrationBus.emit("onCheckinClosed", {
      organizationId: ORG_ID,
      tournamentId: T_ID,
      discordClient: client as never,
    });
    expect(closeWarnings).toEqual([{ provider: "DISCORD", code: "INTEGRATION_FAILED" }]);

    const matchWarnings = await IntegrationBus.emit("onMatchCompleted", {
      organizationId: ORG_ID,
      phaseId: PHASE_ID,
      matchId: MATCH_1,
      discordClient: client as never,
      data: { source: "WEB_CAPTAIN", status: "COMPLETED", team1_score: 2, team2_score: 1 },
    });
    expect(matchWarnings).toEqual([{ provider: "DISCORD", code: "INTEGRATION_FAILED" }]);

    expect(dmChannel.send).not.toHaveBeenCalled();
  });

  it("AUD-ARC-01: onTeamRegistered et onCheckinCompleted n'envoient aucun doublon si source === 'DISCORD' et WEB_STAFF utilise le titre arbitrage TO", async () => {
    const regChannel = makeTextChannel("ch-reg");
    const phaseChannel = makeTextChannel("ch-phase");
    const client = {
      channels: {
        fetch: vi.fn(async (id: string) => (id === "ch-reg" ? regChannel : id === "ch-phase" ? phaseChannel : null)),
      },
    };

    await IntegrationBus.emit("onTeamRegistered", {
      organizationId: ORG_ID,
      tournamentId: T_ID,
      teamId: TEAM_1,
      discordClient: client as never,
      data: { source: "DISCORD" },
    });
    await IntegrationBus.emit("onCheckinCompleted", {
      organizationId: ORG_ID,
      tournamentId: T_ID,
      teamId: TEAM_1,
      discordClient: client as never,
      data: { source: "DISCORD" },
    });
    expect(regChannel.send).not.toHaveBeenCalled();
    expect(presence.applyPresence).not.toHaveBeenCalled();

    const staffWarnings = await IntegrationBus.emit("onMatchCompleted", {
      organizationId: ORG_ID,
      phaseId: PHASE_ID,
      matchId: MATCH_1,
      discordClient: client as never,
      data: { source: "WEB_STAFF", status: "COMPLETED", team1_score: 2, team2_score: 1 },
    });
    expect(staffWarnings).toEqual([]);
    const staffEmbed = (phaseChannel.send.mock.calls[0]?.[0] as { embeds: { data: { title?: string } }[] }).embeds[0]?.data;
    expect(staffEmbed?.title).toContain("arbitré");
  });

  it("DISC-20: désactiver chaque module Discord coupe uniquement l'effet correspondant", async () => {
    const regChannel = makeTextChannel("ch-reg");
    const checkinChannel = makeTextChannel("ch-checkin");
    const phaseChannel = makeTextChannel("ch-phase");
    const annChannel = makeTextChannel("ch-ann");
    const guildChannelsCreate = vi.fn();
    const guild = {
      id: GUILD_ID,
      roles: { everyone: { id: "everyone" } },
      channels: {
        create: guildChannelsCreate,
        fetch: vi.fn(async () => null),
        cache: new Map(),
      },
      members: { fetch: vi.fn(async () => ({ id: "123" })) },
    };
    const client = {
      channels: {
        fetch: vi.fn(async (id: string) => {
          if (id === "ch-reg") return regChannel;
          if (id === "ch-checkin") return checkinChannel;
          if (id === "ch-phase") return phaseChannel;
          if (id === "ch-ann") return annChannel;
          return null;
        }),
      },
      guilds: { cache: new Map([[GUILD_ID, guild]]), fetch: vi.fn(async () => guild) },
    };

    db.current!.tables.tournaments![0]!.discord_config = {
      registration_channel_id: "ch-reg",
      checkin_channel_id: "ch-checkin",
      announcement_channel_id: "ch-ann",
      captain_role_id: "role-cap",
      modules: {
        announce_registration_open: false,
        announce_team_registered: false,
        announce_checkin: false,
        announce_match_results: false,
        announce_tournament_end: false,
        auto_create_channels: false,
        assign_captain_role: false,
        rename_captain_nickname: false,
      },
    };
    db.current!.tables.tournaments![0]!.checkin_message_id = "msg-1";

    await IntegrationBus.emit("onRegistrationOpened", { organizationId: ORG_ID, tournamentId: T_ID, discordClient: client as never });
    await IntegrationBus.emit("onTeamRegistered", { organizationId: ORG_ID, tournamentId: T_ID, teamId: TEAM_1, discordClient: client as never });
    await IntegrationBus.emit("onCheckinOpened", { organizationId: ORG_ID, tournamentId: T_ID, discordClient: client as never });
    await IntegrationBus.emit("onCheckinClosed", { organizationId: ORG_ID, tournamentId: T_ID, discordClient: client as never });
    await IntegrationBus.emit("onTournamentLaunched", { organizationId: ORG_ID, tournamentId: T_ID, discordClient: client as never });
    await IntegrationBus.emit("onMatchCompleted", {
      organizationId: ORG_ID,
      phaseId: PHASE_ID,
      matchId: MATCH_1,
      discordClient: client as never,
      data: { source: "WEB_CAPTAIN", status: "COMPLETED", team1_score: 2, team2_score: 1 },
    });
    await IntegrationBus.emit("onTournamentCompleted", { organizationId: ORG_ID, tournamentId: T_ID, discordClient: client as never });

    expect(regChannel.send).not.toHaveBeenCalled();
    expect(checkinChannel.send).not.toHaveBeenCalled();
    expect(phaseChannel.send).not.toHaveBeenCalled();
    expect(annChannel.send).not.toHaveBeenCalled();
    expect(guildChannelsCreate).not.toHaveBeenCalled();
  });

  it("DISC-19 / DISC-21: applique les templates personnalisés avec anti-mention et publie le podium de fin idempotent", async () => {
    const regChannel = makeTextChannel("ch-reg");
    const phaseChannel = makeTextChannel("ch-phase");
    const annChannel = makeTextChannel("ch-ann");
    const client = {
      channels: {
        fetch: vi.fn(async (id: string) => {
          if (id === "ch-reg") return regChannel;
          if (id === "ch-phase") return phaseChannel;
          if (id === "ch-ann") return annChannel;
          return null;
        }),
      },
      guilds: { cache: new Map(), fetch: vi.fn(async () => null) },
    };

    db.current!.tables.teams![0]!.name = "Alpha @everyone";
    db.current!.tables.tournaments![0]!.discord_config = {
      registration_channel_id: "ch-reg",
      announcement_channel_id: "ch-ann",
      captain_role_id: "role-cap",
      templates: {
        team_registered: "Bienvenue {teamName} (#{teamCount}) sur {tournamentName}\n{roster}",
        match_result: "[{phaseName}] {team1} {score1}-{score2} {team2} (Gagnant: {winner})",
        tournament_end: "Clôture {tournamentName} ! Vainqueur : {winner}\n{podium}",
      },
    };

    const w1 = await IntegrationBus.emit("onTeamRegistered", {
      organizationId: ORG_ID,
      tournamentId: T_ID,
      teamId: TEAM_1,
      discordClient: client as never,
    });
    expect(w1).toEqual([]);
    const regPayload = regChannel.send.mock.calls[0]?.[0] as {
      allowedMentions?: { parse?: string[] };
      embeds: { description?: string }[];
    };
    expect(regPayload.allowedMentions).toEqual({ parse: [] });
    expect(regPayload.embeds[0]?.description).toContain("(#2)");
    expect(regPayload.embeds[0]?.description).not.toMatch(/@everyone/i);

    const w2 = await IntegrationBus.emit("onMatchCompleted", {
      organizationId: ORG_ID,
      phaseId: PHASE_ID,
      matchId: MATCH_1,
      discordClient: client as never,
      data: { source: "WEB_CAPTAIN", status: "COMPLETED", team1_score: 2, team2_score: 1 },
    });
    expect(w2).toEqual([]);
    const matchPayload = phaseChannel.send.mock.calls[0]?.[0] as {
      allowedMentions?: { parse?: string[] };
      embeds: { data?: { description?: string } }[];
    };
    expect(matchPayload.allowedMentions).toEqual({ parse: [] });
    expect(matchPayload.embeds[0]?.data?.description).toContain("[Top 8]");
    expect(matchPayload.embeds[0]?.data?.description).toContain("2-1");
    expect(matchPayload.embeds[0]?.data?.description).not.toMatch(/@everyone/i);

    const w3 = await IntegrationBus.emit("onTournamentCompleted", {
      organizationId: ORG_ID,
      tournamentId: T_ID,
      discordClient: client as never,
    });
    expect(w3).toEqual([]);
    expect(annChannel.send).toHaveBeenCalledTimes(1);
    const endPayload = annChannel.send.mock.calls[0]?.[0] as {
      allowedMentions?: { parse?: string[] };
      embeds: { data?: { description?: string } }[];
    };
    expect(endPayload.allowedMentions).toEqual({ parse: [] });
    expect(endPayload.embeds[0]?.data?.description).toContain("Autumn Cup");
    expect(endPayload.embeds[0]?.data?.description).not.toMatch(/@everyone/i);

    // Idempotence sur rejeu : end_announcement_message_id empêche un second envoi
    const w4 = await IntegrationBus.emit("onTournamentCompleted", {
      organizationId: ORG_ID,
      tournamentId: T_ID,
      discordClient: client as never,
    });
    expect(w4).toEqual([]);
    expect(annChannel.send).toHaveBeenCalledTimes(1);
  });

  it("DISC-21 (AUD-ARC-01): résout correctement le podium Double Elim (y compris LB round 22 > GF round 21) et ne couronne jamais une demi-finale", async () => {
    const TEAM_3 = "00000000-0000-0000-0000-0000000002a3";
    const annChannel = makeTextChannel("ch-ann");
    const client = {
      channels: { fetch: vi.fn(async (id: string) => (id === "ch-ann" ? annChannel : null)) },
      guilds: { cache: new Map(), fetch: vi.fn(async () => null) },
    };

    db.current!.tables.teams!.push({
      id: TEAM_3,
      tournament_id: T_ID,
      name: "Charlie",
      captain_discord_id: "345678901234567890",
      is_checked_in: true,
    });
    db.current!.tables.phases = [
      { id: PHASE_ID, tournament_id: T_ID, name: "Playoffs", format: "DOUBLE_ELIM", phase_order: 2, settings: {} },
    ];
    db.current!.tables.tournaments![0]!.discord_config = {
      announcement_channel_id: "ch-ann",
      templates: { tournament_end: "{winner} | {podium}" },
    };

    // 1. Grande Finale encore PENDING alors que la LB Finale (round 22) est terminée ➜ aucun faux vainqueur
    db.current!.tables.matches = [
      {
        id: "m-gf",
        phase_id: PHASE_ID,
        round_number: 21,
        match_number: 200,
        team1_id: TEAM_1,
        team2_id: TEAM_2,
        team1_score: 0,
        team2_score: 0,
        status: "PENDING",
        next_match_winner_id: null,
        next_match_loser_id: null,
      },
      {
        id: "m-lb-final",
        phase_id: PHASE_ID,
        round_number: 22,
        match_number: 199,
        team1_id: TEAM_2,
        team2_id: TEAM_3,
        team1_score: 3,
        team2_score: 1,
        status: "COMPLETED",
        next_match_winner_id: "m-gf",
        next_match_loser_id: null,
      },
    ];

    const wPending = await IntegrationBus.emit("onTournamentCompleted", {
      organizationId: ORG_ID,
      tournamentId: T_ID,
      discordClient: client as never,
    });
    expect(wPending).toEqual([]);
    const pendingDesc = (annChannel.send.mock.calls[0]?.[0] as { embeds: { data?: { description?: string } }[] }).embeds[0]?.data?.description;
    expect(pendingDesc).toBe(" | ");

    // 2. Grande Finale terminée (Alpha bat Bravo 3-2) ➜ #1 Alpha, #2 Bravo, #3 Charlie (perdant LB Final round 22)
    db.current!.tables.tournaments![0]!.discord_config = {
      announcement_channel_id: "ch-ann",
      templates: { tournament_end: "{winner} | {podium}" },
    };
    db.current!.tables.matches[0]!.team1_score = 3;
    db.current!.tables.matches[0]!.team2_score = 2;
    db.current!.tables.matches[0]!.status = "COMPLETED";

    const wDone = await IntegrationBus.emit("onTournamentCompleted", {
      organizationId: ORG_ID,
      tournamentId: T_ID,
      discordClient: client as never,
    });
    expect(wDone).toEqual([]);
    const finalDesc = (annChannel.send.mock.calls[1]?.[0] as { embeds: { data?: { description?: string } }[] }).embeds[0]?.data?.description ?? "";
    expect(finalDesc.startsWith("Alpha |")).toBe(true);
    expect(finalDesc).toContain("#1** — Alpha");
    expect(finalDesc).toContain("#2** — Bravo");
    expect(finalDesc).toContain("#3** — Charlie");
  });

  it("DISC-21 (AUD-ARC-01): utilise computeStandings/compareStandingsExtended en SWISS et n'agrège pas un ROUND_ROBIN multi-poules", async () => {
    const TEAM_3 = "00000000-0000-0000-0000-0000000002a3";
    const annChannel = makeTextChannel("ch-ann");
    const client = {
      channels: { fetch: vi.fn(async (id: string) => (id === "ch-ann" ? annChannel : null)) },
      guilds: { cache: new Map(), fetch: vi.fn(async () => null) },
    };

    db.current!.tables.teams!.push({
      id: TEAM_3,
      tournament_id: T_ID,
      name: "Charlie",
      captain_discord_id: "345678901234567890",
      is_checked_in: true,
    });

    // SWISS : Alpha et Bravo à égalité de points (1V-1D), départagés par différentiel (+2 vs 0)
    db.current!.tables.phases = [
      { id: PHASE_ID, tournament_id: T_ID, name: "Swiss", format: "SWISS", phase_order: 1, settings: {} },
    ];
    db.current!.tables.phase_teams = [
      { phase_id: PHASE_ID, team_id: TEAM_1, group_id: null, points: 3, wins: 1 },
      { phase_id: PHASE_ID, team_id: TEAM_2, group_id: null, points: 3, wins: 1 },
      { phase_id: PHASE_ID, team_id: TEAM_3, group_id: null, points: 0, wins: 0 },
    ];
    db.current!.tables.matches = [
      { id: "s1", phase_id: PHASE_ID, team1_id: TEAM_1, team2_id: TEAM_3, team1_score: 3, team2_score: 0, status: "COMPLETED" },
      { id: "s2", phase_id: PHASE_ID, team1_id: TEAM_2, team2_id: TEAM_3, team1_score: 2, team2_score: 1, status: "COMPLETED" },
    ];
    db.current!.tables.tournaments![0]!.discord_config = {
      announcement_channel_id: "ch-ann",
      templates: { tournament_end: "{winner} | {podium}" },
    };

    await IntegrationBus.emit("onTournamentCompleted", {
      organizationId: ORG_ID,
      tournamentId: T_ID,
      discordClient: client as never,
    });
    const swissDesc = (annChannel.send.mock.calls[0]?.[0] as { embeds: { data?: { description?: string } }[] }).embeds[0]?.data?.description ?? "";
    expect(swissDesc.startsWith("Alpha |")).toBe(true);
    expect(swissDesc).toContain("#2** — Bravo");
    expect(swissDesc).toContain("#3** — Charlie");

    // ROUND_ROBIN multi-poules ➜ pas de podium global artificiel
    db.current!.tables.phases = [
      { id: PHASE_ID, tournament_id: T_ID, name: "Poules", format: "ROUND_ROBIN", phase_order: 1, settings: {} },
    ];
    db.current!.tables.phase_teams = [
      { phase_id: PHASE_ID, team_id: TEAM_1, group_id: "grp-a", points: 6, wins: 2 },
      { phase_id: PHASE_ID, team_id: TEAM_2, group_id: "grp-b", points: 6, wins: 2 },
    ];
    db.current!.tables.tournaments![0]!.discord_config = {
      announcement_channel_id: "ch-ann",
      templates: { tournament_end: "{winner} | {podium}" },
    };

    await IntegrationBus.emit("onTournamentCompleted", {
      organizationId: ORG_ID,
      tournamentId: T_ID,
      discordClient: client as never,
    });
    const rrDesc = (annChannel.send.mock.calls[1]?.[0] as { embeds: { data?: { description?: string } }[] }).embeds[0]?.data?.description;
    expect(rrDesc).toBe(" | ");
  });

  it("AUD-ARC-02: une panne sur announceTournamentCompleted n'empêche pas deleteDiscordCategory de supprimer la catégorie", async () => {
    const childDelete = vi.fn(async () => undefined);
    const categoryDelete = vi.fn(async () => undefined);
    const category = {
      type: 4, // ChannelType.GuildCategory
      children: { cache: new Map([["child-1", { delete: childDelete }]]) },
      delete: categoryDelete,
    };
    const guild = {
      id: GUILD_ID,
      channels: { fetch: vi.fn(async () => category) },
    };
    const client = {
      channels: { fetch: vi.fn(async () => null) }, // salon d'annonce introuvable -> throw
      guilds: { cache: new Map([[GUILD_ID, guild]]), fetch: vi.fn(async () => guild) },
    };

    db.current!.tables.tournaments![0]!.discord_config = {
      announcement_channel_id: "ch-missing",
      category_id: "cat-1",
    };

    const warnings = await IntegrationBus.emit("onTournamentCompleted", {
      organizationId: ORG_ID,
      tournamentId: T_ID,
      discordClient: client as never,
    });

    expect(childDelete).toHaveBeenCalledTimes(1);
    expect(categoryDelete).toHaveBeenCalledTimes(1);
    expect(warnings).toEqual([{ provider: "DISCORD", code: "INTEGRATION_FAILED" }]);
  });

  it("AUD-SEC-01 / AUD-CLN-02: sendCheckinReminders ignore les capitaines synthétiques, bloque le cross-guild et découpe >100 mentions", async () => {
    const checkinChannel = makeTextChannel("ch-checkin");
    const foreignChannel = makeTextChannel("ch-foreign", OTHER_GUILD_ID);
    const client = {
      channels: {
        fetch: vi.fn(async (id: string) => {
          if (id === "ch-checkin") return checkinChannel;
          if (id === "ch-foreign") return foreignChannel;
          return null;
        }),
      },
    };

    // 1. Capitaines uniquement Web synthétiques ➜ aucun rappel vide envoyé
    db.current!.tables.teams = [
      { id: TEAM_1, tournament_id: T_ID, name: "WebTeam", captain_discord_id: "web_00000001", is_checked_in: false },
    ];
    await SchedulerService.sendCheckinReminders(T_ID, 10, client as never);
    expect(checkinChannel.send).not.toHaveBeenCalled();

    // 2. Salon appartenant à un autre serveur ➜ refusé par assertChannelInGuild
    db.current!.tables.tournaments![0]!.discord_config = { checkin_channel_id: "ch-foreign" };
    db.current!.tables.teams = [
      { id: TEAM_1, tournament_id: T_ID, name: "Alpha", captain_discord_id: "123456789012345678", is_checked_in: false },
    ];
    await SchedulerService.sendCheckinReminders(T_ID, 10, client as never);
    expect(foreignChannel.send).not.toHaveBeenCalled();

    // 3. 120 capitaines Discord non check-in ➜ découpé en paquets <= 100 utilisateurs et <= 2000 caractères
    db.current!.tables.tournaments![0]!.discord_config = { checkin_channel_id: "ch-checkin" };
    db.current!.tables.teams = Array.from({ length: 120 }, (_, i) => ({
      id: `team-${i}`,
      tournament_id: T_ID,
      name: `Team ${i}`,
      captain_discord_id: String(100000000000000000n + BigInt(i)),
      is_checked_in: false,
    }));
    await SchedulerService.sendCheckinReminders(T_ID, 10, client as never);
    expect(checkinChannel.send.mock.calls.length).toBeGreaterThanOrEqual(2);
    let totalMentioned = 0;
    for (const call of checkinChannel.send.mock.calls) {
      const payload = call[0] as { content: string; allowedMentions: { parse: string[]; users: string[] } };
      expect(payload.content.length).toBeLessThanOrEqual(2000);
      expect(payload.allowedMentions.parse).toEqual([]);
      expect(payload.allowedMentions.users.length).toBeLessThanOrEqual(100);
      totalMentioned += payload.allowedMentions.users.length;
    }
    expect(totalMentioned).toBe(120);
  });

  it("AUD-CLN-03: tronque les descriptions d'embed dépassant 4096 caractères après rendu du template", async () => {
    const regChannel = makeTextChannel("ch-reg");
    const client = {
      channels: { fetch: vi.fn(async () => regChannel) },
    };
    db.current!.tables.tournaments![0]!.description = "A".repeat(4500);
    db.current!.tables.tournaments![0]!.discord_config = {
      registration_channel_id: "ch-reg",
      templates: { registration_open: "Intro {tournamentName}\n{description}" },
    };

    const warnings = await IntegrationBus.emit("onRegistrationOpened", {
      organizationId: ORG_ID,
      tournamentId: T_ID,
      discordClient: client as never,
    });
    expect(warnings).toEqual([]);
    const sent = regChannel.send.mock.calls[0]?.[0] as { embeds: { description: string }[] };
    expect(sent.embeds[0]?.description.length).toBeLessThanOrEqual(4096);
  });
});



