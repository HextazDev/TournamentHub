import {
  KNOWN_GAME_TYPES,
  type KnownGameType,
  type ParticipationMode,
  type TournamentPlatform,
} from "@hub/shared";
import { t } from "@/i18n";
import type { Locale, TranslationKey } from "@/i18n/types";

const KNOWN_GAME_LABELS: Readonly<Record<Exclude<KnownGameType, "GENERIC">, string>> = {
  SPLATOON_3: "Splatoon 3",
  ROCKET_LEAGUE: "Rocket League",
  SMASH_BROS: "Super Smash Bros.",
  VALORANT: "Valorant",
  CS2: "Counter-Strike 2",
  LEAGUE_OF_LEGENDS: "League of Legends",
  OVERWATCH_2: "Overwatch 2",
  STREET_FIGHTER_6: "Street Fighter 6",
};

const KNOWN_GAME_LABEL_MAP: ReadonlyMap<string, string> = new Map(Object.entries(KNOWN_GAME_LABELS));
const KNOWN_GAME_SET: ReadonlySet<string> = new Set(KNOWN_GAME_TYPES);

const PLATFORM_KEYS: Readonly<Record<TournamentPlatform, TranslationKey>> = {
  CROSSPLAY: "tournaments.platform_CROSSPLAY",
  PC: "tournaments.platform_PC",
  SWITCH: "tournaments.platform_SWITCH",
  PLAYSTATION: "tournaments.platform_PLAYSTATION",
  XBOX: "tournaments.platform_XBOX",
};

const PLATFORM_KEY_MAP: ReadonlyMap<string, TranslationKey> = new Map(Object.entries(PLATFORM_KEYS));

const SNAKE_CASE_ENUM = /^[A-Z0-9]+(?:_[A-Z0-9]+)+$/;

/** Indique si la valeur `game_type` correspond à un preset connu (ou GENERIC / vide). */
export function isKnownGameType(gameType: string | null | undefined): boolean {
  const trimmed = gameType?.trim();
  if (!trimmed) return true;
  return KNOWN_GAME_SET.has(trimmed.toUpperCase());
}

/**
 * Formate le champ `game_type` d'un tournoi en libellé lisible multi-jeux.
 * Retourne le libellé générique traduit (« Multi-jeux » / « Multi-game ») pour `GENERIC` ou absence de valeur.
 */
export function formatGameType(gameType: string | null | undefined, locale: Locale): string {
  const trimmed = gameType?.trim();
  if (!trimmed || trimmed.toUpperCase() === "GENERIC") {
    return t(locale, "tournaments.game");
  }

  const known = KNOWN_GAME_LABEL_MAP.get(trimmed.toUpperCase());
  if (known) return known;

  if (SNAKE_CASE_ENUM.test(trimmed)) {
    return trimmed
      .split("_")
      .map((part) => (part.length > 0 ? `${part[0]}${part.slice(1).toLowerCase()}` : ""))
      .join(" ");
  }

  return trimmed;
}

/**
 * Formate la plateforme d'un tournoi. Retombe sur « Multi-plateforme » / « Cross-platform » par défaut.
 */
export function formatPlatform(platform: string | null | undefined, locale: Locale): string {
  const trimmed = platform?.trim();
  if (!trimmed) return t(locale, "tournaments.platform_CROSSPLAY");
  const key = PLATFORM_KEY_MAP.get(trimmed.toUpperCase());
  return t(locale, key ?? "tournaments.platform_CROSSPLAY");
}

/**
 * Formate le compteur de participants/équipes selon le mode de participation (TEAM / FFA) et la taille minimale d'équipe.
 */
export function formatTeamCount(
  count: number,
  participationMode: ParticipationMode | null | undefined,
  teamSize: number | null | undefined,
  locale: Locale,
): string {
  if (participationMode === "FFA") {
    return t(locale, "tournaments.participantsCountFfa", { count });
  }
  if (typeof teamSize === "number" && teamSize >= 1) {
    return t(
      locale,
      teamSize === 1 ? "tournaments.teamsCountMinPlayerSingular" : "tournaments.teamsCountMinPlayers",
      { count, size: teamSize },
    );
  }
  return t(locale, "tournaments.teamsCount", { count });
}

/**
 * Badge compact pour les cartes tournois : « FFA » en mode FFA, « {size}+ joueurs » si taille min définie, sinon null.
 */
export function formatTeamSizeBadge(
  participationMode: ParticipationMode | null | undefined,
  teamSize: number | null | undefined,
  locale: Locale,
): string | null {
  if (participationMode === "FFA") {
    return t(locale, "tournaments.participationModeFfa");
  }
  if (typeof teamSize === "number" && teamSize >= 1) {
    return t(
      locale,
      teamSize === 1 ? "tournaments.teamSizeMinBadgeSingular" : "tournaments.teamSizeMinBadge",
      { size: teamSize },
    );
  }
  return null;
}

