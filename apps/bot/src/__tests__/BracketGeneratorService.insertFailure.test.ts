import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSupabase } from "./helpers/fakeSupabase";

// #182 : un échec d'insertion du bracket passe par le logger structuré (stderr), jamais par console.error.
const db = vi.hoisted(() => ({ current: null as FakeSupabase | null }));
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));

vi.mock("../lib/supabase", () => ({
  supabase: {
    from: (table: string) => {
      if (!db.current) throw new Error("FakeSupabase non initialisé");
      return db.current.from(table);
    },
  },
}));
vi.mock("../utils/logger", () => ({ logger: log }));

import { BracketGeneratorService } from "../services/BracketGeneratorService";

const INSERT_ERROR = { code: "23503", message: "insert or update on table matches violates foreign key" };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("BracketGeneratorService — échec d'insertion des matchs (#182)", () => {
  it.each(["SINGLE_ELIM", "DOUBLE_ELIM"] as const)("%s : logger.error reçoit l'erreur PostgREST complète", async (format) => {
    db.current = new FakeSupabase({
      phases: [{ id: "phase-1", format }],
      phase_teams: [1, 2, 3, 4].map((seed) => ({ phase_id: "phase-1", team_id: `t${seed}`, seed })),
      matches: [],
    });
    db.current.tableErrors.matches = INSERT_ERROR;
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(BracketGeneratorService.generateBracket("phase-1", 4)).rejects.toThrow("L'insertion de l'arbre a échoué.");

    expect(log.error).toHaveBeenCalledWith(expect.stringContaining("Bulk Insert Matches"), INSERT_ERROR);
    expect(consoleSpy).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });
});
