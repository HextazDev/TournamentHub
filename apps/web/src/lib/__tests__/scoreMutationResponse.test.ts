import { describe, expect, it } from "vitest";
import { BRACKET_PROGRESSION_FAILED, STANDINGS_RECALC_FAILED, hasProgressionWarning, hasStandingsWarning } from "@hub/shared";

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

// LB-10 (#191) : le recalcul du classement de poule en échec est signalé par `standingsWarning`, indépendamment de la progression.
describe("hasStandingsWarning (LB-10)", () => {
  it("détecte l'échec du recalcul du classement signalé par le bot", () => {
    expect(hasStandingsWarning({ message: "x", standingsWarning: STANDINGS_RECALC_FAILED, integrationWarnings: [] })).toBe(true);
  });

  it("classement recalculé (champ absent) ➜ pas d'avertissement", () => {
    expect(hasStandingsWarning({ message: "Score forced and bracket updated", integrationWarnings: [] })).toBe(false);
  });

  it("les deux avertissements sont lus indépendamment l'un de l'autre", () => {
    const both = { progressionWarning: BRACKET_PROGRESSION_FAILED, standingsWarning: STANDINGS_RECALC_FAILED };
    expect(hasProgressionWarning(both)).toBe(true);
    expect(hasStandingsWarning(both)).toBe(true);
    expect(hasStandingsWarning({ standingsWarning: STANDINGS_RECALC_FAILED, progressionWarning: "SOMETHING_ELSE" })).toBe(true);
    expect(hasProgressionWarning({ progressionWarning: BRACKET_PROGRESSION_FAILED, standingsWarning: "SOMETHING_ELSE" })).toBe(true);
  });

  it("réponse illisible ou valeur inattendue ➜ pas d'avertissement", () => {
    expect(hasStandingsWarning(null)).toBe(false);
    expect(hasStandingsWarning({ standingsWarning: "SOMETHING_ELSE" })).toBe(false);
  });
});
