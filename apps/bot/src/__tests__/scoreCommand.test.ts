import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import { FakeSupabase } from "./helpers/fakeSupabase";

const db = vi.hoisted(() => ({ current: null as FakeSupabase | null }));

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

vi.mock("../utils/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("../services/LeaderboardService", () => ({
  LeaderboardService: {
    calculateGroupStandings: vi.fn().mockResolvedValue(undefined),
    calculateSwissStandings: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("../services/LifecycleService", () => ({
  LifecycleService: { syncPhaseChannels: vi.fn().mockResolvedValue(undefined) },
}));

import { execute as executeScore } from "../commands/score";
import { ScoreService } from "../services/ScoreService";
import { logger } from "../utils/logger";

const ORG_A = "00000000-0000-0000-0000-0000000000a1";
const ORG_B = "00000000-0000-0000-0000-0000000000b2";
const GUILD_A = "111111111111111111";
const GUILD_B = "222222222222222222";
const CAPTAIN_1 = "captain-1";
const CAPTAIN_2 = "captain-2";

interface SeedOptions {
  discordEnabledA?: boolean;
  languageA?: "fr" | "en";
  extraMatchesA?: Record<string, unknown>[];
  extraTeamsA?: Record<string, unknown>[];
}

function seedMultiTenant(options: SeedOptions = {}) {
  const { discordEnabledA = true, languageA = "fr", extraMatchesA = [], extraTeamsA = [] } = options;

  db.current = new FakeSupabase({
    organizations: [
      { id: ORG_A, slug: "org-a", name: "Org A", language: languageA },
      { id: ORG_B, slug: "org-b", name: "Org B", language: "fr" },
    ],
    organization_integrations: [
      {
        id: "int-a",
        organization_id: ORG_A,
        provider: "DISCORD",
        external_id: GUILD_A,
        enabled: discordEnabledA,
        config: { to_role_id: "role-to-a" },
      },
      {
        id: "int-b",
        organization_id: ORG_B,
        provider: "DISCORD",
        external_id: GUILD_B,
        enabled: true,
        config: { to_role_id: "role-to-b" },
      },
    ],
    tournaments: [
      { id: "tour-a-active", organization_id: ORG_A, name: "Cup A Active", status: "ACTIVE", language: languageA },
      { id: "tour-a-archived", organization_id: ORG_A, name: "Cup A Archived", status: "ARCHIVED", language: languageA },
      { id: "tour-a-completed", organization_id: ORG_A, name: "Cup A Done", status: "COMPLETED", language: languageA },
      { id: "tour-a-reg", organization_id: ORG_A, name: "Cup A Reg", status: "REGISTRATION", language: languageA },
      { id: "tour-b-active", organization_id: ORG_B, name: "Cup B Active", status: "ACTIVE", language: "fr" },
    ],
    phases: [
      { id: "phase-a-active", tournament_id: "tour-a-active", name: "Main Bracket", format: "SINGLE_ELIM" },
      { id: "phase-a-archived", tournament_id: "tour-a-archived", name: "Old Bracket", format: "SINGLE_ELIM" },
      { id: "phase-a-completed", tournament_id: "tour-a-completed", name: "Done Bracket", format: "SINGLE_ELIM" },
      { id: "phase-a-reg", tournament_id: "tour-a-reg", name: "Draft Bracket", format: "SINGLE_ELIM" },
      { id: "phase-b-active", tournament_id: "tour-b-active", name: "Other Server Bracket", format: "SINGLE_ELIM" },
    ],
    teams: [
      { id: "team-a1", tournament_id: "tour-a-active", name: "Alpha A", captain_discord_id: CAPTAIN_1 },
      { id: "team-a2", tournament_id: "tour-a-active", name: "Bravo A", captain_discord_id: CAPTAIN_2 },
      { id: "team-a-arch", tournament_id: "tour-a-archived", name: "Old Alpha", captain_discord_id: CAPTAIN_1 },
      { id: "team-a-arch-opp", tournament_id: "tour-a-archived", name: "Old Bravo", captain_discord_id: CAPTAIN_2 },
      { id: "team-a-done", tournament_id: "tour-a-completed", name: "Done Alpha", captain_discord_id: CAPTAIN_1 },
      { id: "team-a-done-opp", tournament_id: "tour-a-completed", name: "Done Bravo", captain_discord_id: CAPTAIN_2 },
      { id: "team-a-reg", tournament_id: "tour-a-reg", name: "Reg Alpha", captain_discord_id: CAPTAIN_1 },
      { id: "team-a-reg-opp", tournament_id: "tour-a-reg", name: "Reg Bravo", captain_discord_id: CAPTAIN_2 },
      { id: "team-b1", tournament_id: "tour-b-active", name: "Alpha B", captain_discord_id: CAPTAIN_1 },
      { id: "team-b2", tournament_id: "tour-b-active", name: "Bravo B", captain_discord_id: CAPTAIN_2 },
      ...extraTeamsA,
    ],
    matches: [
      {
        id: "match-a-pending",
        phase_id: "phase-a-active",
        round_number: 2,
        match_number: 3,
        team1_id: "team-a1",
        team2_id: "team-a2",
        team1_score: 0,
        team2_score: 0,
        status: "PENDING",
        reported_by_team_id: null,
      },
      {
        id: "match-a-waiting",
        phase_id: "phase-a-active",
        round_number: 1,
        match_number: 1,
        team1_id: "team-a1",
        team2_id: "team-a2",
        team1_score: 2,
        team2_score: 1,
        status: "WAITING_VALIDATION",
        reported_by_team_id: "team-a1",
      },
      {
        id: "match-a-bye",
        phase_id: "phase-a-active",
        round_number: 1,
        match_number: 2,
        team1_id: "team-a1",
        team2_id: null,
        team1_score: 1,
        team2_score: 0,
        status: "PENDING",
        reported_by_team_id: null,
      },
      {
        id: "match-a-archived",
        phase_id: "phase-a-archived",
        round_number: 1,
        match_number: 1,
        team1_id: "team-a-arch",
        team2_id: "team-a-arch-opp",
        team1_score: 0,
        team2_score: 0,
        status: "PENDING",
        reported_by_team_id: null,
      },
      {
        id: "match-a-completed-tourney",
        phase_id: "phase-a-completed",
        round_number: 1,
        match_number: 1,
        team1_id: "team-a-done",
        team2_id: "team-a-done-opp",
        team1_score: 0,
        team2_score: 0,
        status: "PENDING",
        reported_by_team_id: null,
      },
      {
        id: "match-a-reg-tourney",
        phase_id: "phase-a-reg",
        round_number: 1,
        match_number: 1,
        team1_id: "team-a-reg",
        team2_id: "team-a-reg-opp",
        team1_score: 0,
        team2_score: 0,
        status: "PENDING",
        reported_by_team_id: null,
      },
      {
        id: "match-b-active",
        phase_id: "phase-b-active",
        round_number: 1,
        match_number: 1,
        team1_id: "team-b1",
        team2_id: "team-b2",
        team1_score: 0,
        team2_score: 0,
        status: "PENDING",
        reported_by_team_id: null,
      },
      ...extraMatchesA,
    ],
  });

  return db.current;
}

function makeCommandInteraction(overrides: Partial<{ guildId: string | null; userId: string; locale: string }> = {}) {
  const reply = vi.fn().mockResolvedValue(undefined);
  const interaction = {
    guildId: overrides.guildId !== undefined ? overrides.guildId : GUILD_A,
    user: { id: overrides.userId ?? CAPTAIN_1 },
    locale: overrides.locale ?? "fr",
    reply,
  } as unknown as ChatInputCommandInteraction;
  return { interaction, reply };
}

function extractSelectOptions(replyMock: ReturnType<typeof vi.fn>) {
  const payload = replyMock.mock.calls[0]?.[0] as {
    content?: string;
    ephemeral?: boolean;
    components?: Array<{ components: Array<{ options: Array<{ data: { label: string; description?: string; value: string } }> }> }>;
  };
  const select = payload?.components?.[0]?.components?.[0];
  const options = (select?.options ?? []).map((opt) => opt.data);
  return { payload, options };
}

describe("/score command — cloisonnement, perf, limites Discord & WAITING_VALIDATION (#141)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("refuse proprement l'exécution en DM (guildId = null) sans lire la base", async () => {
    const fake = seedMultiTenant();
    const { interaction, reply } = makeCommandInteraction({ guildId: null, locale: "en-US" });

    await executeScore(interaction);

    expect(reply).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true }));
    expect(String(reply.mock.calls[0]?.[0]?.content)).toMatch(/server/i);
    expect(fake.reads).toHaveLength(0);
  });

  it("SEC-26: refuse /score lorsque l'intégration Discord est désactivée ou le serveur non lié", async () => {
    const fakeDisabled = seedMultiTenant({ discordEnabledA: false });
    const { interaction: i1, reply: r1 } = makeCommandInteraction({ guildId: GUILD_A });
    await executeScore(i1);

    expect(r1).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true }));
    expect(r1.mock.calls[0]?.[0]?.components).toBeUndefined();
    expect(fakeDisabled.reads.filter((r) => r.table === "teams" || r.table === "matches")).toHaveLength(0);

    const fakeUnknown = seedMultiTenant();
    const { interaction: i2, reply: r2 } = makeCommandInteraction({ guildId: "999999999999999999" });
    await executeScore(i2);

    expect(r2).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true }));
    expect(r2.mock.calls[0]?.[0]?.components).toBeUndefined();
    expect(fakeUnknown.reads.filter((r) => r.table === "teams" || r.table === "matches")).toHaveLength(0);
  });

  it("SEC-01: ne liste que les matchs ACTIVE de l'organisation du serveur courant (jamais ceux d'un autre serveur ni archivés/terminés/BYE)", async () => {
    const fake = seedMultiTenant();
    const { interaction, reply } = makeCommandInteraction({ guildId: GUILD_A, userId: CAPTAIN_1 });

    await executeScore(interaction);

    const { payload, options } = extractSelectOptions(reply);
    expect(payload.ephemeral).toBe(true);
    expect(options.map((o) => o.value)).toEqual(["match-a-waiting", "match-a-pending"]);
    // Aucun match d'Org B, aucun match de tournoi ARCHIVED/COMPLETED/REGISTRATION, aucun BYE
    expect(options.some((o) => o.value === "match-b-active")).toBe(false);
    expect(options.some((o) => o.value === "match-a-archived")).toBe(false);
    expect(options.some((o) => o.value === "match-a-completed-tourney")).toBe(false);
    expect(options.some((o) => o.value === "match-a-reg-tourney")).toBe(false);
    expect(options.some((o) => o.value === "match-a-bye")).toBe(false);
    // Vérifie qu'il n'y a aucune requête N+1 sur teams (1 seule lecture teams pour le capitaine)
    expect(fake.reads.filter((r) => r.table === "teams")).toHaveLength(1);
  });

  it("retourne noPendingMatch sans menu quand le capitaine n'a que des matchs sur un tournoi ARCHIVED/COMPLETED", async () => {
    const fake = seedMultiTenant();
    // Retirer l'équipe du tournoi actif pour CAPTAIN_1 (ne restent que archived/completed/reg + org B)
    fake.tables.teams = (fake.tables.teams ?? []).filter((t) => t.id !== "team-a1");
    const { interaction, reply } = makeCommandInteraction({ guildId: GUILD_A, userId: CAPTAIN_1 });

    await executeScore(interaction);

    expect(reply).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true }));
    expect(reply.mock.calls[0]?.[0]?.components).toBeUndefined();
  });

  it("borne le menu déroulant à 25 options triées par ronde/numéro et tronque labels/descriptions à 100 car. sans N+1", async () => {
    const longPhaseName = "P".repeat(90);
    const longTeamName = "OpponentVeryLongName".repeat(5);
    const extraTeamsA = [
      { id: "team-a-long", tournament_id: "tour-a-active", name: longTeamName, captain_discord_id: "cap-long" },
    ];
    // 30 matchs insérés dans le désordre (rondes 1..3, match_number inversés)
    const extraMatchesA: Record<string, unknown>[] = [];
    for (let i = 30; i >= 1; i--) {
      extraMatchesA.push({
        id: `match-bulk-${i}`,
        phase_id: "phase-a-long",
        round_number: Math.ceil(i / 10),
        match_number: i,
        team1_id: i % 2 === 0 ? "team-a1" : "team-a-long",
        team2_id: i % 2 === 0 ? "team-a-long" : "team-a1",
        team1_score: 0,
        team2_score: 0,
        status: "PENDING",
        reported_by_team_id: null,
      });
    }

    const fake = seedMultiTenant({ extraMatchesA, extraTeamsA });
    fake.tables.phases?.push({
      id: "phase-a-long",
      tournament_id: "tour-a-active",
      name: longPhaseName,
      format: "SINGLE_ELIM",
    });
    // Retirer les 2 matchs de base pour ne garder que les 30 matchs bulk
    fake.tables.matches = (fake.tables.matches ?? []).filter(
      (m) => m.id !== "match-a-pending" && m.id !== "match-a-waiting",
    );

    const { interaction, reply } = makeCommandInteraction({ guildId: GUILD_A, userId: CAPTAIN_1 });
    await executeScore(interaction);

    const { payload, options } = extractSelectOptions(reply);
    expect(options).toHaveLength(25);
    expect(options[0]?.value).toBe("match-bulk-1");
    expect(options[24]?.value).toBe("match-bulk-25");
    for (const opt of options) {
      expect(opt.label.length).toBeLessThanOrEqual(100);
      expect((opt.description ?? "").length).toBeLessThanOrEqual(100);
    }
    expect(payload.content).toContain("25");
    expect(payload.content).toContain("30");
    // Toujours 0 N+1 malgré 30 matchs !
    expect(fake.reads.filter((r) => r.table === "teams")).toHaveLength(1);
  });

  it("journalise et répond une erreur éphémère en cas d'erreur Supabase", async () => {
    const fake = seedMultiTenant();
    fake.tableErrors.matches = { code: "500", message: "db down" };
    const { interaction, reply } = makeCommandInteraction({ guildId: GUILD_A, userId: CAPTAIN_1 });

    await executeScore(interaction);

    expect(logger.error).toHaveBeenCalled();
    expect(reply).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true }));
    expect(reply.mock.calls[0]?.[0]?.components).toBeUndefined();
  });
});

describe("ScoreService.handleSelectMenu — cloisonnement, showModal sans deferReply & WAITING_VALIDATION (#141)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function makeSelectInteraction(matchId: string, userId: string, guildId: string | null = GUILD_A) {
    return {
      customId: "select_match_to_score",
      values: [matchId],
      user: { id: userId },
      guildId,
      reply: vi.fn().mockResolvedValue(undefined),
      deferReply: vi.fn().mockResolvedValue(undefined),
      editReply: vi.fn().mockResolvedValue(undefined),
      showModal: vi.fn().mockResolvedValue(undefined),
    };
  }

  it("ouvre la modale directement SANS deferReply pour un match PENDING (évite InteractionAlreadyReplied)", async () => {
    seedMultiTenant();
    const interaction = makeSelectInteraction("match-a-pending", CAPTAIN_1, GUILD_A);

    await ScoreService.handleSelectMenu(interaction as unknown as StringSelectMenuInteraction);

    expect(interaction.deferReply).not.toHaveBeenCalled();
    expect(interaction.showModal).toHaveBeenCalledTimes(1);
    expect(interaction.reply).not.toHaveBeenCalled();
  });

  it("SEC-01: refuse un match appartenant à une autre organisation même si l'utilisateur en est capitaine", async () => {
    seedMultiTenant();
    const interaction = makeSelectInteraction("match-b-active", CAPTAIN_1, GUILD_A);

    await ScoreService.handleSelectMenu(interaction as unknown as StringSelectMenuInteraction);

    expect(interaction.showModal).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true }));
  });

  it("SEC-26: refuse la sélection si l'intégration Discord est désactivée", async () => {
    seedMultiTenant({ discordEnabledA: false });
    const interaction = makeSelectInteraction("match-a-pending", CAPTAIN_1, GUILD_A);

    await ScoreService.handleSelectMenu(interaction as unknown as StringSelectMenuInteraction);

    expect(interaction.showModal).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true }));
  });

  it("refuse la sélection d'un match appartenant à un tournoi ARCHIVED ou COMPLETED", async () => {
    seedMultiTenant();
    const interaction = makeSelectInteraction("match-a-archived", CAPTAIN_1, GUILD_A);

    await ScoreService.handleSelectMenu(interaction as unknown as StringSelectMenuInteraction);

    expect(interaction.showModal).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true }));
  });

  it("WAITING_VALIDATION (adversaire): affiche l'embed + boutons Valider/Contester en éphémère sans modale", async () => {
    seedMultiTenant();
    // match-a-waiting a été déclaré par team-a1 (CAPTAIN_1) => CAPTAIN_2 (team-a2) doit confirmer/contester
    const interaction = makeSelectInteraction("match-a-waiting", CAPTAIN_2, GUILD_A);

    await ScoreService.handleSelectMenu(interaction as unknown as StringSelectMenuInteraction);

    expect(interaction.deferReply).not.toHaveBeenCalled();
    expect(interaction.showModal).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledTimes(1);

    const payload = interaction.reply.mock.calls[0]?.[0] as {
      ephemeral?: boolean;
      embeds?: unknown[];
      components?: Array<{ components: Array<{ data: { custom_id: string } }> }>;
    };
    expect(payload.ephemeral).toBe(true);
    expect(payload.embeds).toHaveLength(1);
    const buttonIds = (payload.components?.[0]?.components ?? []).map((b) => b.data.custom_id);
    expect(buttonIds).toEqual([
      "btn_score_val_match-a-waiting_team-a2",
      "btn_score_deny_match-a-waiting_team-a2",
    ]);
  });

  it("WAITING_VALIDATION (rapporteur): indique l'attente de validation adverse sans boutons ni modale", async () => {
    seedMultiTenant();
    const interaction = makeSelectInteraction("match-a-waiting", CAPTAIN_1, GUILD_A);

    await ScoreService.handleSelectMenu(interaction as unknown as StringSelectMenuInteraction);

    expect(interaction.deferReply).not.toHaveBeenCalled();
    expect(interaction.showModal).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledTimes(1);
    const payload = interaction.reply.mock.calls[0]?.[0] as { ephemeral?: boolean; content?: string; components?: unknown[] };
    expect(payload.ephemeral).toBe(true);
    expect(payload.components).toBeUndefined();
    expect(payload.content).toContain("Alpha A");
    expect(payload.content).toContain("Bravo A");
  });

  it("WAITING_VALIDATION (reported_by_team_id absent): refuse proprement et log un avertissement", async () => {
    const fake = seedMultiTenant();
    const waiting = fake.tables.matches?.find((m) => m.id === "match-a-waiting");
    if (waiting) waiting.reported_by_team_id = null;

    const interaction = makeSelectInteraction("match-a-waiting", CAPTAIN_2, GUILD_A);
    await ScoreService.handleSelectMenu(interaction as unknown as StringSelectMenuInteraction);

    expect(logger.warn).toHaveBeenCalled();
    expect(interaction.showModal).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true }));
    expect(interaction.reply.mock.calls[0]?.[0]?.components).toBeUndefined();
  });

  it("SCR-02/SCR-03: match passé COMPLETED entre /score et la sélection ➜ refus propre sans modale", async () => {
    const fake = seedMultiTenant();
    const pending = fake.tables.matches?.find((m) => m.id === "match-a-pending");
    if (pending) pending.status = "COMPLETED";

    const interaction = makeSelectInteraction("match-a-pending", CAPTAIN_1, GUILD_A);
    await ScoreService.handleSelectMenu(interaction as unknown as StringSelectMenuInteraction);

    expect(interaction.showModal).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true }));
  });

  it("contestation depuis un message éphémère (/score) publie aussi l'alerte @TO dans le salon", async () => {
    const fake = seedMultiTenant();
    const channelSend = vi.fn().mockResolvedValue(undefined);
    const interaction = {
      customId: "btn_score_deny_match-a-waiting_team-a2",
      user: { id: CAPTAIN_2 },
      guildId: GUILD_A,
      deferUpdate: vi.fn().mockResolvedValue(undefined),
      editReply: vi.fn().mockResolvedValue(undefined),
      followUp: vi.fn().mockResolvedValue(undefined),
      message: {
        flags: { has: (flag: number) => flag === MessageFlags.Ephemeral },
        embeds: [{ title: "⏳ Score en attente de validation", description: "Alpha A 2 - 1 Bravo A" }],
      },
      channel: { send: channelSend },
      client: {},
    };

    await ScoreService.handleButton(interaction as unknown as ButtonInteraction);

    expect(fake.tables.matches?.find((m) => m.id === "match-a-waiting")?.status).toBe("CONTESTED");
    expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({ components: [] }));
    expect(channelSend).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining("<@&role-to-a>"),
      }),
    );
  });

  it("SCR-03 concurrence modale: refuse une soumission concurrente si le match a déjà changé de statut", async () => {
    const fake = seedMultiTenant();
    // Stale read voit encore PENDING, mais en base le match est déjà COMPLETED
    fake.staleReads.matches = fake.tables.matches?.map((m) => ({ ...m })) ?? [];
    const target = fake.tables.matches?.find((m) => m.id === "match-a-pending");
    if (target) target.status = "COMPLETED";

    const channelSend = vi.fn().mockResolvedValue(undefined);
    const interaction = {
      customId: "modal_score_match-a-pending_team-a1",
      user: { id: CAPTAIN_1 },
      guildId: GUILD_A,
      fields: { getTextInputValue: (id: string) => (id === "my_score" ? "2" : "0") },
      reply: vi.fn().mockResolvedValue(undefined),
      deferReply: vi.fn().mockResolvedValue(undefined),
      editReply: vi.fn().mockResolvedValue(undefined),
      deleteReply: vi.fn().mockResolvedValue(undefined),
      channel: { send: channelSend },
    };

    await ScoreService.handleModalSubmit(interaction as unknown as ModalSubmitInteraction);

    expect(fake.tables.matches?.find((m) => m.id === "match-a-pending")?.status).toBe("COMPLETED");
    expect(channelSend).not.toHaveBeenCalled();
    expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.any(String) }));
  });
});
