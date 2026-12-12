import { describe, expect, it } from "vitest";
import { readAdvanceResponse, readDiscordOptions, readOrganizationSettings } from "../botResponses";

describe("readDiscordOptions", () => {
  it("garde les salons/rôles valides et retire les champs en trop", () => {
    expect(readDiscordOptions([{ id: "1", name: "général", type: 0 }])).toEqual([{ id: "1", name: "général" }]);
  });

  it("ignore les entrées mal formées sans perdre les autres", () => {
    expect(readDiscordOptions([{ id: "1", name: "a" }, { id: 2, name: "b" }, null, { name: "c" }, { id: "", name: "d" }])).toEqual([
      { id: "1", name: "a" },
    ]);
  });

  it("corps qui n'est pas une liste (erreur JSON du bot) ➜ liste vide", () => {
    expect(readDiscordOptions({ error: "Bot offline" })).toEqual([]);
    expect(readDiscordOptions(null)).toEqual([]);
  });
});

describe("readOrganizationSettings", () => {
  it("accepte les champs nuls renvoyés par la base", () => {
    expect(
      readOrganizationSettings({ language: "en", invite_url: null, discordEnabled: true, discordGuildId: null, discordConfig: { to_role_id: "9" }, id: "org" }),
    ).toEqual({ language: "en", invite_url: null, discordEnabled: true, discordGuildId: null, discordConfig: { to_role_id: "9" } });
  });

  it("forme inattendue ➜ null (affiché comme une erreur du bot)", () => {
    expect(readOrganizationSettings(null)).toBeNull();
    expect(readOrganizationSettings({ discordEnabled: "yes" })).toBeNull();
    expect(readOrganizationSettings([])).toBeNull();
  });
});

describe("readAdvanceResponse", () => {
  it("lit une ronde suisse générée", () => {
    expect(readAdvanceResponse({ nextRoundGenerated: true, nextRound: 3 })).toEqual({ nextRoundGenerated: true, nextRound: 3 });
  });

  it("lit le nombre d'équipes avancées", () => {
    expect(readAdvanceResponse({ advancedCount: 2, message: "ok" })).toEqual({ advancedCount: 2 });
  });

  it("valeurs invalides ignorées champ par champ, corps illisible ➜ rien à avancer", () => {
    expect(readAdvanceResponse({ advancedCount: -1, nextRoundGenerated: true, nextRound: "3" })).toEqual({ nextRoundGenerated: true });
    expect(readAdvanceResponse(null)).toEqual({});
  });
});
