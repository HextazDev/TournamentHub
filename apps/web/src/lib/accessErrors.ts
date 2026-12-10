import { AccessDeniedCodeSchema, INTERNAL_ERROR_CODE, type AccessDeniedCode } from "@hub/shared";
import { t } from "../i18n";
import type { Locale } from "../i18n/types";

/** Corps d'erreur utilisé par les proxys quand le bot ne répond pas : traité comme une vérification impossible. */
export const BOT_UNREACHABLE = { code: "CHECK_FAILED" } as const;

/**
 * SEC-18 : un refus d'accès du bot (`{ error, code }`) devient un message traduit pour l'utilisateur.
 * Renvoie null pour toute autre erreur (erreur métier), qui est relayée telle quelle.
 */
export function botAccessError(payload: unknown, locale: Locale): { error: string; code: AccessDeniedCode } | null {
  if (!payload || typeof payload !== "object" || !("code" in payload)) return null;
  const code = AccessDeniedCodeSchema.safeParse(payload.code);
  if (!code.success) return null;
  return { error: t(locale, `access.${code.data}`), code: code.data };
}

/**
 * SEC-19 : un échec serveur du bot (`{ error: "Internal Server Error", code: "INTERNAL_ERROR" }`) devient
 * un message générique traduit. Renvoie null pour tout autre corps.
 */
export function botInternalError(payload: unknown, locale: Locale): { error: string } | null {
  if (!payload || typeof payload !== "object" || !("code" in payload) || payload.code !== INTERNAL_ERROR_CODE) return null;
  return { error: t(locale, "common.internalError") };
}

/** Refus métier codés par le bot : le code et les données utiles restent, seul le message suit la langue du visiteur. */
const DOMAIN_ERROR_CODES = [
  "ADVANCE_NOT_APPLICABLE", "ALREADY_REGISTERED", "AWAITING_OPPONENT", "CHECKIN_DISABLED", "CHECKIN_ENDED", "CHECKIN_INVALIDATION_REQUIRED", "CHECKIN_MANUAL_ONLY", "CHECKIN_NOT_OPEN", "CHECKIN_NOT_STARTED",
  "CONFIRMATION_MISMATCH", "DISCORD_NOT_ACTIVE", "DRAW_NOT_ALLOWED", "EXTERNAL_ID_ALREADY_LINKED", "FFA_NO_TEAMMATES", "GUILD_REQUIRED",
  "GUILD_RIGHTS_REQUIRED", "INVALID_FRIEND_CODE", "INVALID_INVITE", "INVALID_PLAYER_ID", "INVALID_STATUS", "INVALID_TRANSFER", "LAST_OWNER", "MATCH_ALREADY_REPORTED",
  "MATCH_CONTESTED", "MATCH_FINISHED", "MATCH_NOT_READY", "NO_MATCHES", "NO_NATIVE_MANAGER", "NO_PHASE", "NOT_CAPTAIN", "NOT_ENOUGH_TEAMS",
  "NOT_MATCH_PARTICIPANT", "NOT_OPPONENT", "NOT_WAITING_VALIDATION", "PLAYER_ID_REQUIRED", "PRIVATE_TOURNAMENT", "QUOTA_EXCEEDED", "REGISTRATION_CLOSED",
  "ROSTER_LOCKED", "ROSTER_TOO_SMALL", "ROUND_NOT_FINISHED", "SCORE_MISMATCH", "SLUG_TAKEN", "SWISS_COMPLETED", "TEAM_NOT_FOUND", "TO_APPROVAL_ONLY", "TOURNAMENT_FULL", "TOURNAMENT_NOT_ACTIVE", "TOURNAMENT_STARTED",
  "UNCHECKED_TEAMS", "UNCHECKED_TEAMS_PLACED",
] as const;
type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[number];

function isDomainErrorCode(code: unknown): code is DomainErrorCode {
  return typeof code === "string" && (DOMAIN_ERROR_CODES as readonly string[]).includes(code);
}

export function botDomainError(payload: unknown, locale: Locale): Record<string, unknown> | null {
  if (!payload || typeof payload !== "object" || !("code" in payload) || !isDomainErrorCode(payload.code)) return null;
  const record = payload as Record<string, unknown>;
  const vars: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === "string" || typeof value === "number") vars[key] = value;
  }
  return { ...record, error: t(locale, `botErrors.${payload.code}`, vars) };
}

/**
 * Corps d'erreur renvoyé au navigateur par un proxy dédié à partir du corps brut du bot :
 * refus d'accès ou échec serveur traduit, sinon le message métier `{ error }` du bot, sinon un message générique traduit.
 */
export function relayedBotError(rawBody: string, locale: Locale): { error: string; code?: AccessDeniedCode } {
  let payload: unknown = null;
  try {
    payload = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    // Corps non JSON (page d'erreur d'un proxy intermédiaire) : jamais affiché tel quel.
    payload = null;
  }
  const access = botAccessError(payload, locale);
  if (access) return access;
  const internal = botInternalError(payload, locale);
  if (internal) return internal;
  if (payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string" && payload.error) {
    return { error: payload.error };
  }
  return { error: t(locale, "common.unknown") };
}

const UPSTREAM_UNREACHABLE_STATUSES: ReadonlySet<number> = new Set([502, 503, 504, 530]);

/**
 * Traduit toute réponse d'erreur du proxy `/api/bot/[...path]` sans jamais exposer de HTML brut
 * (page d'erreur Cloudflare 530, Bad Gateway 502, etc.) au navigateur.
 */
export function translateBotProxyError(input: {
  status: number;
  isJson: boolean;
  payload: unknown;
  locale: Locale;
}): unknown {
  const { status, isJson, payload, locale } = input;
  if (!isJson) {
    if (UPSTREAM_UNREACHABLE_STATUSES.has(status)) {
      return botAccessError(BOT_UNREACHABLE, locale) ?? { error: t(locale, "access.CHECK_FAILED"), code: "CHECK_FAILED" };
    }
    return { error: status >= 500 ? t(locale, "common.internalError") : t(locale, "common.unknown") };
  }

  return (
    botAccessError(payload, locale) ??
    botInternalError(payload, locale) ??
    botDomainError(payload, locale) ??
    payload
  );
}
