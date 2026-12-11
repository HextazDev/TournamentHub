import { describe, expect, it } from "vitest";
import { BRACKET_PROGRESSION_FAILED, hasProgressionWarning } from "@hub/shared";

// SCR-07 (#179) : le back-office et le capitaine affichent un avertissement (et non un succès) quand le bot
// renvoie `progressionWarning` ; toute autre réponse d'un 2xx reste un succès, le score étant déjà enregistré.
describe("hasProgressionWarning (SCR-07)", () => {
  it("détecte l'échec de progression signalé par le bot", () => {
    expect(hasProgressionWarning({ message: "x", progressionWarning: BRACKET_PROGRESSION_FAILED, integrationWarnings: [] })).toBe(true);
  });

  it("progression réussie (champ absent) ➜ pas d'avertissement", () => {
    expect(hasProgressionWarning({ message: "Score forced and bracket updated", integrationWarnings: [] })).toBe(false);
  });

  it("réponse illisible ou valeur inattendue ➜ pas d'avertissement (pas de faux échec)", () => {
    expect(hasProgressionWarning(null)).toBe(false);
    expect(hasProgressionWarning("oops")).toBe(false);
    expect(hasProgressionWarning({ progressionWarning: "SOMETHING_ELSE" })).toBe(false);
  });
});
