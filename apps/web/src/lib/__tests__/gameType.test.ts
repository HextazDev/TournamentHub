import { describe, expect, it } from "vitest";
import { formatGameType, formatPlatform, formatTeamCount, formatTeamSizeBadge, isKnownGameType } from "../gameType";

describe("formatGameType (#135 / #20) : affichage multi-jeux sans mention Splatoon codée en dur", () => {
  it("renvoie le libellé générique traduit pour GENERIC, null ou chaîne vide", () => {
    expect(formatGameType("GENERIC", "fr")).toBe("Multi-jeux");
    expect(formatGameType("GENERIC", "en")).toBe("Multi-game");
    expect(formatGameType(null, "fr")).toBe("Multi-jeux");
    expect(formatGameType(undefined, "en")).toBe("Multi-game");
    expect(formatGameType("   ", "fr")).toBe("Multi-jeux");
  });

  it("formate proprement tous les jeux prédéfinis de KNOWN_GAME_TYPES", () => {
    expect(formatGameType("SPLATOON_3", "fr")).toBe("Splatoon 3");
    expect(formatGameType("ROCKET_LEAGUE", "en")).toBe("Rocket League");
    expect(formatGameType("SMASH_BROS", "fr")).toBe("Super Smash Bros.");
    expect(formatGameType("VALORANT", "fr")).toBe("Valorant");
    expect(formatGameType("CS2", "en")).toBe("Counter-Strike 2");
    expect(formatGameType("LEAGUE_OF_LEGENDS", "fr")).toBe("League of Legends");
    expect(formatGameType("OVERWATCH_2", "en")).toBe("Overwatch 2");
    expect(formatGameType("STREET_FIGHTER_6", "en")).toBe("Street Fighter 6");
  });

  it("formate un jeu personnalisé en préservant un nom libre ou en nettoyant un identifiant SNAKE_CASE", () => {
    expect(formatGameType("Tekken 8", "fr")).toBe("Tekken 8");
    expect(formatGameType("MARIO_KART_8", "en")).toBe("Mario Kart 8");
  });

  it("détecte si un game_type appartient aux presets connus (pré-remplissage édition)", () => {
    expect(isKnownGameType("GENERIC")).toBe(true);
    expect(isKnownGameType("CS2")).toBe(true);
    expect(isKnownGameType(null)).toBe(true);
    expect(isKnownGameType("Tekken 8")).toBe(false);
  });
});

describe("formatPlatform (#20) : libellés plateforme rétrocompatibles", () => {
  it("retombe sur Multi-plateforme / Cross-platform pour CROSSPLAY, null ou valeur absente", () => {
    expect(formatPlatform("CROSSPLAY", "fr")).toBe("Multi-plateforme");
    expect(formatPlatform("CROSSPLAY", "en")).toBe("Cross-platform");
    expect(formatPlatform(null, "fr")).toBe("Multi-plateforme");
    expect(formatPlatform(undefined, "en")).toBe("Cross-platform");
  });

  it("formate chaque plateforme supportée (y compris avec espaces périphériques)", () => {
    expect(formatPlatform("PC", "fr")).toBe("PC");
    expect(formatPlatform("  pc  ", "fr")).toBe("PC");
    expect(formatPlatform("SWITCH", "fr")).toBe("Nintendo Switch");
    expect(formatPlatform("PLAYSTATION", "en")).toBe("PlayStation");
    expect(formatPlatform("XBOX", "en")).toBe("Xbox");
  });
});

describe("formatTeamCount & formatTeamSizeBadge (#20) : TEAM avec taille minimale libre vs FFA", () => {
  it("affiche les participants sans notion d'équipe en mode FFA", () => {
    expect(formatTeamCount(16, "FFA", null, "fr")).toBe("16 Participants (FFA)");
    expect(formatTeamCount(16, "FFA", 4, "en")).toBe("16 Participants (FFA)");
    expect(formatTeamSizeBadge("FFA", null, "fr")).toBe("FFA");
  });

  it("supprime la mention codée en dur (4 joueurs) si team_size est absent en mode TEAM", () => {
    expect(formatTeamCount(8, "TEAM", null, "fr")).toBe("8 Équipes");
    expect(formatTeamCount(8, undefined, undefined, "en")).toBe("8 Teams");
    expect(formatTeamSizeBadge("TEAM", null, "fr")).toBeNull();
  });

  it("affiche la taille minimale configurée sans bloquer les remplaçants", () => {
    expect(formatTeamCount(8, "TEAM", 4, "fr")).toBe("8 Équipes (4+ joueurs)");
    expect(formatTeamCount(8, "TEAM", 4, "en")).toBe("8 Teams (4+ players)");
    expect(formatTeamCount(8, "TEAM", 1, "fr")).toBe("8 Équipes (1+ joueur)");
    expect(formatTeamCount(8, "TEAM", 1, "en")).toBe("8 Teams (1+ player)");
    expect(formatTeamSizeBadge("TEAM", 5, "fr")).toBe("5+ joueurs");
    expect(formatTeamSizeBadge("TEAM", 5, "en")).toBe("5+ players");
  });
});

