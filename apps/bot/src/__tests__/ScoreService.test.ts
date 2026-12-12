import { describe, it, expect, vi, beforeEach } from "vitest";
import { FakeSupabase } from "./helpers/fakeSupabase";

const db = vi.hoisted(() => ({ current: null as FakeSupabase | null }));

vi.mock("../lib/supabase", () => ({
  supabase: {
    from: (table: string) => {
      if (!db.current) throw new Error("FakeSupabase non initialisé");
      return db.current.from(table);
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

import { ScoreService } from "../services/ScoreService";
import { PhaseAdvancementService } from "../services/PhaseAdvancementService";
import { LeaderboardService } from "../services/LeaderboardService";
import { LifecycleService } from "../services/LifecycleService";
import { logger } from "../utils/logger";

const OPP_CAPTAIN = "captain-b";

function seed(status: string, overrides: Record<string, unknown> = {}) {
  db.current = new FakeSupabase({
    organizations: [
      { id: "org-1", slug: "org-1", name: "Org 1", language: "fr" },
    ],
    organization_integrations: [
      {
        id: "int-1",
        organization_id: "org-1",
        provider: "DISCORD",
        external_id: "guild-1",
        enabled: true,
        config: { to_role_id: "role-to" },
      },
    ],
    tournaments: [
      { id: "tour-1", organization_id: "org-1", status: "ACTIVE", language: "fr" },
    ],
    phases: [
      { id: "phase-1", tournament_id: "tour-1", name: "Main", format: "ROUND_ROBIN" },
    ],
    matches: [{
      id: "match-1",
      phase_id: "phase-1",
      group_id: "group-1",
      team1_id: "team-a",
      team2_id: "team-b",
      team1_score: 2,
      team2_score: 1,
      status,
      reported_by_team_id: "team-a",
      ...overrides,
    }],
    teams: [
      { id: "team-a", tournament_id: "tour-1", name: "Alpha", captain_discord_id: "captain-a" },
      { id: "team-b", tournament_id: "tour-1", name: "Bravo", captain_discord_id: OPP_CAPTAIN },
      { id: "team-third", tournament_id: "tour-1", name: "Gamma", captain_discord_id: "captain-a" },
    ],
    server_settings: [{ guild_id: "guild-1", language: "fr", to_role_id: "role-to" }],
  });
  return db.current;
}

function buttonInteraction(action: "val" | "deny", userId = OPP_CAPTAIN) {
  return {
    customId: `btn_score_${action}_match-1_team-b`,
    user: { id: userId },
    guildId: "guild-1",
    deferUpdate: vi.fn().mockResolvedValue(undefined),
    deferReply: vi.fn().mockResolvedValue(undefined),
    editReply: vi.fn().mockResolvedValue(undefined),
    followUp: vi.fn().mockResolvedValue(undefined),
    message: { embeds: [{ title: "⏳ Score en attente de validation", description: "Alpha 2 - 1 Bravo" }] },
    channel: { send: vi.fn().mockResolvedValue(undefined) },
    client: {},
  };
}

const matchStatus = (fake: FakeSupabase) => fake.tables.matches?.[0]?.status;

describe("ScoreService.handleButton - SCR-05 idempotence valider / contester", () => {
  let progressSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    progressSpy = vi.spyOn(PhaseAdvancementService, "progressAfterScore").mockResolvedValue("PROGRESSED");
  });

  it("SCR-05: validation ➜ COMPLETED, boutons retirés du message d'origine (deferUpdate), une progression", async () => {
    const fake = seed("WAITING_VALIDATION");
    const interaction = buttonInteraction("val");

    await ScoreService.handleButton(interaction as never);

    expect(matchStatus(fake)).toBe("COMPLETED");
    expect(fake.writesTo("matches", "update")[0]?.payload).toEqual({ status: "COMPLETED" });
    expect(interaction.deferUpdate).toHaveBeenCalledTimes(1);
    expect(interaction.deferReply).not.toHaveBeenCalled();
    expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({ components: [] }));
    expect(progressSpy).toHaveBeenCalledTimes(1);
    expect(progressSpy).toHaveBeenCalledWith(expect.objectContaining({ id: "match-1" }), interaction.channel, "team-a", "team-b", interaction.client);
    expect(LeaderboardService.calculateGroupStandings).toHaveBeenCalledTimes(1);
  });

  it("TST-01 (#104): FakeSupabase rejette toute colonne inexistante sur matches (PGRST204)", async () => {
    const fake = seed("WAITING_VALIDATION");
    const { error } = await fake.from("matches").update({ status: "COMPLETED", winner_id: "team-a" }).eq("id", "match-1");
    expect(error?.code).toBe("PGRST204");
    expect(matchStatus(fake)).toBe("WAITING_VALIDATION");
  });

  it("SCR-05: double clic « Valider » ➜ une seule progression, second clic refusé en éphémère", async () => {
    const fake = seed("WAITING_VALIDATION");
    const first = buttonInteraction("val");
    const second = buttonInteraction("val");

    await ScoreService.handleButton(first as never);
    await ScoreService.handleButton(second as never);

    expect(progressSpy).toHaveBeenCalledTimes(1);
    expect(LeaderboardService.calculateGroupStandings).toHaveBeenCalledTimes(1);
    expect(fake.writesTo("matches", "update").filter(w => w.affected > 0)).toHaveLength(1);
    expect(second.followUp).toHaveBeenCalledWith({ content: "⚠️ Ce score a déjà été traité.", ephemeral: true });
  });

  it("SCR-05: clics concurrents (même état lu) ➜ l'update conditionnel n'en laisse passer qu'un", async () => {
    const fake = seed("WAITING_VALIDATION");
    // Le second clic a lu le match avant que le premier n'écrive : il voit encore WAITING_VALIDATION.
    fake.staleReads.matches = fake.tables.matches?.map(r => ({ ...r })) ?? [];
    const first = buttonInteraction("val");
    const second = buttonInteraction("val");

    await ScoreService.handleButton(first as never);
    await ScoreService.handleButton(second as never);

    expect(progressSpy).toHaveBeenCalledTimes(1);
    expect(LeaderboardService.calculateGroupStandings).toHaveBeenCalledTimes(1);
    expect(second.followUp).toHaveBeenCalledWith({ content: "⚠️ Ce score a déjà été traité.", ephemeral: true });
    expect(second.editReply).toHaveBeenCalledWith({ components: [] });
  });

  it("SCR-05: valider un match CONTESTED ➜ refus éphémère, aucune écriture", async () => {
    const fake = seed("CONTESTED");
    const interaction = buttonInteraction("val");

    await ScoreService.handleButton(interaction as never);

    expect(fake.writesTo("matches", "update").filter(w => w.affected > 0)).toHaveLength(0);
    expect(matchStatus(fake)).toBe("CONTESTED");
    expect(progressSpy).not.toHaveBeenCalled();
    expect(interaction.followUp).toHaveBeenCalledWith({ content: "⚠️ Ce score a déjà été traité.", ephemeral: true });
  });

  it("SCR-05: valider un match COMPLETED (forcé par un TO) ➜ refus, aucune progression", async () => {
    const fake = seed("COMPLETED", { team1_score: 0, team2_score: 3 });
    const interaction = buttonInteraction("val");

    await ScoreService.handleButton(interaction as never);

    expect(fake.tables.matches?.[0]).toMatchObject({ status: "COMPLETED", team1_score: 0, team2_score: 3 });
    expect(fake.writesTo("matches", "update").filter(w => w.affected > 0)).toHaveLength(0);
    expect(progressSpy).not.toHaveBeenCalled();
    expect(LeaderboardService.calculateGroupStandings).not.toHaveBeenCalled();
  });

  it("SCR-05: contester ➜ CONTESTED, boutons retirés du message d'origine", async () => {
    const fake = seed("WAITING_VALIDATION");
    const interaction = buttonInteraction("deny");

    await ScoreService.handleButton(interaction as never);

    expect(matchStatus(fake)).toBe("CONTESTED");
    expect(interaction.deferUpdate).toHaveBeenCalledTimes(1);
    expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({ components: [] }));
    expect(progressSpy).not.toHaveBeenCalled();
  });

  it("SCR-05: contester un match COMPLETED ➜ refus, le match reste COMPLETED", async () => {
    const fake = seed("COMPLETED");
    const interaction = buttonInteraction("deny");

    await ScoreService.handleButton(interaction as never);

    expect(matchStatus(fake)).toBe("COMPLETED");
    expect(fake.writesTo("matches", "update").filter(w => w.affected > 0)).toHaveLength(0);
    expect(interaction.followUp).toHaveBeenCalledWith({ content: "⚠️ Ce score a déjà été traité.", ephemeral: true });
  });

  it("SCR-04: un joueur autre que le capitaine adverse ➜ refus éphémère, message d'origine intact", async () => {
    const fake = seed("WAITING_VALIDATION");
    const interaction = buttonInteraction("val", "captain-a");

    await ScoreService.handleButton(interaction as never);

    expect(matchStatus(fake)).toBe("WAITING_VALIDATION");
    expect(fake.writesTo("matches", "update")).toHaveLength(0);
    expect(interaction.followUp).toHaveBeenCalledWith({
      content: "❌ Seul le capitaine adverse peut valider ou contester ce score.",
      ephemeral: true,
    });
    expect(interaction.editReply).not.toHaveBeenCalled();
    expect(progressSpy).not.toHaveBeenCalled();
  });

  it("SCR-04: customId forgé avec l'équipe du rapporteur ➜ refus d'auto-validation", async () => {
    const fake = seed("WAITING_VALIDATION");
    const interaction = {
      ...buttonInteraction("val", "captain-a"),
      customId: "btn_score_val_match-1_team-a",
    };

    await ScoreService.handleButton(interaction as never);

    expect(matchStatus(fake)).toBe("WAITING_VALIDATION");
    expect(fake.writesTo("matches", "update")).toHaveLength(0);
    expect(interaction.followUp).toHaveBeenCalledWith({
      content: "❌ Seul le capitaine adverse peut valider ou contester ce score.",
      ephemeral: true,
    });
    expect(progressSpy).not.toHaveBeenCalled();
  });

  it("SCR-04 (AUD-SEC-01): customId forgé avec une équipe tierce appartenant au cliqueur ➜ refus strict", async () => {
    const fake = seed("WAITING_VALIDATION");
    const interaction = {
      ...buttonInteraction("val", "captain-a"),
      customId: "btn_score_val_match-1_team-third",
    };

    await ScoreService.handleButton(interaction as never);

    expect(matchStatus(fake)).toBe("WAITING_VALIDATION");
    expect(fake.writesTo("matches", "update")).toHaveLength(0);
    expect(interaction.followUp).toHaveBeenCalledWith({
      content: "❌ Seul le capitaine adverse peut valider ou contester ce score.",
      ephemeral: true,
    });
    expect(progressSpy).not.toHaveBeenCalled();
  });

  it("SCR-04 (AUD-SEC-01): match WAITING_VALIDATION avec reported_by_team_id null ➜ refus fail-closed", async () => {
    const fake = seed("WAITING_VALIDATION", { reported_by_team_id: null });
    const interaction = buttonInteraction("val", OPP_CAPTAIN);

    await ScoreService.handleButton(interaction as never);

    expect(matchStatus(fake)).toBe("WAITING_VALIDATION");
    expect(fake.writesTo("matches", "update")).toHaveLength(0);
    expect(interaction.followUp).toHaveBeenCalledWith({
      content: "❌ Seul le capitaine adverse peut valider ou contester ce score.",
      ephemeral: true,
    });
    expect(progressSpy).not.toHaveBeenCalled();
  });
});

describe("PhaseAdvancementService.progressTeams - SWS-06 ronde suisse déjà générée", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("SWS-06: dernier match d'une ronde revalidé alors que la ronde suivante existe ➜ ni insertion ni annonce", async () => {
    const fake = new FakeSupabase({
      phases: [{ id: "phase-s", format: "SWISS", tournament_id: "tour-1", settings: { swiss_rounds_count: 3 } }],
      tournaments: [{ id: "tour-1", organization_id: "org-1", language: "fr" }],
      phase_teams: [
        { phase_id: "phase-s", team_id: "t1", points: 3, wins: 1 },
        { phase_id: "phase-s", team_id: "t2", points: 0, wins: 0 },
      ],
      matches: [
        { id: "r1", phase_id: "phase-s", round_number: 1, team1_id: "t1", team2_id: "t2", status: "COMPLETED" },
        { id: "r2", phase_id: "phase-s", round_number: 2, team1_id: "t1", team2_id: "t2", status: "PENDING" },
      ],
    });
    db.current = fake;
    const channel = { guildId: "guild-1", send: vi.fn().mockResolvedValue(undefined) };
    const match = fake.tables.matches?.[0];

    await PhaseAdvancementService.progressTeams(match as never, channel as never, "t1", "t2", {} as never);

    expect(fake.writesTo("matches", "insert")).toHaveLength(0);
    expect(channel.send).not.toHaveBeenCalled();
    expect(LifecycleService.syncPhaseChannels).not.toHaveBeenCalled();
  });
});

describe("PhaseAdvancementService.progressTeams - SWS-07 match suisse sans numéro de ronde", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("SWS-07: match suisse sans round_number ➜ classement recalculé mais aucune ronde générée ni annonce, avertissement journalisé", async () => {
    const fake = new FakeSupabase({
      phases: [{ id: "phase-s", format: "SWISS", tournament_id: "tour-1", settings: { swiss_rounds_count: 3 } }],
      tournaments: [{ id: "tour-1", organization_id: "org-1", language: "fr" }],
      matches: [
        { id: "orphan", phase_id: "phase-s", round_number: null, team1_id: "t1", team2_id: "t2", status: "COMPLETED" },
        { id: "other", phase_id: "phase-s", round_number: null, team1_id: "t3", team2_id: "t4", status: "COMPLETED" },
      ],
    });
    db.current = fake;
    const channel = { guildId: "guild-1", send: vi.fn().mockResolvedValue(undefined) };

    await PhaseAdvancementService.progressTeams(fake.tables.matches![0]! as never, channel as never, "t1", "t2", {} as never);

    expect(fake.writesTo("matches", "insert")).toHaveLength(0);
    expect(channel.send).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("sans numéro de ronde"));
  });
});

describe("PhaseAdvancementService.progressTeams - SCR-08 fin de ronde suisse contenant un forfait (#77)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it("SCR-08 / SWS-06: ronde 1 = COMPLETED + FF ➜ ronde 2 générée une seule fois", async () => {
    const fake = new FakeSupabase({
      phases: [{ id: "phase-s", format: "SWISS", tournament_id: "tour-1", settings: { swiss_rounds_count: 3 } }],
      tournaments: [{ id: "tour-1", organization_id: "org-1", language: "fr" }],
      phase_teams: [
        { phase_id: "phase-s", team_id: "t1", points: 3, wins: 1 },
        { phase_id: "phase-s", team_id: "t2", points: 0, wins: 0 },
        { phase_id: "phase-s", team_id: "t3", points: 3, wins: 1 },
        { phase_id: "phase-s", team_id: "t4", points: 0, wins: 0 },
      ],
      matches: [
        { id: "r1-1", phase_id: "phase-s", round_number: 1, team1_id: "t1", team2_id: "t2", team1_score: 2, team2_score: 1, status: "COMPLETED" },
        { id: "r1-2", phase_id: "phase-s", round_number: 1, team1_id: "t3", team2_id: "t4", team1_score: 3, team2_score: 0, status: "FF" },
      ],
    });
    db.current = fake;
    const channel = { guildId: "guild-1", send: vi.fn().mockResolvedValue(undefined) };
    const ffMatch = fake.tables.matches?.[1];

    await PhaseAdvancementService.progressTeams(ffMatch as never, channel as never, "t3", "t4", {} as never);
    await PhaseAdvancementService.progressTeams(ffMatch as never, channel as never, "t3", "t4", {} as never);

    const inserts = fake.writesTo("matches", "insert");
    expect(inserts).toHaveLength(1);
    const round2 = (fake.tables.matches ?? []).filter((m) => m.round_number === 2);
    expect(round2).toHaveLength(2);
    expect(channel.send).toHaveBeenCalledTimes(1);
  });
});
