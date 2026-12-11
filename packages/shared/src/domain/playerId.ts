import { z } from "zod";
import { CONTROL_CHAR_REGEX } from "../internal/helpers";
import { PLAYER_IDENTIFIER_MAX_LENGTH, PLAYER_ID_LABEL_MAX_LENGTH } from "./constants";

// Identifiant joueur demandé à l'inscription (opt-in par tournoi, NONE par défaut, #153)
export const PLAYER_ID_TYPES = [
  "NONE",
  "SWITCH_FC",
  "RIOT_ID",
  "EPIC_ID",
  "STEAM_ID",
  "PSN",
  "XBOX_GT",
  "CUSTOM",
] as const;
export const PlayerIdTypeSchema = z.enum(PLAYER_ID_TYPES);
export type PlayerIdType = z.infer<typeof PlayerIdTypeSchema>;

export const PlayerIdLabelSchema = z
  .string()
  .trim()
  .min(1, "Le libellé de l'identifiant ne peut pas être vide")
  .max(PLAYER_ID_LABEL_MAX_LENGTH, `Le libellé de l'identifiant ne peut pas dépasser ${PLAYER_ID_LABEL_MAX_LENGTH} caractères`)
  .refine((value) => !CONTROL_CHAR_REGEX.test(value), "Le libellé de l'identifiant contient des caractères invalides");

export interface TournamentPlayerIdConfig {
  type: PlayerIdType;
  label: string | null;
  required: boolean;
}

/** Résout la configuration opt-in d'identifiant joueur d'un tournoi (repli rétrocompatible NONE / false). */
export function resolveTournamentPlayerIdConfig(tournament: {
  player_id_type?: unknown;
  player_id_label?: unknown;
  player_id_required?: unknown;
}): TournamentPlayerIdConfig {
  const parsedType = PlayerIdTypeSchema.safeParse(tournament.player_id_type);
  const type: PlayerIdType = parsedType.success ? parsedType.data : "NONE";
  if (type === "NONE") {
    return { type: "NONE", label: null, required: false };
  }
  const rawLabel = typeof tournament.player_id_label === "string" ? tournament.player_id_label.trim() : "";
  const label = type === "CUSTOM" && rawLabel.length > 0 ? rawLabel : null;
  return {
    type,
    label,
    required: tournament.player_id_required === true,
  };
}

/** Normalise les 3 colonnes player_id_* selon la règle opt-in (source unique API + formulaire, AUD-SHD-01). */
export function normalizeTournamentPlayerIdFields(input: {
  player_id_type: PlayerIdType;
  player_id_label?: string | null | undefined;
  player_id_required?: boolean | undefined;
}): {
  player_id_type: PlayerIdType;
  player_id_label: string | null;
  player_id_required: boolean;
} {
  const trimmedLabel = typeof input.player_id_label === "string" ? input.player_id_label.trim() : "";
  return {
    player_id_type: input.player_id_type,
    player_id_label: input.player_id_type === "CUSTOM" && trimmedLabel.length > 0 ? trimmedLabel : null,
    player_id_required: input.player_id_type === "NONE" ? false : Boolean(input.player_id_required),
  };
}

/** Code ami Nintendo Switch : même format que l'inscription Discord (RegistrationService), normalisé en majuscules. */
export const FriendCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^SW-\d{4}-\d{4}-\d{4}$/, "Code ami invalide (format attendu : SW-1234-5678-9012)");

export type PlayerIdentifierValidationResult =
  | { ok: true; value: string }
  | { ok: false; code: "PLAYER_ID_REQUIRED" | "INVALID_FRIEND_CODE" | "INVALID_PLAYER_ID"; message: string };

/**
 * REG-11 (#153) : Valide et normalise un identifiant joueur selon la configuration opt-in du tournoi.
 * - `NONE` : ignoré, normalisé en `""`.
 * - `SWITCH_FC` : format `SW-XXXX-XXXX-XXXX` (majuscules) dès que saisi ; obligatoire si `required = true`.
 * - Autres presets & `CUSTOM` : texte libre ≤ 50 car. sans caractères de contrôle ; obligatoire si `required = true`.
 */
export function validatePlayerIdentifier(
  rawValue: string | null | undefined,
  config: Pick<TournamentPlayerIdConfig, "type" | "required">,
): PlayerIdentifierValidationResult {
  if (config.type === "NONE") {
    return { ok: true, value: "" };
  }
  const trimmed = typeof rawValue === "string" ? rawValue.trim() : "";
  if (trimmed.length === 0) {
    if (config.required) {
      return {
        ok: false,
        code: "PLAYER_ID_REQUIRED",
        message: "L'identifiant joueur configuré pour ce tournoi est obligatoire.",
      };
    }
    return { ok: true, value: "" };
  }
  if (trimmed.length > PLAYER_IDENTIFIER_MAX_LENGTH || CONTROL_CHAR_REGEX.test(trimmed)) {
    return {
      ok: false,
      code: "INVALID_PLAYER_ID",
      message: `Identifiant joueur invalide (${PLAYER_IDENTIFIER_MAX_LENGTH} caractères maximum, sans caractères de contrôle).`,
    };
  }
  if (config.type === "SWITCH_FC") {
    const parsed = FriendCodeSchema.safeParse(trimmed);
    if (!parsed.success) {
      return {
        ok: false,
        code: "INVALID_FRIEND_CODE",
        message: parsed.error.issues[0]?.message ?? "Code ami invalide (format attendu : SW-1234-5678-9012)",
      };
    }
    return { ok: true, value: parsed.data };
  }
  return { ok: true, value: trimmed };
}

export interface DiscordParsedPlayer {
  name: string;
  friendCode: string;
}

export type DiscordPlayerParseErrorCode =
  | "EMPTY_NAME"
  | "INVALID_NAME"
  | "PLAYER_ID_REQUIRED"
  | "INVALID_FRIEND_CODE"
  | "INVALID_PLAYER_ID";

export type DiscordPlayerParseResult =
  | { ok: true; player: DiscordParsedPlayer }
  | { ok: false; code: DiscordPlayerParseErrorCode };

function validateDiscordPlayerName(rawName: string): { ok: true; name: string } | { ok: false; code: "EMPTY_NAME" | "INVALID_NAME" } {
  const name = rawName.trim();
  if (name.length === 0) return { ok: false, code: "EMPTY_NAME" };
  if (name.length > 50 || CONTROL_CHAR_REGEX.test(name)) return { ok: false, code: "INVALID_NAME" };
  return { ok: true, name };
}

/**
 * REG-02 / REG-13 (#142) : Parse une ligne joueur issue d'une modale Discord selon la configuration
 * `player_id_type` / `player_id_required` partagée avec le Web (`validatePlayerIdentifier`).
 * Aucune regex utilisateur (anti-ReDoS) : séparateurs déterministes `|`, ` - ` et formats dédiés Switch/Riot.
 */
export function parseDiscordPlayerInput(
  input: string,
  config: Pick<TournamentPlayerIdConfig, "type" | "required">,
): DiscordPlayerParseResult {
  const trimmed = typeof input === "string" ? input.trim() : "";
  if (trimmed.length === 0) {
    return { ok: false, code: "EMPTY_NAME" };
  }

  if (config.type === "NONE") {
    const nameCheck = validateDiscordPlayerName(trimmed);
    if (!nameCheck.ok) return nameCheck;
    return { ok: true, player: { name: nameCheck.name, friendCode: "" } };
  }

  let rawName = trimmed;
  let rawId = "";

  const pipeIdx = trimmed.indexOf("|");
  if (pipeIdx !== -1) {
    rawName = trimmed.slice(0, pipeIdx).trim();
    rawId = trimmed.slice(pipeIdx + 1).trim();
  } else if (config.type === "SWITCH_FC") {
    const fcMatch = /^(.+?)\s*(SW-\d{4}-\d{4}-\d{4})$/i.exec(trimmed);
    if (fcMatch && fcMatch[1] && fcMatch[2]) {
      rawName = fcMatch[1].replace(/[-:\s]+$/, "").trim();
      rawId = fcMatch[2].trim();
    } else {
      const partialSwitchIdx = trimmed.search(/\bSW-/i);
      if (partialSwitchIdx !== -1) {
        rawName = trimmed.slice(0, partialSwitchIdx).replace(/[-:\s]+$/, "").trim();
        rawId = trimmed.slice(partialSwitchIdx).trim();
      } else if (config.required) {
        return { ok: false, code: "INVALID_FRIEND_CODE" };
      }
    }
  } else {
    const dashSepIdx = trimmed.indexOf(" - ");
    if (dashSepIdx !== -1) {
      rawName = trimmed.slice(0, dashSepIdx).trim();
      rawId = trimmed.slice(dashSepIdx + 3).trim();
    } else if (config.type === "RIOT_ID") {
      const lastSpaceIdx = trimmed.lastIndexOf(" ");
      if (lastSpaceIdx > 0) {
        const tail = trimmed.slice(lastSpaceIdx + 1);
        if (tail.includes("#") && !tail.startsWith("#") && !tail.endsWith("#")) {
          rawName = trimmed.slice(0, lastSpaceIdx).trim();
          rawId = tail.trim();
        }
      }
    }
  }

  const nameCheck = validateDiscordPlayerName(rawName);
  if (!nameCheck.ok) return nameCheck;

  const idCheck = validatePlayerIdentifier(rawId, config);
  if (!idCheck.ok) {
    return { ok: false, code: idCheck.code };
  }

  return { ok: true, player: { name: nameCheck.name, friendCode: idCheck.value } };
}

export interface DiscordMultilineRosterResult {
  players: DiscordParsedPlayer[];
  errors: { line: number; code: DiscordPlayerParseErrorCode }[];
}

/**
 * REG-13 (#142) : Parse un champ texte multiligne (1 joueur par ligne) en ignorant les lignes vides.
 */
export function parseDiscordMultilineRoster(
  text: string,
  config: Pick<TournamentPlayerIdConfig, "type" | "required">,
): DiscordMultilineRosterResult {
  const players: DiscordParsedPlayer[] = [];
  const errors: { line: number; code: DiscordPlayerParseErrorCode }[] = [];
  const lines = text.split(/\r?\n/);

  let playerLineIndex = 0;
  for (const rawLine of lines) {
    if (rawLine.trim().length === 0) continue;
    playerLineIndex += 1;
    const parsed = parseDiscordPlayerInput(rawLine, config);
    if (parsed.ok) {
      players.push(parsed.player);
    } else {
      errors.push({ line: playerLineIndex, code: parsed.code });
    }
  }

  return { players, errors };
}
