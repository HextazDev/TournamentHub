import { describe, it, expect, vi, beforeEach } from "vitest";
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

import { ScoreService } from "../services/ScoreService";
import { PhaseAdvancementService } from "../services/PhaseAdvancementService";
import { LeaderboardService } from "../services/LeaderboardService";
import { tBot } from "../i18n";
import { logger } from "../utils/logger";

function seedDatabase(matchStatus = "PENDING", matchOverrides: Record<string, unknown> = {}) {
  db.current = new FakeSupabase({
    matches: [
      {
        id: "match-1",
        phase_id: "phase-1",
        group_id: null,
        round_number: 1,
        match_number: 1,
        team1_id: "team-a",
        team2_id: "team-b",
        teamA: { id: "team-a", name: "Alpha", captain_discord_id: "captain-a" },
        teamB: { id: "team-b", name: "Bravo", captain_discord_id: "captain-b" },
        team1_score: 0,
        team2_score: 0,
        status: matchStatus,
        next_match_winner_id: "match-final",
        next_match_loser_id: "match-lb",
        ...matchOverrides,
      },
      {
        id: "match-final",
        phase_id: "phase-1",
        round_number: 2,
        match_number: 2,
        team1_id: null,
        team2_id: null,
        status: "PENDING",
      },
      {
        id: "match-lb",
        phase_id: "phase-1",
        round_number: 11,
        match_number: 3,
        team1_id: null,
        team2_id: null,
        status: "PENDING",
      },
    ],
    teams: [
      { id: "team-a", name: "Alpha", captain_discord_id: "captain-a", tournament_id: "tourney-1" },
      { id: "team-b", name: "Bravo", captain_discord_id: "captain-b", tournament_id: "tourney-1" },
    ],
    phases: [
      { id: "phase-1", tournament_id: "tourney-1", format: "SINGLE_ELIM" },
    ],
    tournaments: [
      { id: "tourney-1", organization_id: "org-1", status: "ACTIVE", language: "fr" },
    ],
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
        status: "CONNECTED",
        config: { to_role_id: "role-to" },
      },
    ],
    server_settings: [
      { guild_id: "guild-1", language: "fr", to_role_id: "role-to" },
    ],
  });
  return db.current;
}

describe("ScoreService — Cas limites de scores & progression (SCR-01 à SCR-04, SCR-06, SCR-07)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("SCR-01: Validation des scores Discord [0, 99]", () => {
    it.each([
      ["-1", "2"],
      ["2", "-1"],
      ["100", "2"],
      ["2", "150"],
      ["abc", "2"],
      ["2", "xyz"],
      ["2abc", "1"],
      ["1.5", "2"],
      ["+2", "1"],
    ])("rejette le score (%s, %s) avec un message éphémère d'erreur", async (scoreA, scoreB) => {
      seedDatabase("PENDING");

      const interaction = {
        customId: "modal_score_match-1_team-a",
        guildId: "guild-1",
        fields: {
          getTextInputValue: (field: string) => (field === "my_score" ? scoreA : scoreB),
        },
        reply: vi.fn().mockResolvedValue(undefined),
        deferReply: vi.fn().mockResolvedValue(undefined),
      };

      await ScoreService.handleModalSubmit(interaction as never);

      expect(interaction.reply).toHaveBeenCalledWith({
        content: tBot("fr", "score.invalidScore"),
        ephemeral: true,
      });
      expect(interaction.deferReply).not.toHaveBeenCalled();
    });
  });

  describe("SCR-02: Vérification du rôle de capitaine lors du choix de match", () => {
    it("rejette avec un message éphémère si l'utilisateur n'est capitaine d'aucune équipe", async () => {
      seedDatabase("PENDING");

      const interaction = {
        customId: "select_match_to_score",
        values: ["match-1"],
        user: { id: "random-imposter" }, // Ni captain-a ni captain-b
        guildId: "guild-1",
        reply: vi.fn().mockResolvedValue(undefined),
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: vi.fn().mockResolvedValue(undefined),
        showModal: vi.fn().mockResolvedValue(undefined),
      };

      await ScoreService.handleSelectMenu(interaction as never);

      expect(interaction.deferReply).not.toHaveBeenCalled();
      expect(interaction.reply).toHaveBeenCalledWith({
        content: tBot("fr", "score.notCaptain"),
        ephemeral: true,
      });
      expect(interaction.showModal).not.toHaveBeenCalled();
    });

    it("affiche la modale de saisie de score directement (sans deferReply) si l'utilisateur est le capitaine de l'équipe", async () => {
      seedDatabase("PENDING");

      const interaction = {
        customId: "select_match_to_score",
        values: ["match-1"],
        user: { id: "captain-a" }, // Capitaine légitime de Alpha
        guildId: "guild-1",
        reply: vi.fn().mockResolvedValue(undefined),
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: vi.fn().mockResolvedValue(undefined),
        showModal: vi.fn().mockResolvedValue(undefined),
      };

      await ScoreService.handleSelectMenu(interaction as never);

      expect(interaction.deferReply).not.toHaveBeenCalled();
      expect(interaction.showModal).toHaveBeenCalledTimes(1);
    });
  });

  describe("SCR-03: Déclaration sur un match non en attente", () => {
    it("rejette si le match n'est ni PENDING ni IN_PROGRESS (ex : COMPLETED)", async () => {
      seedDatabase("COMPLETED");

      const interaction = {
        customId: "modal_score_match-1_team-a",
        guildId: "guild-1",
        fields: {
          getTextInputValue: (field: string) => (field === "my_score" ? "2" : "1"),
        },
        reply: vi.fn().mockResolvedValue(undefined),
        deferReply: vi.fn().mockResolvedValue(undefined),
        editReply: vi.fn().mockResolvedValue(undefined),
      };

      await ScoreService.handleModalSubmit(interaction as never);

      expect(interaction.deferReply).toHaveBeenCalledTimes(1);
      expect(interaction.editReply).toHaveBeenCalledWith({
        content: tBot("fr", "score.notPending"),
      });
    });
  });

  describe("SCR-04: Seul le capitaine adverse peut valider ou contester", () => {
    it("rejette si un tiers ou le capitaine déclarant tente de valider le score", async () => {
      seedDatabase("WAITING_VALIDATION");

      // Le bouton btn_score_val_match-1_team-b attend le capitaine de team-b (captain-b)
      const interaction = {
        customId: "btn_score_val_match-1_team-b",
        user: { id: "captain-a" }, // captain-a a déclaré le score, il ne peut pas le valider !
        guildId: "guild-1",
        deferUpdate: vi.fn().mockResolvedValue(undefined),
        followUp: vi.fn().mockResolvedValue(undefined),
        editReply: vi.fn().mockResolvedValue(undefined),
      };

      await ScoreService.handleButton(interaction as never);

      expect(interaction.deferUpdate).toHaveBeenCalledTimes(1);
      expect(interaction.followUp).toHaveBeenCalledWith({
        content: tBot("fr", "score.onlyOpponentCanValidate"),
        ephemeral: true,
      });
    });
  });

  describe("SCR-06: Blocage de la progression en cas d'égalité en élimination directe", () => {
    it("n'avance aucune équipe et alerte les organisateurs en cas de match nul", async () => {
      const fake = seedDatabase("COMPLETED", {
        team1_score: 2,
        team2_score: 2,
      });

      const channel = {
        guildId: "guild-1",
        send: vi.fn().mockResolvedValue(undefined),
      };

      const match = fake.tables.matches![0]!;

      // En cas d'égalité, winnerId et loserId sont null
      await PhaseAdvancementService.progressTeams(match as never, channel as never, null, null);

      // Aucune progression vers match-final
      const finalMatch = fake.tables.matches!.find(m => m.id === "match-final")!;
      expect(finalMatch.team1_id).toBeNull();
      expect(finalMatch.team2_id).toBeNull();

      // Alerte TO "MATCH NUL" envoyée dans le salon
      expect(channel.send).toHaveBeenCalledTimes(1);
      expect(channel.send).toHaveBeenCalledWith(
        expect.stringContaining("MATCH NUL"),
      );
    });
  });

  describe("SCR-07: Progression automatique du vainqueur et du perdant", () => {
    it("progresse le vainqueur vers next_match_winner_id et le perdant vers next_match_loser_id", async () => {
      const fake = seedDatabase("COMPLETED", {
        team1_score: 2,
        team2_score: 1,
      });

      const channel = {
        guildId: "guild-1",
        send: vi.fn().mockResolvedValue(undefined),
      };

      const match = fake.tables.matches![0]!;

      // Alpha a gagné (team-a), Bravo a perdu (team-b)
      await PhaseAdvancementService.progressTeams(match as never, channel as never, "team-a", "team-b");

      // match-final reçoit le vainqueur (team-a)
      const finalMatch = fake.tables.matches!.find(m => m.id === "match-final")!;
      expect(finalMatch.team1_id).toBe("team-a");

      // match-lb reçoit le perdant (team-b)
      const lbMatch = fake.tables.matches!.find(m => m.id === "match-lb")!;
      expect(lbMatch.team1_id).toBe("team-b");
    });

    it("SCR-07: propage l'erreur RPC assign_team_to_match sans aucun fallback non atomique sur matches", async () => {
      const fake = seedDatabase("COMPLETED", {
        team1_score: 3,
        team2_score: 0,
      });

      // Simuler une erreur de la RPC Supabase
      fake.rpcHandler = (_name, _args) => {
        return { data: null, error: { message: "RPC error", code: "PGRST_ERROR" } };
      };

      const channel = {
        guildId: "guild-1",
        send: vi.fn().mockResolvedValue(undefined),
      };

      const match = fake.tables.matches![0]!;

      await expect(
        PhaseAdvancementService.progressTeams(match as never, channel as never, "team-a", "team-b"),
      ).rejects.toMatchObject({ message: "RPC error", code: "PGRST_ERROR" });

      // Aucun fallback non atomique : match-final reste intact et aucun UPDATE direct sur matches
      const finalMatch = fake.tables.matches!.find(m => m.id === "match-final")!;
      expect(finalMatch.team1_id).toBeNull();
      expect(finalMatch.team2_id).toBeNull();
      expect(fake.writesTo("matches", "update")).toHaveLength(0);
      expect(channel.send).not.toHaveBeenCalled();
    });

    it("notifie quand le match suivant est désormais complet (2 équipes assignées)", async () => {
      const fake = seedDatabase("COMPLETED", {
        team1_score: 2,
        team2_score: 0,
      });

      // match-final a déjà une équipe (team-b) dans team1_id
      const finalMatch = fake.tables.matches!.find(m => m.id === "match-final")!;
      finalMatch.team1_id = "team-b";

      const channel = {
        guildId: "guild-1",
        send: vi.fn().mockResolvedValue(undefined),
      };

      const match = fake.tables.matches![0]!;

      // Assigner team-a comme 2e équipe du match final
      await PhaseAdvancementService.progressTeams(match as never, channel as never, "team-a", "team-b");

      // Le match final est maintenant complet : team1_id = team-b, team2_id = team-a
      expect(finalMatch.team1_id).toBe("team-b");
      expect(finalMatch.team2_id).toBe("team-a");

      // Une annonce de nouveau match prêt doit être envoyée
      expect(channel.send).toHaveBeenCalledWith(
        expect.stringContaining("NOUVEAU MATCH DE BRACKET"),
      );
      expect(channel.send).toHaveBeenCalledWith(
        expect.stringContaining("Bravo"),
      );
      expect(channel.send).toHaveBeenCalledWith(
        expect.stringContaining("Alpha"),
      );
    });

    it("DISC-18 (#102): sans channel explicite, résout phases.discord_channel_id pour annoncer le match suivant et une égalité", async () => {
      const fake = seedDatabase("COMPLETED", { team1_score: 2, team2_score: 0 });
      fake.tables.phases![0]!.discord_channel_id = "ch-bracket-1";
      const finalMatch = fake.tables.matches!.find((m) => m.id === "match-final")!;
      finalMatch.team1_id = "team-b";

      const resolvedChannel = {
        id: "ch-bracket-1",
        guildId: "guild-1",
        isTextBased: () => true,
        send: vi.fn().mockResolvedValue(undefined),
      };
      const client = {
        channels: { fetch: vi.fn().mockResolvedValue(resolvedChannel) },
      };

      const match = fake.tables.matches![0]!;
      await PhaseAdvancementService.progressTeams(match as never, undefined, "team-a", "team-b", client as never);

      expect(client.channels.fetch).toHaveBeenCalledWith("ch-bracket-1");
      expect(resolvedChannel.send).toHaveBeenCalledWith(expect.stringContaining("NOUVEAU MATCH DE BRACKET"));

      // Égalité sans channel explicite ➜ résout le salon de phase et poste l'alerte SCR-06
      resolvedChannel.send.mockClear();
      await PhaseAdvancementService.progressTeams(match as never, undefined, null, null, client as never);
      expect(resolvedChannel.send).toHaveBeenCalledWith(expect.stringContaining("MATCH NUL"));
    });

    it("DISC-18: une panne lors de l'envoi Discord dans progressTeams ne bloque jamais la progression en base", async () => {
      const fake = seedDatabase("COMPLETED", { team1_score: 2, team2_score: 0 });
      const finalMatch = fake.tables.matches!.find((m) => m.id === "match-final")!;
      finalMatch.team1_id = "team-b";

      const failingChannel = {
        guildId: "guild-1",
        send: vi.fn().mockRejectedValue(new Error("Discord 503")),
      };

      await expect(
        PhaseAdvancementService.progressTeams(fake.tables.matches![0]! as never, failingChannel as never, "team-a", "team-b"),
      ).resolves.toBeUndefined();
      expect(finalMatch.team2_id).toBe("team-a");
    });

    it("AUD-BUG-01: une égalité en ROUND_ROBIN ne poste jamais l'alerte MATCH NUL", async () => {
      const fake = seedDatabase("COMPLETED", {
        group_id: "grp-1",
        next_match_winner_id: null,
        next_match_loser_id: null,
      });
      fake.tables.phases![0]!.format = "ROUND_ROBIN";
      const groupChannel = {
        id: "ch-grp-1",
        guildId: "guild-1",
        isTextBased: () => true,
        send: vi.fn().mockResolvedValue(undefined),
      };

      await PhaseAdvancementService.progressTeams(fake.tables.matches![0]! as never, groupChannel as never, null, null);
      expect(groupChannel.send).not.toHaveBeenCalled();
    });

    it("AUD-TYP-01: notifyMatchReady n'injecte pas de mention <@000000...> pour un capitaine synthétique", async () => {
      const fake = seedDatabase("COMPLETED", { team1_score: 2, team2_score: 0 });
      fake.tables.teams![0]!.captain_discord_id = "000000123456789012";
      fake.tables.teams![1]!.captain_discord_id = "234567890123456789";
      const finalMatch = fake.tables.matches!.find((m) => m.id === "match-final")!;
      finalMatch.team1_id = "team-b";

      const channel = {
        guildId: "guild-1",
        send: vi.fn().mockResolvedValue(undefined),
      };

      await PhaseAdvancementService.progressTeams(fake.tables.matches![0]! as never, channel as never, "team-a", "team-b");
      expect(channel.send).toHaveBeenCalledTimes(1);
      const sent = channel.send.mock.calls[0]?.[0] as string;
      expect(sent).not.toContain("<@000000123456789012>");
      expect(sent).toContain("<@234567890123456789>");
    });
  });
  describe("SCR-07 (#179): échec de progression après persistance du score", () => {
    const rpcError = { message: "RPC error", code: "PGRST_ERROR" };

    it("SCR-07: progressAfterScore journalise l'erreur, alerte les TO dans le salon et renvoie BRACKET_PROGRESSION_FAILED sans lever", async () => {
      const fake = seedDatabase("COMPLETED", { team1_score: 3, team2_score: 0 });
      fake.rpcHandler = () => ({ data: null, error: rpcError });
      const channel = { guildId: "guild-1", send: vi.fn().mockResolvedValue(undefined) };

      const outcome = await PhaseAdvancementService.progressAfterScore(
        fake.tables.matches![0]! as never, channel as never, "team-a", "team-b",
      );

      expect(outcome).toBe("BRACKET_PROGRESSION_FAILED");
      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining("match-1"), expect.objectContaining(rpcError));
      expect(channel.send).toHaveBeenCalledTimes(1);
      expect(channel.send).toHaveBeenCalledWith(
        tBot("fr", "score.progressionFailedNotice", { matchNumber: 1, toPing: "<@&role-to>" }),
      );
      expect(fake.writesTo("matches", "update")).toHaveLength(0);
    });

    it("SCR-07: progression réussie ➜ PROGRESSED, aucune alerte de blocage", async () => {
      const fake = seedDatabase("COMPLETED", { team1_score: 2, team2_score: 1 });
      const channel = { guildId: "guild-1", send: vi.fn().mockResolvedValue(undefined) };

      const outcome = await PhaseAdvancementService.progressAfterScore(
        fake.tables.matches![0]! as never, channel as never, "team-a", "team-b",
      );

      expect(outcome).toBe("PROGRESSED");
      expect(fake.tables.matches!.find((m) => m.id === "match-final")!.team1_id).toBe("team-a");
      expect(channel.send).not.toHaveBeenCalledWith(expect.stringContaining("PROGRESSION BLOQUÉE"));
    });

    it("SCR-06: une égalité en élimination reste un MATCH NUL, pas un échec de progression", async () => {
      const fake = seedDatabase("COMPLETED", { team1_score: 2, team2_score: 2 });
      const channel = { guildId: "guild-1", send: vi.fn().mockResolvedValue(undefined) };

      const outcome = await PhaseAdvancementService.progressAfterScore(
        fake.tables.matches![0]! as never, channel as never, null, null,
      );

      expect(outcome).toBe("PROGRESSED");
      expect(channel.send).toHaveBeenCalledTimes(1);
      expect(channel.send).toHaveBeenCalledWith(expect.stringContaining("MATCH NUL"));
    });

    it("SCR-07 / SCR-05: double élimination, vainqueur placé mais perdant non ➜ avertissement, puis re-forçage idempotent qui place le perdant sans doublon", async () => {
      const fake = seedDatabase("COMPLETED", { team1_score: 2, team2_score: 0 });
      fake.tables.phases![0]!.format = "DOUBLE_ELIM";
      // Panne ciblée : seul le placement du perdant (match-lb) échoue, la RPC par défaut place le vainqueur.
      const failLoserOnly = (name: string, args: Record<string, unknown>) => {
        if (args.p_target_match_id === "match-lb") return { data: null, error: rpcError };
        delete fake.rpcHandler;
        try {
          return fake.rpc(name, args);
        } finally {
          fake.rpcHandler = failLoserOnly;
        }
      };
      fake.rpcHandler = failLoserOnly;
      const channel = { guildId: "guild-1", send: vi.fn().mockResolvedValue(undefined) };
      const match = fake.tables.matches![0]!;
      const finalMatch = fake.tables.matches!.find((m) => m.id === "match-final")!;
      const lbMatch = fake.tables.matches!.find((m) => m.id === "match-lb")!;

      const first = await PhaseAdvancementService.progressAfterScore(match as never, channel as never, "team-a", "team-b");
      expect(first).toBe("BRACKET_PROGRESSION_FAILED");
      expect(finalMatch.team1_id).toBe("team-a");
      expect(lbMatch.team1_id).toBeNull();

      // Re-forçage du score par un TO : la RPC est rétablie, la progression est rejouée.
      delete fake.rpcHandler;
      const replay = await PhaseAdvancementService.progressAfterScore(match as never, channel as never, "team-a", "team-b");
      expect(replay).toBe("PROGRESSED");
      expect(finalMatch.team1_id).toBe("team-a");
      expect(finalMatch.team2_id).toBeNull();
      expect(lbMatch.team1_id).toBe("team-b");
      expect(fake.writesTo("matches", "update")).toHaveLength(0);
    });

    it("SEC-26: intégration Discord coupée (expectedGuildId null) ➜ avertissement renvoyé mais aucune alerte Discord", async () => {
      const fake = seedDatabase("COMPLETED", { team1_score: 3, team2_score: 0 });
      fake.tables.phases![0]!.discord_channel_id = "ch-bracket-1";
      fake.rpcHandler = () => ({ data: null, error: rpcError });
      const client = { channels: { fetch: vi.fn() } };

      const outcome = await PhaseAdvancementService.progressAfterScore(
        fake.tables.matches![0]! as never, undefined, "team-a", "team-b", client as never, { expectedGuildId: null },
      );

      expect(outcome).toBe("BRACKET_PROGRESSION_FAILED");
      expect(client.channels.fetch).not.toHaveBeenCalled();
    });

    it("SCR-07: sans salon explicite (score Web), l'alerte TO est postée dans le salon de phase résolu", async () => {
      const fake = seedDatabase("COMPLETED", { team1_score: 3, team2_score: 0 });
      fake.tables.phases![0]!.discord_channel_id = "ch-bracket-1";
      fake.rpcHandler = () => ({ data: null, error: rpcError });
      const resolvedChannel = {
        id: "ch-bracket-1",
        guildId: "guild-1",
        isTextBased: () => true,
        send: vi.fn().mockResolvedValue(undefined),
      };
      const client = { channels: { fetch: vi.fn().mockResolvedValue(resolvedChannel) } };

      const outcome = await PhaseAdvancementService.progressAfterScore(
        fake.tables.matches![0]! as never, undefined, "team-a", "team-b", client as never, { expectedGuildId: "guild-1" },
      );

      expect(outcome).toBe("BRACKET_PROGRESSION_FAILED");
      expect(resolvedChannel.send).toHaveBeenCalledWith(
        tBot("fr", "score.progressionFailedNotice", { matchNumber: 1, toPing: "<@&role-to>" }),
      );
    });

    it("SCR-07: validation Discord (« Valider ») ➜ score COMPLETED, avertissement éphémère au capitaine et alerte TO dans le salon", async () => {
      const fake = seedDatabase("WAITING_VALIDATION", { team1_score: 2, team2_score: 1, reported_by_team_id: "team-a" });
      fake.rpcHandler = () => ({ data: null, error: rpcError });
      const interaction = {
        customId: "btn_score_val_match-1_team-b",
        user: { id: "captain-b" },
        guildId: "guild-1",
        deferUpdate: vi.fn().mockResolvedValue(undefined),
        followUp: vi.fn().mockResolvedValue(undefined),
        editReply: vi.fn().mockResolvedValue(undefined),
        message: { embeds: [{ title: "⏳ Score en attente de validation", description: "Alpha 2 - 1 Bravo" }] },
        channel: { guildId: "guild-1", send: vi.fn().mockResolvedValue(undefined) },
        client: {},
      };

      await expect(ScoreService.handleButton(interaction as never)).resolves.not.toThrow();

      expect(fake.tables.matches![0]!.status).toBe("COMPLETED");
      expect(interaction.followUp).toHaveBeenCalledWith({
        content: tBot("fr", "score.progressionFailedEphemeral"),
        ephemeral: true,
      });
      expect(interaction.channel.send).toHaveBeenCalledWith(
        tBot("fr", "score.progressionFailedNotice", { matchNumber: 1, toPing: "<@&role-to>" }),
      );
    });

    it("SCR-07: followUp éphémère en échec (interaction expirée) ➜ journalisé, handleButton ne lève pas, score et alerte TO conservés", async () => {
      const fake = seedDatabase("WAITING_VALIDATION", { team1_score: 2, team2_score: 1, reported_by_team_id: "team-a" });
      fake.rpcHandler = () => ({ data: null, error: rpcError });
      const followUpError = new Error("Unknown interaction");
      const interaction = {
        customId: "btn_score_val_match-1_team-b",
        user: { id: "captain-b" },
        guildId: "guild-1",
        deferUpdate: vi.fn().mockResolvedValue(undefined),
        followUp: vi.fn().mockRejectedValue(followUpError),
        editReply: vi.fn().mockResolvedValue(undefined),
        message: { embeds: [{ title: "⏳ Score en attente de validation", description: "Alpha 2 - 1 Bravo" }] },
        channel: { guildId: "guild-1", send: vi.fn().mockResolvedValue(undefined) },
        client: {},
      };

      await expect(ScoreService.handleButton(interaction as never)).resolves.toBeUndefined();

      expect(fake.tables.matches![0]!.status).toBe("COMPLETED");
      expect(interaction.channel.send).toHaveBeenCalledWith(
        tBot("fr", "score.progressionFailedNotice", { matchNumber: 1, toPing: "<@&role-to>" }),
      );
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("match-1"), followUpError);
    });
  });

  describe("LB-10 (#191): recalcul du classement de poule en échec après validation Discord", () => {
    function groupValidationInteraction() {
      return {
        customId: "btn_score_val_match-1_team-b",
        user: { id: "captain-b" },
        guildId: "guild-1",
        deferUpdate: vi.fn().mockResolvedValue(undefined),
        followUp: vi.fn().mockResolvedValue(undefined),
        editReply: vi.fn().mockResolvedValue(undefined),
        message: { embeds: [{ title: "⏳ Score en attente de validation", description: "Alpha 2 - 1 Bravo" }] },
        channel: { guildId: "guild-1", send: vi.fn().mockResolvedValue(undefined) },
        client: {},
      };
    }

    function seedGroupMatch() {
      const fake = seedDatabase("WAITING_VALIDATION", {
        team1_score: 2, team2_score: 1, reported_by_team_id: "team-a",
        group_id: "group-1", next_match_winner_id: null, next_match_loser_id: null,
      });
      fake.tables.phases![0]!.format = "ROUND_ROBIN";
      return fake;
    }

    it("LB-10: « Valider » sur un match de poule, recalcul en échec ➜ score COMPLETED et avertissement éphémère au capitaine", async () => {
      const fake = seedGroupMatch();
      vi.mocked(LeaderboardService.calculateGroupStandings).mockResolvedValueOnce("STANDINGS_RECALC_FAILED");
      const interaction = groupValidationInteraction();

      await expect(ScoreService.handleButton(interaction as never)).resolves.toBeUndefined();

      expect(fake.tables.matches![0]!.status).toBe("COMPLETED");
      expect(LeaderboardService.calculateGroupStandings).toHaveBeenCalledWith("group-1");
      expect(interaction.followUp).toHaveBeenCalledWith({ content: tBot("fr", "score.standingsFailedEphemeral"), ephemeral: true });
    });

    it("LB-10: recalcul réussi ➜ aucun avertissement de classement", async () => {
      seedGroupMatch();
      vi.mocked(LeaderboardService.calculateGroupStandings).mockResolvedValueOnce("STANDINGS_UPDATED");
      const interaction = groupValidationInteraction();

      await ScoreService.handleButton(interaction as never);

      expect(interaction.followUp).not.toHaveBeenCalledWith(expect.objectContaining({ content: tBot("fr", "score.standingsFailedEphemeral") }));
    });
  });
});
