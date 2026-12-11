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
import { PhaseAdvancementService } from "../services/PhaseAdvancementService";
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

  it("AUD-UX-01: borne le nom de phase avant assemblage pour préserver le nom de l'adversaire sans couper les emojis", async () => {
    const emojiTeamName = "🏆🔥SquidSquad🏆🔥".repeat(4);
    const fake = seedMultiTenant({
      extraTeamsA: [
        { id: "team-a-emoji", tournament_id: "tour-a-active", name: emojiTeamName, captain_discord_id: "cap-emoji" },
      ],
      extraMatchesA: [
        {
          id: "match-a-emoji",
          phase_id: "phase-a-very-long",
          round_number: 1,
          match_number: 99,
          team1_id: "team-a1",
          team2_id: "team-a-emoji",
          team1_score: 0,
          team2_score: 0,
          status: "PENDING",
          reported_by_team_id: null,
        },
      ],
    });
    fake.tables.phases?.push({
      id: "phase-a-very-long",
      tournament_id: "tour-a-active",
      name: "P".repeat(90),
      format: "SINGLE_ELIM",
    });

    const { interaction, reply } = makeCommandInteraction({ guildId: GUILD_A, userId: CAPTAIN_1 });
    await executeScore(interaction);

    const { options } = extractSelectOptions(reply);
    const emojiOption = options.find((o) => o.value === "match-a-emoji");
    expect(emojiOption).toBeDefined();
    expect(emojiOption!.label.length).toBeLessThanOrEqual(100);
    // Le nom de l'adversaire reste visible malgré une phase de 90 caractères
    expect(emojiOption!.label).toContain("SquidSquad");
    // Aucun surrogate orphelin (UTF-16 valide)
    expect(emojiOption!.label.isWellFormed()).toBe(true);
  });

  it("AUD-PRF-01 / AUD-PRF-02: handleSelectMenu résout le serveur et le match en 2 requêtes jointes (zéro getPhaseLanguage, zéro fuite de langue cross-org)", async () => {
    const fake = seedMultiTenant({ languageA: "fr" });
    // Tournoi d'Org B configuré en anglais : un probe depuis Guild A (fr) doit répondre en français.
    const tourB = fake.tables.tournaments?.find((t) => t.id === "tour-b-active");
    if (tourB) tourB.language = "en";

    const interaction = makeSelectInteraction("match-b-active", CAPTAIN_1, GUILD_A);
    await ScoreService.handleSelectMenu(interaction as unknown as StringSelectMenuInteraction);

    expect(interaction.showModal).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith({
      content: "❌ Match introuvable.",
      ephemeral: true,
    });
    // 1 lecture jointe organization_integrations+organizations + 1 lecture jointe matches = 2 lectures au total
    expect(fake.reads.map((r) => r.table)).toEqual(["organization_integrations", "matches"]);
  });

  it("AUD-CLN-01: handleSelectMenu en DM respecte interaction.locale (en-US ➜ anglais)", async () => {
    seedMultiTenant();
    const interaction = {
      ...makeSelectInteraction("match-a-pending", CAPTAIN_1, null),
      locale: "en-US",
    };

    await ScoreService.handleSelectMenu(interaction as unknown as StringSelectMenuInteraction);

    expect(interaction.showModal).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringMatching(/server/i),
        ephemeral: true,
      }),
    );
  });

  it("AUD-SEC-02: handleModalSubmit refuse si Discord est désactivé (SEC-26), match cross-org (SEC-01), tournoi archivé ou capitaine absent", async () => {
    const makeModal = (matchId: string, teamId: string, userId = CAPTAIN_1) => ({
      customId: `modal_score_${matchId}_${teamId}`,
      user: { id: userId },
      guildId: GUILD_A,
      locale: "fr",
      fields: { getTextInputValue: (id: string) => (id === "my_score" ? "2" : "1") },
      reply: vi.fn().mockResolvedValue(undefined),
      deferReply: vi.fn().mockResolvedValue(undefined),
      editReply: vi.fn().mockResolvedValue(undefined),
      deleteReply: vi.fn().mockResolvedValue(undefined),
      channel: { send: vi.fn().mockResolvedValue(undefined) },
    });

    // 1. SEC-26 : intégration Discord coupée
    const fakeDisabled = seedMultiTenant({ discordEnabledA: false });
    const mDisabled = makeModal("match-a-pending", "team-a1");
    await ScoreService.handleModalSubmit(mDisabled as unknown as ModalSubmitInteraction);
    expect(fakeDisabled.writesTo("matches", "update")).toHaveLength(0);
    expect(mDisabled.channel.send).not.toHaveBeenCalled();

    // 2. SEC-01 : match appartenant à Org B
    const fakeCross = seedMultiTenant();
    const mCross = makeModal("match-b-active", "team-b1");
    await ScoreService.handleModalSubmit(mCross as unknown as ModalSubmitInteraction);
    expect(fakeCross.writesTo("matches", "update")).toHaveLength(0);
    expect(mCross.channel.send).not.toHaveBeenCalled();

    // 3. Tournoi ARCHIVED
    const fakeArch = seedMultiTenant();
    const mArch = makeModal("match-a-archived", "team-a-arch");
    await ScoreService.handleModalSubmit(mArch as unknown as ModalSubmitInteraction);
    expect(fakeArch.writesTo("matches", "update")).toHaveLength(0);

    // 4. Capitaine manquant en base (fail-closed)
    const fakeNoCap = seedMultiTenant();
    const teamA1 = fakeNoCap.tables.teams?.find((t) => t.id === "team-a1");
    if (teamA1) teamA1.captain_discord_id = null;
    const mNoCap = makeModal("match-a-pending", "team-a1");
    await ScoreService.handleModalSubmit(mNoCap as unknown as ModalSubmitInteraction);
    expect(fakeNoCap.writesTo("matches", "update")).toHaveLength(0);
  });

  it("AUD-SEC-01 / AUD-SEC-02: handleButton refuse si Discord désactivé (SEC-26), match cross-org (SEC-01) ou tournoi archivé", async () => {
    const makeBtn = (customId: string, userId = CAPTAIN_2) => ({
      customId,
      user: { id: userId },
      guildId: GUILD_A,
      locale: "fr",
      deferUpdate: vi.fn().mockResolvedValue(undefined),
      editReply: vi.fn().mockResolvedValue(undefined),
      followUp: vi.fn().mockResolvedValue(undefined),
      message: { embeds: [{ title: "⏳", description: "Alpha 2 - 1 Bravo" }] },
      channel: { send: vi.fn().mockResolvedValue(undefined) },
      client: {},
    });

    // 1. SEC-26 : Discord désactivé
    const fakeDisabled = seedMultiTenant({ discordEnabledA: false });
    const bDisabled = makeBtn("btn_score_val_match-a-waiting_team-a2");
    await ScoreService.handleButton(bDisabled as unknown as ButtonInteraction);
    expect(fakeDisabled.writesTo("matches", "update")).toHaveLength(0);
    expect(bDisabled.followUp).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true }));

    // 2. SEC-01 : match appartenant à Org B
    const fakeCross = seedMultiTenant();
    const bMatch = fakeCross.tables.matches?.find((m) => m.id === "match-b-active");
    if (bMatch) {
      bMatch.status = "WAITING_VALIDATION";
      bMatch.reported_by_team_id = "team-b1";
    }
    const bCross = makeBtn("btn_score_val_match-b-active_team-b2");
    await ScoreService.handleButton(bCross as unknown as ButtonInteraction);
    expect(fakeCross.writesTo("matches", "update")).toHaveLength(0);
    expect(bCross.followUp).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true }));

    // 3. Tournoi ARCHIVED
    const fakeArch = seedMultiTenant();
    const archMatch = fakeArch.tables.matches?.find((m) => m.id === "match-a-archived");
    if (archMatch) {
      archMatch.status = "WAITING_VALIDATION";
      archMatch.reported_by_team_id = "team-a-arch";
    }
    const bArch = makeBtn("btn_score_val_match-a-archived_team-a-arch-opp");
    await ScoreService.handleButton(bArch as unknown as ButtonInteraction);
    expect(fakeArch.writesTo("matches", "update")).toHaveLength(0);
  });

  it("AUD-ARC-01: validation (val) depuis un message éphémère (/score) publie le résultat dans le salon de phase et y route progressTeams", async () => {
    const fake = seedMultiTenant();
    const phaseA = fake.tables.phases?.find((p) => p.id === "phase-a-active");
    if (phaseA) phaseA.discord_channel_id = "ch-phase-a";

    const commandChannelSend = vi.fn().mockResolvedValue(undefined);
    const phaseChannel = {
      id: "ch-phase-a",
      guildId: GUILD_A,
      isTextBased: () => true,
      send: vi.fn().mockResolvedValue(undefined),
    };
    const progressSpy = vi.spyOn(PhaseAdvancementService, "progressAfterScore").mockResolvedValue("PROGRESSED");

    try {
      const interaction = {
        customId: "btn_score_val_match-a-waiting_team-a2",
        user: { id: CAPTAIN_2 },
        guildId: GUILD_A,
        locale: "fr",
        deferUpdate: vi.fn().mockResolvedValue(undefined),
        editReply: vi.fn().mockResolvedValue(undefined),
        followUp: vi.fn().mockResolvedValue(undefined),
        message: {
          flags: { has: (flag: number) => flag === MessageFlags.Ephemeral },
          embeds: [{ title: "⏳ Score en attente de validation", description: "Alpha A 2 - 1 Bravo A" }],
        },
        channel: { id: "ch-bot-commands", guildId: GUILD_A, send: commandChannelSend },
        client: { channels: { fetch: vi.fn().mockResolvedValue(phaseChannel) } },
      };

      await ScoreService.handleButton(interaction as unknown as ButtonInteraction);

      expect(fake.tables.matches?.find((m) => m.id === "match-a-waiting")?.status).toBe("COMPLETED");
      expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({ components: [] }));
      // Le score validé est publié dans le salon de phase, jamais dans #bot-commands
      expect(phaseChannel.send).toHaveBeenCalledTimes(1);
      expect(commandChannelSend).not.toHaveBeenCalled();
      // progressAfterScore reçoit le salon de phase résolu
      expect(progressSpy).toHaveBeenCalledWith(
        expect.objectContaining({ id: "match-a-waiting" }),
        phaseChannel,
        "team-a1",
        "team-a2",
        interaction.client,
      );
    } finally {
      progressSpy.mockRestore();
    }
  });

  it("AUD-ARC-01: contestation (deny) depuis un message éphémère relaye l'alerte @TO dans le salon de phase configuré", async () => {
    const fake = seedMultiTenant();
    const phaseA = fake.tables.phases?.find((p) => p.id === "phase-a-active");
    if (phaseA) phaseA.discord_channel_id = "ch-phase-a";

    const commandChannelSend = vi.fn().mockResolvedValue(undefined);
    const phaseChannel = {
      id: "ch-phase-a",
      guildId: GUILD_A,
      isTextBased: () => true,
      send: vi.fn().mockResolvedValue(undefined),
    };

    const interaction = {
      customId: "btn_score_deny_match-a-waiting_team-a2",
      user: { id: CAPTAIN_2 },
      guildId: GUILD_A,
      locale: "fr",
      deferUpdate: vi.fn().mockResolvedValue(undefined),
      editReply: vi.fn().mockResolvedValue(undefined),
      followUp: vi.fn().mockResolvedValue(undefined),
      message: {
        flags: { has: (flag: number) => flag === MessageFlags.Ephemeral },
        embeds: [{ title: "⏳ Score en attente de validation", description: "Alpha A 2 - 1 Bravo A" }],
      },
      channel: { id: "ch-bot-commands", guildId: GUILD_A, send: commandChannelSend },
      client: { channels: { fetch: vi.fn().mockResolvedValue(phaseChannel) } },
    };

    await ScoreService.handleButton(interaction as unknown as ButtonInteraction);

    expect(fake.tables.matches?.find((m) => m.id === "match-a-waiting")?.status).toBe("CONTESTED");
    expect(phaseChannel.send).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining("<@&role-to-a>") }),
    );
    expect(commandChannelSend).not.toHaveBeenCalled();
  });
});
