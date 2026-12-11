import { describe, it, expect, vi, beforeEach } from "vitest";
import { RegistrationService } from "../services/RegistrationService";

// Mock supabase client
vi.mock("../lib/supabase", () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
  },
}));

import { supabase } from "../lib/supabase";

function mockRegistrationTables(options: {
  tournament: { id: string; organization_id: string; name: string; description: string } | null;
  guildOrg?: { guildId: string; orgId: string; enabled?: boolean } | null;
}) {
  (supabase.from as ReturnType<typeof vi.fn>).mockImplementation((table: string) => {
    if (table === "tournaments") {
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue(
          options.tournament ? { data: options.tournament, error: null } : { data: null, error: new Error("Not found") },
        ),
      };
    }
    if (table === "organization_integrations") {
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: options.guildOrg
            ? {
                organization_id: options.guildOrg.orgId,
                external_id: options.guildOrg.guildId,
                enabled: options.guildOrg.enabled ?? true,
                config: {},
              }
            : null,
          error: null,
        }),
      };
    }
    if (table === "organizations") {
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: options.guildOrg
            ? { id: options.guildOrg.orgId, slug: "org-slug", name: "Org", language: "fr" }
            : null,
          error: null,
        }),
      };
    }
    return {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: null, error: null }),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    };
  });
}

describe("RegistrationService - Anti-IDOR Security (SEC-01)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should deny access if tournament.organization_id does not match interaction guild's organization", async () => {
    const mockReply = vi.fn();
    const mockInteraction = {
      isButton: () => true,
      isModalSubmit: () => false,
      customId: "btn_toggle_lang_tourney123_fr",
      guildId: "guild-attacker",
      reply: mockReply,
    };

    mockRegistrationTables({
      tournament: {
        id: "tourney123",
        organization_id: "org-victim",
        name: "Victim Tournament",
        description: "Private description",
      },
      guildOrg: { guildId: "guild-attacker", orgId: "org-attacker", enabled: true },
    });

    await RegistrationService.handleInteraction(mockInteraction as any);

    expect(mockReply).toHaveBeenCalledTimes(1);
    expect(mockReply).toHaveBeenCalledWith({
      content: "❌ Tournoi introuvable ou accès non autorisé.",
      ephemeral: true,
    });
  });

  it("should deny access if Discord integration is disabled for the organization (SEC-26)", async () => {
    const mockReply = vi.fn();
    const mockInteraction = {
      isButton: () => true,
      isModalSubmit: () => false,
      customId: "btn_toggle_lang_tourney123_fr",
      guildId: "guild-legit",
      reply: mockReply,
    };

    mockRegistrationTables({
      tournament: {
        id: "tourney123",
        organization_id: "org-legit",
        name: "Legit Tournament",
        description: "Public description",
      },
      guildOrg: { guildId: "guild-legit", orgId: "org-legit", enabled: false },
    });

    await RegistrationService.handleInteraction(mockInteraction as any);

    expect(mockReply).toHaveBeenCalledTimes(1);
    expect(mockReply).toHaveBeenCalledWith({
      content: "❌ Tournoi introuvable ou accès non autorisé.",
      ephemeral: true,
    });
  });

  it("should allow access and return embed if tournament.organization_id matches interaction guild's organization", async () => {
    const mockReply = vi.fn();
    const mockInteraction = {
      isButton: () => true,
      isModalSubmit: () => false,
      customId: "btn_toggle_lang_tourney123_en",
      guildId: "guild-legit",
      reply: mockReply,
    };

    mockRegistrationTables({
      tournament: {
        id: "tourney123",
        organization_id: "org-legit",
        name: "Legit Tournament",
        description: "Public description",
      },
      guildOrg: { guildId: "guild-legit", orgId: "org-legit", enabled: true },
    });

    await RegistrationService.handleInteraction(mockInteraction as any);

    expect(mockReply).toHaveBeenCalledTimes(1);
    const firstCall = mockReply.mock.calls[0];
    expect(firstCall).toBeDefined();
    const callArg = firstCall?.[0];
    expect(callArg?.ephemeral).toBe(true);
    expect(callArg?.embeds).toBeDefined();
    expect(callArg?.embeds?.[0]?.title).toBeDefined();
  });

  it("should deny access if tournament is not found", async () => {
    const mockReply = vi.fn();
    const mockInteraction = {
      isButton: () => true,
      isModalSubmit: () => false,
      customId: "btn_toggle_lang_notfound_fr",
      guildId: "guild-any",
      reply: mockReply,
    };

    mockRegistrationTables({
      tournament: null,
      guildOrg: { guildId: "guild-any", orgId: "org-any", enabled: true },
    });

    await RegistrationService.handleInteraction(mockInteraction as any);

    expect(mockReply).toHaveBeenCalledTimes(1);
    expect(mockReply).toHaveBeenCalledWith({
      content: "❌ Tournoi introuvable ou accès non autorisé.",
      ephemeral: true,
    });
  });

  it("refuse un bouton sans identifiant de tournoi (customId mal formé) sans lire la base (#184)", async () => {
    const mockReply = vi.fn();
    const mockInteraction = {
      isButton: () => true,
      isModalSubmit: () => false,
      customId: "btn_toggle_lang__fr",
      guildId: "guild-any",
      reply: mockReply,
    };

    mockRegistrationTables({
      tournament: { id: "should-not-be-read", organization_id: "org-any", name: "Cup", description: "" },
      guildOrg: { guildId: "guild-any", orgId: "org-any", enabled: true },
    });

    await RegistrationService.handleInteraction(mockInteraction as any);

    expect(supabase.from).not.toHaveBeenCalledWith("tournaments");
    expect(mockReply).toHaveBeenCalledTimes(1);
    expect(mockReply).toHaveBeenCalledWith({
      content: "❌ Tournoi introuvable ou accès non autorisé.",
      ephemeral: true,
    });
  });
});

describe("RegistrationService - Batch Insert & i18n (PERF-02 & BOT-01)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("REG-06: crée l'équipe et ses membres atomiquement via la RPC create_team_with_members", async () => {
    const tournamentId = "tourney-batch-test";
    const captainId = "captain-user-1";

    // 1. Submit main modal to populate cache
    const mockModalReply = vi.fn();
    const mockModalInteraction = {
      isButton: () => false,
      isModalSubmit: () => true,
      customId: `modal_register_main_${tournamentId}`,
      guildId: "guild-1",
      user: { id: captainId },
      fields: {
        getTextInputValue: vi.fn((fieldId: string) => {
          switch (fieldId) {
            case "team_name": return "Team Alpha";
            case "player1": return "Cap SW-1111-2222-3333";
            case "player2": return "P2 SW-2222-3333-4444";
            case "player3": return "P3 SW-3333-4444-5555";
            case "player4": return "P4 SW-4444-5555-6666";
            default: return "";
          }
        }),
      },
      reply: mockModalReply,
    };

    const mockTeamMembersInsert = vi.fn().mockResolvedValue({ error: null });
    const mockTeamsInsert = vi.fn();
    (supabase.rpc as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: "team-uuid-1", tournament_id: tournamentId, name: "Team Alpha", captain_discord_id: captainId, is_checked_in: false }],
      error: null,
    });

    const mockGuildOrgTables = (table: string, orgId: string, guildId: string, enabled = true) => {
      if (table === "organization_integrations") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { organization_id: orgId, external_id: guildId, enabled, config: {} },
            error: null,
          }),
        };
      }
      if (table === "organizations") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: orgId, slug: orgId, name: "Org", language: "fr" },
            error: null,
          }),
        };
      }
      return null;
    };

    (supabase.from as ReturnType<typeof vi.fn>).mockImplementation((table: string) => {
      const orgMock = mockGuildOrgTables(table, "org-1", "guild-1");
      if (orgMock) return orgMock;
      if (table === "tournaments") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: tournamentId,
              organization_id: "org-1",
              status: "REGISTRATION",
              is_registration_open: true,
              language: "en",
              player_id_type: "SWITCH_FC",
              player_id_required: true,
              discord_config: {},
            },
            error: null,
          }),
        };
      }
      if (table === "teams") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ count: 0, error: null }),
            }),
          }),
          insert: mockTeamsInsert,
        };
      }
      if (table === "team_members") {
        return {
          insert: mockTeamMembersInsert,
        };
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: null, error: null }),
      };
    });

    await RegistrationService.handleInteraction(mockModalInteraction as never);
    expect(mockModalReply).toHaveBeenCalledTimes(1);

    // 2. Click skip subs to trigger finalizeRegistration
    const mockDeferReply = vi.fn().mockResolvedValue(undefined);
    const mockEditReply = vi.fn().mockResolvedValue(undefined);
    const mockButtonInteraction = {
      isButton: () => true,
      isModalSubmit: () => false,
      customId: `btn_skip_subs_${tournamentId}`,
      guildId: "guild-1",
      user: { id: captainId },
      deferReply: mockDeferReply,
      editReply: mockEditReply,
      client: {
        channels: {
          fetch: vi.fn().mockResolvedValue(null),
        },
      },
    };

    await RegistrationService.handleInteraction(mockButtonInteraction as never);

    // Atomic RPC check (REG-06): single transactional RPC call, zero direct table inserts
    expect(mockTeamsInsert).not.toHaveBeenCalled();
    expect(mockTeamMembersInsert).not.toHaveBeenCalled();
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).toHaveBeenCalledWith("create_team_with_members", {
      p_tournament_id: tournamentId,
      p_name: "Team Alpha",
      p_captain_discord_id: captainId,
      p_is_checked_in: false,
      p_members: [
        { user_id: captainId, ingame_name: "Cap", is_captain: true, friend_code: "SW-1111-2222-3333" },
        { user_id: null, ingame_name: "P2", is_captain: false, friend_code: "SW-2222-3333-4444" },
        { user_id: null, ingame_name: "P3", is_captain: false, friend_code: "SW-3333-4444-5555" },
        { user_id: null, ingame_name: "P4", is_captain: false, friend_code: "SW-4444-5555-6666" },
      ],
    });

    // Check localized reply
    expect(mockEditReply).toHaveBeenCalledTimes(1);
    const replyArg = mockEditReply.mock.calls[0]?.[0];
    expect(replyArg?.embeds?.[0]?.title).toBe("✅ Registration Confirmed!");
  });

  it("REG-06: un échec de la RPC create_team_with_members annule l'inscription sans annonce Discord ni confirmation partielle", async () => {
    const tournamentId = "tourney-reg06-fail";
    const captainId = "captain-reg06-fail";
    const mockChannelSend = vi.fn().mockResolvedValue(undefined);
    const mockTeamsInsert = vi.fn();

    (supabase.rpc as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: null,
      error: { code: "23502", message: "null value in column ingame_name" },
    });

    (supabase.from as ReturnType<typeof vi.fn>).mockImplementation((table: string) => {
      if (table === "organization_integrations") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { organization_id: "org-1", external_id: "guild-1", enabled: true, config: {} },
            error: null,
          }),
        };
      }
      if (table === "organizations") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: "org-1", slug: "org-1", name: "Org", language: "fr" },
            error: null,
          }),
        };
      }
      if (table === "tournaments") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: tournamentId,
              organization_id: "org-1",
              status: "REGISTRATION",
              is_registration_open: true,
              language: "fr",
              participation_mode: "FFA",
              team_size: null,
              player_id_type: "NONE",
              player_id_required: false,
              discord_config: { registration_channel_id: "ch-reg-1" },
            },
            error: null,
          }),
        };
      }
      if (table === "teams") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ count: 0, error: null }),
            }),
          }),
          insert: mockTeamsInsert,
        };
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: null, error: null }),
      };
    });

    const mockDeferReply = vi.fn().mockResolvedValue(undefined);
    const mockEditReply = vi.fn().mockResolvedValue(undefined);
    await RegistrationService.handleInteraction({
      isButton: () => false,
      isModalSubmit: () => true,
      customId: `modal_register_main_${tournamentId}`,
      guildId: "guild-1",
      user: { id: captainId },
      fields: { getTextInputValue: () => "OrphanRisk" },
      deferReply: mockDeferReply,
      editReply: mockEditReply,
      client: {
        channels: {
          fetch: vi.fn().mockResolvedValue({ id: "ch-reg-1", guildId: "guild-1", isTextBased: () => true, send: mockChannelSend }),
        },
      },
    } as never);

    expect(mockTeamsInsert).not.toHaveBeenCalled();
    expect(supabase.rpc).toHaveBeenCalledWith("create_team_with_members", expect.objectContaining({ p_tournament_id: tournamentId }));
    expect(mockChannelSend).not.toHaveBeenCalled();
    expect(mockEditReply).toHaveBeenCalledWith({
      content: expect.stringContaining("Une erreur est survenue"),
    });
  });

  it("REG-03: mappe le code 23505 renvoyé par create_team_with_members sur le message alreadyCaptain", async () => {
    const tournamentId = "tourney-reg03-dup";
    const captainId = "captain-reg03-dup";

    (supabase.rpc as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: null,
      error: { code: "23505", message: 'duplicate key value violates unique constraint "unique_captain_per_tournament"' },
    });

    (supabase.from as ReturnType<typeof vi.fn>).mockImplementation((table: string) => {
      if (table === "organization_integrations") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { organization_id: "org-1", external_id: "guild-1", enabled: true, config: {} },
            error: null,
          }),
        };
      }
      if (table === "organizations") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: "org-1", slug: "org-1", name: "Org", language: "fr" },
            error: null,
          }),
        };
      }
      if (table === "tournaments") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: tournamentId,
              organization_id: "org-1",
              status: "REGISTRATION",
              is_registration_open: true,
              language: "fr",
              participation_mode: "FFA",
              team_size: null,
              player_id_type: "NONE",
              player_id_required: false,
              discord_config: {},
            },
            error: null,
          }),
        };
      }
      if (table === "teams") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ count: 0, error: null }),
            }),
          }),
        };
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: null, error: null }),
      };
    });

    const mockDeferReply = vi.fn().mockResolvedValue(undefined);
    const mockEditReply = vi.fn().mockResolvedValue(undefined);
    await RegistrationService.handleInteraction({
      isButton: () => false,
      isModalSubmit: () => true,
      customId: `modal_register_main_${tournamentId}`,
      guildId: "guild-1",
      user: { id: captainId },
      fields: { getTextInputValue: () => "DupCap" },
      deferReply: mockDeferReply,
      editReply: mockEditReply,
      client: { channels: { fetch: vi.fn().mockResolvedValue(null) } },
    } as never);

    expect(mockEditReply).toHaveBeenCalledWith({
      content: expect.stringContaining("déjà capitaine"),
    });
  });

  it.each([
    {
      label: "AUTO-02: inscriptions fermées entre le modal et la soumission (REGISTRATION_CLOSED) ➜ message closed",
      rpcResult: { data: null, error: { code: "P0001", message: "REGISTRATION_CLOSED" } },
      expected: "inscriptions sont terminées",
    },
    {
      label: "REG-06: résultat create_team_with_members hors contrat ➜ erreur générique, aucune annonce",
      rpcResult: { data: [], error: null },
      expected: "Une erreur est survenue",
    },
  ])("$label", async ({ rpcResult, expected }) => {
    const tournamentId = `tourney-${expected.length}`;
    const mockChannelSend = vi.fn().mockResolvedValue(undefined);
    (supabase.rpc as ReturnType<typeof vi.fn>).mockResolvedValue(rpcResult);
    (supabase.from as ReturnType<typeof vi.fn>).mockImplementation((table: string) => {
      if (table === "organization_integrations") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { organization_id: "org-1", external_id: "guild-1", enabled: true, config: {} },
            error: null,
          }),
        };
      }
      if (table === "organizations") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: "org-1", slug: "org-1", name: "Org", language: "fr" }, error: null }),
        };
      }
      if (table === "tournaments") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: tournamentId,
              organization_id: "org-1",
              status: "REGISTRATION",
              is_registration_open: true,
              language: "fr",
              participation_mode: "FFA",
              team_size: null,
              player_id_type: "NONE",
              player_id_required: false,
              discord_config: { registration_channel_id: "ch-reg-1", modules: { announce_team_registered: true } },
            },
            error: null,
          }),
        };
      }
      if (table === "teams") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ count: 0, error: null }) }),
          }),
        };
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: null, error: null }),
      };
    });

    const mockEditReply = vi.fn().mockResolvedValue(undefined);
    await RegistrationService.handleInteraction({
      isButton: () => false,
      isModalSubmit: () => true,
      customId: `modal_register_main_${tournamentId}`,
      guildId: "guild-1",
      user: { id: "captain-race" },
      fields: { getTextInputValue: () => "LateSquad" },
      deferReply: vi.fn().mockResolvedValue(undefined),
      editReply: mockEditReply,
      client: {
        channels: {
          fetch: vi.fn().mockResolvedValue({ id: "ch-reg-1", guildId: "guild-1", isTextBased: () => true, send: mockChannelSend }),
        },
      },
    } as never);

    expect(supabase.rpc).toHaveBeenCalledWith("create_team_with_members", expect.objectContaining({ p_tournament_id: tournamentId }));
    expect(mockEditReply).toHaveBeenCalledWith({ content: expect.stringContaining(expected) });
    expect(mockChannelSend).not.toHaveBeenCalled();
  });

  it("should localize modal in French when tournament language is fr", async () => {
    const tournamentId = "tourney-fr";
    const mockShowModal = vi.fn().mockResolvedValue(undefined);
    const mockInteraction = {
      isButton: () => true,
      isModalSubmit: () => false,
      customId: `btn_register_${tournamentId}`,
      guildId: "guild-fr",
      showModal: mockShowModal,
    };

    (supabase.from as any).mockImplementation((table: string) => {
      if (table === "organization_integrations") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { organization_id: "org-fr", external_id: "guild-fr", enabled: true, config: {} },
            error: null,
          }),
        };
      }
      if (table === "organizations") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: "org-fr", slug: "org-fr", name: "Org FR", language: "fr" },
            error: null,
          }),
        };
      }
      if (table === "tournaments") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: tournamentId,
              organization_id: "org-fr",
              status: "REGISTRATION",
              is_registration_open: true,
              language: "fr",
            },
            error: null,
          }),
        };
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: null, error: null }),
      };
    });

    await RegistrationService.handleInteraction(mockInteraction as any);
    expect(mockShowModal).toHaveBeenCalledTimes(1);
    const modalData = mockShowModal.mock.calls[0]?.[0]?.data;
    expect(modalData?.title).toBe("Inscription - Roster Principal");
  });

  it("REG-13: verrouille la modale sur MULTILINE_ROSTER pour un tournoi 5v5 (RIOT_ID) et inscrit 5 titulaires", async () => {
    const tournamentId = "tourney-5v5";
    const mockShowModal = vi.fn().mockResolvedValue(undefined);
    const mockReply = vi.fn().mockResolvedValue(undefined);

    (supabase.from as ReturnType<typeof vi.fn>).mockImplementation((table: string) => {
      if (table === "organization_integrations") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { organization_id: "org-1", external_id: "guild-1", enabled: true, config: {} },
            error: null,
          }),
        };
      }
      if (table === "organizations") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: "org-1", slug: "org-1", name: "Org 1", language: "fr" },
            error: null,
          }),
        };
      }
      if (table === "tournaments") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: tournamentId,
              organization_id: "org-1",
              status: "REGISTRATION",
              is_registration_open: true,
              language: "fr",
              participation_mode: "TEAM",
              team_size: 5,
              player_id_type: "RIOT_ID",
              player_id_required: true,
              discord_config: { registration_modal_mode: "INDIVIDUAL_FIELDS" },
            },
            error: null,
          }),
        };
      }
      if (table === "teams") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ count: 0, error: null }),
            }),
          }),
        };
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: null, error: null }),
      };
    });

    await RegistrationService.handleInteraction({
      isButton: () => true,
      isModalSubmit: () => false,
      customId: `btn_register_${tournamentId}`,
      guildId: "guild-1",
      showModal: mockShowModal,
    } as never);

    expect(mockShowModal).toHaveBeenCalledTimes(1);
    const modal = mockShowModal.mock.calls[0]?.[0];
    // 2 champs seulement : team_name + roster_lines (Paragraph)
    expect(modal?.components).toHaveLength(2);
    expect(modal?.components?.[1]?.components?.[0]?.data?.custom_id).toBe("roster_lines");

    // Soumission de 5 joueurs valides en multiligne
    await RegistrationService.handleInteraction({
      isButton: () => false,
      isModalSubmit: () => true,
      customId: `modal_register_main_${tournamentId}`,
      guildId: "guild-1",
      user: { id: "cap-5v5" },
      fields: {
        getTextInputValue: (id: string) =>
          id === "team_name"
            ? "Valorant Five"
            : "Jett | Jett#EUW\nSova | Sova#EUW\nOmen | Omen#EUW\nSage | Sage#EUW\nKilljoy | KJ#EUW",
      },
      reply: mockReply,
    } as never);

    expect(mockReply).toHaveBeenCalledTimes(1);
    expect(mockReply.mock.calls[0]?.[0]?.content).toContain("Valorant Five");
  });

  it("REG-13: mode FFA + NONE ouvre une modale solo 1 champ et finalise directement sans étape remplaçants", async () => {
    const tournamentId = "tourney-ffa";
    const mockShowModal = vi.fn().mockResolvedValue(undefined);
    const mockDeferReply = vi.fn().mockResolvedValue(undefined);
    const mockEditReply = vi.fn().mockResolvedValue(undefined);
    (supabase.rpc as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [{ id: "ffa-team-1", tournament_id: tournamentId, name: "SoloKing", captain_discord_id: "u-ffa", is_checked_in: false }],
      error: null,
    });

    (supabase.from as ReturnType<typeof vi.fn>).mockImplementation((table: string) => {
      if (table === "organization_integrations") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { organization_id: "org-1", external_id: "guild-1", enabled: true, config: {} },
            error: null,
          }),
        };
      }
      if (table === "organizations") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: "org-1", slug: "org-1", name: "Org 1", language: "fr" },
            error: null,
          }),
        };
      }
      if (table === "tournaments") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: tournamentId,
              organization_id: "org-1",
              status: "REGISTRATION",
              is_registration_open: true,
              language: "fr",
              participation_mode: "FFA",
              team_size: null,
              player_id_type: "NONE",
              player_id_required: false,
              discord_config: { modules: { rename_captain_nickname: false, assign_captain_role: false } },
            },
            error: null,
          }),
        };
      }
      if (table === "teams") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ count: 0, error: null }),
            }),
          }),
        };
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: null, error: null }),
      };
    });

    await RegistrationService.handleInteraction({
      isButton: () => true,
      isModalSubmit: () => false,
      customId: `btn_register_${tournamentId}`,
      guildId: "guild-1",
      showModal: mockShowModal,
    } as never);
    const modal = mockShowModal.mock.calls[0]?.[0];
    expect(modal?.components).toHaveLength(1);
    expect(modal?.components?.[0]?.components?.[0]?.data?.custom_id).toBe("ffa_player");

    await RegistrationService.handleInteraction({
      isButton: () => false,
      isModalSubmit: () => true,
      customId: `modal_register_main_${tournamentId}`,
      guildId: "guild-1",
      user: { id: "u-ffa" },
      fields: { getTextInputValue: () => "SoloKing" },
      deferReply: mockDeferReply,
      editReply: mockEditReply,
      client: { channels: { fetch: vi.fn().mockResolvedValue(null) } },
    } as never);

    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).toHaveBeenCalledWith("create_team_with_members", {
      p_tournament_id: tournamentId,
      p_name: "SoloKing",
      p_captain_discord_id: "u-ffa",
      p_is_checked_in: false,
      p_members: [
        {
          user_id: "u-ffa",
          ingame_name: "SoloKing",
          is_captain: true,
          friend_code: "",
        },
      ],
    });
    const embedFields = mockEditReply.mock.calls[0]?.[0]?.embeds?.[0]?.fields;
    expect(embedFields?.[0]?.value).toBe("Désactivé");
    expect(embedFields?.[1]?.value).toBe("Désactivé");
  });

  it("AUD-SEC-01: refuse btn_register et modal_register_main provenant d'un autre serveur et bloque l'annonce cross-guild", async () => {
    const mockReply = vi.fn().mockResolvedValue(undefined);
    const mockShowModal = vi.fn().mockResolvedValue(undefined);

    mockRegistrationTables({
      tournament: {
        id: "tourney-victim",
        organization_id: "org-victim",
        name: "Victim Cup",
        description: "",
      },
      guildOrg: { guildId: "guild-attacker", orgId: "org-attacker", enabled: true },
    });

    await RegistrationService.handleInteraction({
      isButton: () => true,
      isModalSubmit: () => false,
      customId: "btn_register_tourney-victim",
      guildId: "guild-attacker",
      reply: mockReply,
      showModal: mockShowModal,
    } as never);
    expect(mockShowModal).not.toHaveBeenCalled();
    expect(mockReply).toHaveBeenCalledWith({
      content: "❌ Tournoi introuvable ou accès non autorisé.",
      ephemeral: true,
    });

    mockReply.mockClear();
    await RegistrationService.handleInteraction({
      isButton: () => false,
      isModalSubmit: () => true,
      customId: "modal_register_main_tourney-victim",
      guildId: "guild-attacker",
      user: { id: "u-attacker" },
      reply: mockReply,
      fields: { getTextInputValue: () => "Team" },
    } as never);
    expect(mockReply).toHaveBeenCalledWith({
      content: "❌ Tournoi introuvable ou accès non autorisé.",
      ephemeral: true,
    });
  });

  it("AUD-CLN-01: rejette explicitement l'ajout de remplaçants qui dépasserait TEAM_MEMBERS_MAX sans troncature silencieuse", async () => {
    const tournamentId = "tourney-max-subs";
    const mockReply = vi.fn().mockResolvedValue(undefined);
    const mockDeferReply = vi.fn().mockResolvedValue(undefined);
    const mockTeamsInsert = vi.fn();

    (supabase.from as ReturnType<typeof vi.fn>).mockImplementation((table: string) => {
      if (table === "organization_integrations") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { organization_id: "org-1", external_id: "guild-1", enabled: true, config: {} },
            error: null,
          }),
        };
      }
      if (table === "organizations") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: "org-1", slug: "org-1", name: "Org 1", language: "fr" },
            error: null,
          }),
        };
      }
      if (table === "tournaments") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: tournamentId,
              organization_id: "org-1",
              status: "REGISTRATION",
              is_registration_open: true,
              language: "fr",
              participation_mode: "TEAM",
              team_size: 5,
              player_id_type: "NONE",
              player_id_required: false,
              discord_config: { registration_modal_mode: "MULTILINE_ROSTER" },
            },
            error: null,
          }),
        };
      }
      if (table === "teams") {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ count: 0, error: null }),
            }),
          }),
          insert: mockTeamsInsert,
        };
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: null, error: null }),
      };
    });

    // 1. Soumettre 9 titulaires valides en multiligne (9 < TEAM_MEMBERS_MAX = 10)
    const ninePlayers = Array.from({ length: 9 }, (_, i) => `Player${i + 1}`).join("\n");
    await RegistrationService.handleInteraction({
      isButton: () => false,
      isModalSubmit: () => true,
      customId: `modal_register_main_${tournamentId}`,
      guildId: "guild-1",
      user: { id: "cap-overflow" },
      fields: {
        getTextInputValue: (id: string) => (id === "team_name" ? "Big Squad" : ninePlayers),
      },
      reply: mockReply,
    } as never);
    expect(mockReply).toHaveBeenCalledTimes(1);
    expect(mockReply.mock.calls[0]?.[0]?.content).toContain("Big Squad");

    // 2. Tenter d'ajouter 2 remplaçants (9 + 2 = 11 > 10) ➜ refus explicite, zéro insertion
    mockReply.mockClear();
    await RegistrationService.handleInteraction({
      isButton: () => false,
      isModalSubmit: () => true,
      customId: `modal_register_subs_${tournamentId}`,
      guildId: "guild-1",
      user: { id: "cap-overflow" },
      fields: {
        getTextInputValue: (id: string) => (id === "sub1" ? "SubOne" : "SubTwo"),
      },
      reply: mockReply,
      deferReply: mockDeferReply,
    } as never);

    expect(mockTeamsInsert).not.toHaveBeenCalled();
    expect(mockDeferReply).not.toHaveBeenCalled();
    expect(mockReply).toHaveBeenCalledWith({
      content: "❌ Le nombre maximal de joueurs par équipe (10) est dépassé.",
      ephemeral: true,
    });
  });

  it("AUTO-02: ferme Discord dès is_registration_open=false en AUTO, refuse null en MANUAL, et ouvre en MANUAL malgré checkin_start_at dépassée", async () => {
    const tournamentId = "tourney-auto-02";
    const past = "2020-01-01T10:00:00Z";
    const future = "2030-01-01T10:00:00Z";

    const runRegisterClick = async (tourneyRow: Record<string, unknown>) => {
      const mockReply = vi.fn().mockResolvedValue(undefined);
      const mockShowModal = vi.fn().mockResolvedValue(undefined);
      (supabase.from as ReturnType<typeof vi.fn>).mockImplementation((table: string) => {
        if (table === "organization_integrations") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { organization_id: "org-1", external_id: "guild-1", enabled: true, config: {} },
              error: null,
            }),
          };
        }
        if (table === "organizations") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { id: "org-1", slug: "org-1", name: "Org 1", language: "fr" },
              error: null,
            }),
          };
        }
        if (table === "tournaments") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            single: vi.fn().mockResolvedValue({ data: tourneyRow, error: null }),
          };
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: null, error: null }),
        };
      });

      await RegistrationService.handleInteraction({
        isButton: () => true,
        isModalSubmit: () => false,
        customId: `btn_register_${tournamentId}`,
        guildId: "guild-1",
        user: { id: "cap-1" },
        reply: mockReply,
        showModal: mockShowModal,
      } as never);
      return { mockReply, mockShowModal };
    };

    // 1. Mode AUTO mais fermé manuellement par le TO (is_registration_open = false) ➜ refus Discord
    const autoClosed = await runRegisterClick({
      id: tournamentId,
      organization_id: "org-1",
      status: "REGISTRATION",
      is_registration_open: false,
      checkin_start_at: future,
      automation_settings: {
        registration_mode: "AUTO",
        checkin_mode: "REQUIRED_AUTO",
        score_validation: "CAPTAINS_REPORT",
        bracket_progression: "AUTO",
      },
      language: "fr",
    });
    expect(autoClosed.mockShowModal).not.toHaveBeenCalled();
    expect(autoClosed.mockReply).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true }));

    // 2. Mode MANUAL avec is_registration_open = null ➜ fail-closed (refus Discord)
    const manualNull = await runRegisterClick({
      id: tournamentId,
      organization_id: "org-1",
      status: "REGISTRATION",
      is_registration_open: null,
      checkin_start_at: future,
      automation_settings: {
        registration_mode: "MANUAL",
        checkin_mode: "REQUIRED_MANUAL",
        score_validation: "TO_APPROVAL_ONLY",
        bracket_progression: "MANUAL",
      },
      language: "fr",
    });
    expect(manualNull.mockShowModal).not.toHaveBeenCalled();
    expect(manualNull.mockReply).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true }));

    // 3. Mode MANUAL avec is_registration_open = true et checkin_start_at passée ➜ ouvre la modale Discord
    const manualOpen = await runRegisterClick({
      id: tournamentId,
      organization_id: "org-1",
      status: "REGISTRATION",
      is_registration_open: true,
      checkin_start_at: past,
      automation_settings: {
        registration_mode: "MANUAL",
        checkin_mode: "REQUIRED_MANUAL",
        score_validation: "TO_APPROVAL_ONLY",
        bracket_progression: "MANUAL",
      },
      language: "fr",
    });
    expect(manualOpen.mockShowModal).toHaveBeenCalledTimes(1);
    expect(manualOpen.mockReply).not.toHaveBeenCalled();
  });
});

