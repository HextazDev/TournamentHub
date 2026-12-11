import { describe, expect, it } from "vitest";
import type { Request } from "express";
import { getCallerDiscordId } from "../utils/caller";

// AUD-ARC-01 (#182) : une seule lecture de l'identité appelant pour tous les routeurs (CLN-05).
function req(header: unknown, adminDiscordId?: string): Request {
  return {
    headers: header === undefined ? {} : { "x-discord-user-id": header },
    ...(adminDiscordId ? { adminCheck: { discordId: adminDiscordId } } : {}),
  } as unknown as Request;
}

describe("getCallerDiscordId", () => {
  it("lit le header x-discord-user-id injecté par le proxy", () => {
    expect(getCallerDiscordId(req("123"))).toBe("123");
  });

  it("se rabat sur adminCheck quand le header est absent", () => {
    expect(getCallerDiscordId(req(undefined, "456"))).toBe("456");
  });

  it("refuse un header vide ou multiple (tableau) au lieu de le caster", () => {
    expect(getCallerDiscordId(req(""))).toBeNull();
    expect(getCallerDiscordId(req(["1", "2"]))).toBeNull();
  });
});
