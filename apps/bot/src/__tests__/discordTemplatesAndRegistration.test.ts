import { describe, expect, it } from "vitest";
import {
  DEFAULT_DISCORD_MODULES,
  DISCORD_TEMPLATE_MAX_LENGTH,
  DiscordIntegrationConfigSchema,
  DiscordModulesConfigSchema,
  DiscordRegistrationModalModeSchema,
  DiscordTemplatesConfigSchema,
  UpdateTournamentSettingsSchema,
  isDiscordModalModeLocked,
  mergeTournamentDiscordConfig,
  parseDiscordMultilineRoster,
  parseDiscordPlayerInput,
  readTournamentDiscordConfig,
  renderAnnouncementTemplate,
  resolveEffectiveDiscordModalMode,
  sanitizeDiscordMentions,
} from "@hub/shared";

describe("Discord templates, anti-mention & modular config (#142)", () => {
  it("DISC-19: neutralise @everyone, @here et les mentions de rôle/membre tout en préservant les timestamps Discord", () => {
    const raw = "Salut @everyone et @HERE ! Ping <@&123456789012345678> <@111222333444555666> <@!999888777666555444> fin <t:1700000000:R>";
    const sanitized = sanitizeDiscordMentions(raw);

    expect(sanitized).not.toMatch(/@everyone/i);
    expect(sanitized).not.toMatch(/@here/i);
    expect(sanitized).not.toContain("<@&123456789012345678>");
    expect(sanitized).not.toContain("<@111222333444555666>");
    expect(sanitized).not.toContain("<@!999888777666555444>");
    expect(sanitized).toContain("<t:1700000000:R>");
  });

  it("DISC-19: substitue les variables en un seul passage sans ré-expansion ni injection de mentions", () => {
    const rendered = renderAnnouncementTemplate(
      "Nouvelle équipe **{teamName}** ({teamCount}) sur {tournamentName}\n{roster}\n{url} {unknownVar}",
      {
        tournamentName: "Spring Cup",
        teamName: "@everyone {url} <@&999999999999999999>",
        roster: "• Alice @here\n• Bob <@123456789012345678>",
        teamCount: 7,
        url: "https://hub.example/org/tournaments/1",
      },
    );

    expect(rendered).toContain("Spring Cup");
    expect(rendered).toContain("(7)");
    expect(rendered).toContain("https://hub.example/org/tournaments/1");
    expect(rendered).toContain("{unknownVar}");
    // Single-pass: {url} inside teamName must NOT be expanded to the URL a second time
    expect(rendered.match(/https:\/\/hub\.example\/org\/tournaments\/1/g)).toHaveLength(1);
    expect(rendered).not.toMatch(/@everyone/i);
    expect(rendered).not.toMatch(/@here/i);
    expect(rendered).not.toContain("<@&999999999999999999>");
    expect(rendered).not.toContain("<@123456789012345678>");
  });

  it("DISC-19: neutralise aussi les mentions brutes placées dans le template lui-même, les mentions recomposées inter-frontières et gère les variables nulles", () => {
    const rendered = renderAnnouncementTemplate(
      "Clôture @everyone : @{teamName} <@&{roleId}> <@{userId}> {tournamentName} — {winner} ({url}) <t:1700000000:R>",
      {
        teamName: "everyone",
        roleId: "123456789012345678",
        userId: "987654321098765432",
        tournamentName: "Cup",
        winner: null,
        url: undefined,
      },
    );
    expect(rendered).not.toMatch(/@everyone/i);
    expect(rendered).not.toContain("<@&123456789012345678>");
    expect(rendered).not.toContain("<@987654321098765432>");
    expect(rendered).toContain("<t:1700000000:R>");
    expect(rendered).toContain("Cup");
    expect(rendered).toContain("()");
  });

  it("DISC-20: assure la rétrocompatibilité totale de readTournamentDiscordConfig et purge les clés sales dans mergeTournamentDiscordConfig", () => {
    const legacy = readTournamentDiscordConfig({});
    expect(legacy.modules).toEqual(DEFAULT_DISCORD_MODULES);
    expect(Object.values(legacy.modules).every((v) => v === true)).toBe(true);
    expect(legacy.templates).toEqual({
      registration_open: null,
      team_registered: null,
      checkin: null,
      match_result: null,
      tournament_end: null,
    });
    expect(legacy.registration_modal_mode).toBe("INDIVIDUAL_FIELDS");
    expect(legacy.end_announcement_message_id).toBeNull();

    const merged = mergeTournamentDiscordConfig(
      {
        registration_channel_id: "111111111111111111",
        modules: { announce_checkin: false, polluted_key: "bad" },
        templates: { match_result: "Match: {team1} vs {team2}", unknown_tpl: "stale" },
      },
      {
        modules: { rename_captain_nickname: false },
        templates: { match_result: "", tournament_end: "GG {winner} !" },
        registration_modal_mode: "MULTILINE_ROSTER",
        end_announcement_message_id: "222222222222222222",
      },
    );

    expect(merged.modules).toEqual({ announce_checkin: false, rename_captain_nickname: false });
    expect(merged.templates).toEqual({ tournament_end: "GG {winner} !" });

    const readBack = readTournamentDiscordConfig(merged);
    expect(readBack.registration_channel_id).toBe("111111111111111111");
    expect(readBack.modules.announce_checkin).toBe(false);
    expect(readBack.modules.rename_captain_nickname).toBe(false);
    expect(readBack.modules.assign_captain_role).toBe(true);
    expect(readBack.templates.match_result).toBeNull();
    expect(readBack.templates.tournament_end).toBe("GG {winner} !");
    expect(readBack.registration_modal_mode).toBe("MULTILINE_ROSTER");
    expect(readBack.end_announcement_message_id).toBe("222222222222222222");
  });

  it("valide strictement les schémas Zod des modules, templates et paramètres", () => {
    expect(DiscordModulesConfigSchema.safeParse({ announce_checkin: false }).success).toBe(true);
    expect(DiscordModulesConfigSchema.safeParse({ unknown_toggle: true }).success).toBe(false);

    expect(
      DiscordTemplatesConfigSchema.safeParse({
        registration_open: "Ligne 1\nLigne 2 {tournamentName}",
      }).success,
    ).toBe(true);
    expect(
      DiscordTemplatesConfigSchema.safeParse({
        registration_open: "a".repeat(DISCORD_TEMPLATE_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
    expect(
      DiscordTemplatesConfigSchema.safeParse({
        registration_open: "Bad\u0000Control",
      }).success,
    ).toBe(false);

    expect(DiscordRegistrationModalModeSchema.safeParse("INDIVIDUAL_FIELDS").success).toBe(true);
    expect(DiscordRegistrationModalModeSchema.safeParse("MULTILINE_ROSTER").success).toBe(true);
    expect(DiscordRegistrationModalModeSchema.safeParse("INVALID").success).toBe(false);

    expect(
      DiscordIntegrationConfigSchema.safeParse({
        registration_channel_id: "111111111111111111",
        modules: { auto_create_channels: false },
      }).success,
    ).toBe(true);
    expect(
      DiscordIntegrationConfigSchema.safeParse({
        secret_token: "nope",
      }).success,
    ).toBe(false);

    expect(
      UpdateTournamentSettingsSchema.safeParse({
        discord_modules: { announce_match_results: false },
        discord_templates: { tournament_end: "Bravo {winner} !" },
        discord_registration_modal_mode: "MULTILINE_ROSTER",
      }).success,
    ).toBe(true);
  });
});

describe("Discord registration parser & modal mode locking (REG-02 / REG-13)", () => {
  it("REG-13: verrouille le mode de modale sur MULTILINE_ROSTER dès que team_size > 4 (hors FFA)", () => {
    expect(isDiscordModalModeLocked({ participation_mode: "TEAM", team_size: 4 })).toBe(false);
    expect(isDiscordModalModeLocked({ participation_mode: "TEAM", team_size: 5 })).toBe(true);
    expect(isDiscordModalModeLocked({ participation_mode: "FFA", team_size: null })).toBe(false);

    expect(resolveEffectiveDiscordModalMode("INDIVIDUAL_FIELDS", { participation_mode: "TEAM", team_size: 4 })).toBe(
      "INDIVIDUAL_FIELDS",
    );
    expect(resolveEffectiveDiscordModalMode("INDIVIDUAL_FIELDS", { participation_mode: "TEAM", team_size: 5 })).toBe(
      "MULTILINE_ROSTER",
    );
    expect(resolveEffectiveDiscordModalMode("MULTILINE_ROSTER", { participation_mode: "TEAM", team_size: 3 })).toBe(
      "MULTILINE_ROSTER",
    );
    expect(resolveEffectiveDiscordModalMode("MULTILINE_ROSTER", { participation_mode: "FFA", team_size: null })).toBe(
      "INDIVIDUAL_FIELDS",
    );
  });

  it("REG-02: parse un joueur en mode NONE (pseudo seul, sans Code Ami Switch)", () => {
    const res = parseDiscordPlayerInput("Shiver", { type: "NONE", required: false });
    expect(res).toEqual({ ok: true, player: { name: "Shiver", friendCode: "" } });

    const empty = parseDiscordPlayerInput("   ", { type: "NONE", required: false });
    expect(empty.ok).toBe(false);
  });

  it("REG-02: parse un joueur en mode SWITCH_FC (obligatoire ou facultatif, formats espace/tiret/pipe)", () => {
    const cfgReq = { type: "SWITCH_FC" as const, required: true };
    expect(parseDiscordPlayerInput("Frye sw-1234-5678-9012", cfgReq)).toEqual({
      ok: true,
      player: { name: "Frye", friendCode: "SW-1234-5678-9012" },
    });
    expect(parseDiscordPlayerInput("Frye - SW-1234-5678-9012", cfgReq)).toEqual({
      ok: true,
      player: { name: "Frye", friendCode: "SW-1234-5678-9012" },
    });
    expect(parseDiscordPlayerInput("Frye | sw-1234-5678-9012", cfgReq)).toEqual({
      ok: true,
      player: { name: "Frye", friendCode: "SW-1234-5678-9012" },
    });
    expect(parseDiscordPlayerInput("Frye", cfgReq).ok).toBe(false);
    expect(parseDiscordPlayerInput("Frye SW-1234", cfgReq).ok).toBe(false);

    const cfgOpt = { type: "SWITCH_FC" as const, required: false };
    expect(parseDiscordPlayerInput("Frye", cfgOpt)).toEqual({
      ok: true,
      player: { name: "Frye", friendCode: "" },
    });
    expect(parseDiscordPlayerInput("Frye | bad-fc", cfgOpt).ok).toBe(false);
  });

  it("REG-13: parse les identifiants RIOT_ID, EPIC_ID, STEAM_ID, PSN, XBOX_GT et CUSTOM (obligatoire et facultatif)", () => {
    expect(parseDiscordPlayerInput("Jett | Jett#EUW", { type: "RIOT_ID", required: true })).toEqual({
      ok: true,
      player: { name: "Jett", friendCode: "Jett#EUW" },
    });
    expect(parseDiscordPlayerInput("Jett Jett#EUW", { type: "RIOT_ID", required: true })).toEqual({
      ok: true,
      player: { name: "Jett", friendCode: "Jett#EUW" },
    });
    expect(parseDiscordPlayerInput("Jett", { type: "RIOT_ID", required: true }).ok).toBe(false);
    expect(parseDiscordPlayerInput("Jett", { type: "RIOT_ID", required: false })).toEqual({
      ok: true,
      player: { name: "Jett", friendCode: "" },
    });

    for (const type of ["EPIC_ID", "STEAM_ID", "PSN", "XBOX_GT", "CUSTOM"] as const) {
      expect(parseDiscordPlayerInput("Player1 | ID_12345", { type, required: true })).toEqual({
        ok: true,
        player: { name: "Player1", friendCode: "ID_12345" },
      });
      expect(parseDiscordPlayerInput("Player1 - ID_12345", { type, required: true })).toEqual({
        ok: true,
        player: { name: "Player1", friendCode: "ID_12345" },
      });
      expect(parseDiscordPlayerInput("Player1", { type, required: true }).ok).toBe(false);
      expect(parseDiscordPlayerInput("Player1", { type, required: false })).toEqual({
        ok: true,
        player: { name: "Player1", friendCode: "" },
      });
    }
  });

  it("REG-13: parse un roster multiligne (5v5), ignore les lignes vides et remonte les erreurs ligne par ligne", () => {
    const valid = parseDiscordMultilineRoster(
      "P1 | P1#EUW\n\nP2 | P2#EUW\nP3 | P3#EUW\nP4 | P4#EUW\nP5 | P5#EUW\n",
      { type: "RIOT_ID", required: true },
    );
    expect(valid.errors).toEqual([]);
    expect(valid.players).toHaveLength(5);
    expect(valid.players[4]).toEqual({ name: "P5", friendCode: "P5#EUW" });

    const invalid = parseDiscordMultilineRoster(
      "P1 | SW-1111-2222-3333\nP2 | BAD\nP3",
      { type: "SWITCH_FC", required: true },
    );
    expect(invalid.players).toHaveLength(1);
    expect(invalid.errors).toHaveLength(2);
    expect(invalid.errors[0]?.line).toBe(2);
    expect(invalid.errors[1]?.line).toBe(3);
  });
});
