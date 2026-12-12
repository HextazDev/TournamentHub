import { z } from "zod";
import { CONTROL_CHAR_REGEX } from "../internal/helpers";

// Game Types Supported (#20)
export const KNOWN_GAME_TYPES = [
  "GENERIC",
  "ROCKET_LEAGUE",
  "SPLATOON_3",
  "VALORANT",
  "SMASH_BROS",
  "CS2",
  "LEAGUE_OF_LEGENDS",
  "OVERWATCH_2",
  "STREET_FIGHTER_6",
] as const;
export type KnownGameType = (typeof KNOWN_GAME_TYPES)[number];
export type GameType = KnownGameType | (string & {});

export const GAME_TYPE_MAX_LENGTH = 50;
export const MATCH_FORMAT_SUMMARY_MAX_LENGTH = 120;
export const PLAYER_ID_LABEL_MAX_LENGTH = 50;
export const PLAYER_IDENTIFIER_MAX_LENGTH = 50;
export const TEAM_NAME_MAX_LENGTH = 32;
export const TEAM_SIZE_MIN = 1;
export const TEAM_SIZE_MAX = 20;
export const WEB_TEAM_MEMBERS_MAX = TEAM_SIZE_MAX + 5;

// Plafond de membres sur les routes back-office (`POST /api/teams`, `PUT /api/teams/:id`).
export const TEAM_MEMBERS_MAX = 10;

// Plafond de génération d'équipes fictives (back-office de test) : borne l'UI et l'API bot.
export const MAX_FAKE_TEAMS = 64;

// SEC-27 / RFC 0001 : plafond d'organisations possédées (ORG_OWNER) par un même utilisateur.
export const MAX_OWNED_ORGANIZATIONS = 5;

export const INVITE_MAX_HOURS = 24 * 30;

/** Nombre maximal d'emplacements d'une phase : borne la taille du placement et la valeur absolue d'un seed. */
export const MAX_PHASE_SEEDS = 256;

// Mode de participation (tournaments.participation_mode) : TEAM (défaut) ou FFA (#20)
export const ParticipationModeSchema = z.enum(["TEAM", "FFA"]);
export type ParticipationMode = z.infer<typeof ParticipationModeSchema>;

// Plateformes supportées (tournaments.platform) : CROSSPLAY par défaut (#20)
export const TOURNAMENT_PLATFORMS = ["CROSSPLAY", "PC", "SWITCH", "PLAYSTATION", "XBOX"] as const;
export const TournamentPlatformSchema = z.enum(TOURNAMENT_PLATFORMS);
export type TournamentPlatform = z.infer<typeof TournamentPlatformSchema>;

export const GameTypeSchema = z
  .string()
  .trim()
  .min(1, "Le nom du jeu ne peut pas être vide")
  .max(GAME_TYPE_MAX_LENGTH, `Le nom du jeu ne peut pas dépasser ${GAME_TYPE_MAX_LENGTH} caractères`)
  .refine((value) => !CONTROL_CHAR_REGEX.test(value), "Le nom du jeu contient des caractères invalides");

export const TeamSizeSchema = z
  .number()
  .int("La taille minimale d'équipe doit être un entier")
  .min(TEAM_SIZE_MIN, `La taille minimale d'équipe doit être au moins ${TEAM_SIZE_MIN}`)
  .max(TEAM_SIZE_MAX, `La taille minimale d'équipe ne peut pas dépasser ${TEAM_SIZE_MAX}`);

export const MatchFormatSummarySchema = z
  .string()
  .trim()
  .min(1, "Le résumé du format ne peut pas être vide")
  .max(
    MATCH_FORMAT_SUMMARY_MAX_LENGTH,
    `Le résumé du format ne peut pas dépasser ${MATCH_FORMAT_SUMMARY_MAX_LENGTH} caractères`,
  )
  .refine((value) => !CONTROL_CHAR_REGEX.test(value), "Le résumé du format contient des caractères invalides");

// Tournament Status
export type TournamentStatus = "DRAFT" | "REGISTRATION" | "ACTIVE" | "COMPLETED" | "ARCHIVED";

// Phase Types
export type PhaseType = "ROUND_ROBIN" | "SINGLE_ELIM" | "SWISS" | "DOUBLE_ELIM";

// Supported Languages (tournaments.language / server_settings.language)
export const LocaleSchema = z.enum(["fr", "en"]);
export type Locale = z.infer<typeof LocaleSchema>;

// Mode de check-in (tournaments.checkin_mode) : ENABLED (défaut) ou DISABLED (#15)
export const CheckinModeSchema = z.enum(["ENABLED", "DISABLED"]);
export type CheckinMode = z.infer<typeof CheckinModeSchema>;

/** Segments de routes du site : un slug identique rendrait la page publique de l'organisation inaccessible (CLN-01). */
export const RESERVED_ORGANIZATION_SLUGS: ReadonlySet<string> = new Set([
  "admin", "api", "developers", "invite", "organizations", "overlay", "servers", "settings", "tournaments",
]);

const UUID_SLUG_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const OrganizationSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/, "Slug d'organisation invalide (3 à 48 caractères alphanumériques ou tirets)")
  .refine((slug) => !/^\d+$/.test(slug), "Le slug d'organisation ne peut pas être composé uniquement de chiffres")
  .refine((slug) => !UUID_SLUG_REGEX.test(slug), "Le slug d'organisation ne peut pas être un UUID")
  .refine((slug) => !RESERVED_ORGANIZATION_SLUGS.has(slug), "Cet identifiant est réservé par le site")
  // SEC-39 : forme des organisations créées à l'installation du bot ; la prendre à la main capterait le serveur visé.
  .refine((slug) => !/^discord-\d+$/.test(slug), "Cet identifiant est réservé par le site");

export const IntegrationProviderSchema = z.enum(["DISCORD", "TWITCH", "AI"]);
export type IntegrationProvider = z.infer<typeof IntegrationProviderSchema>;

export const IntegrationStatusSchema = z.enum(["CONNECTED", "DEGRADED", "REVOKED", "DISCONNECTED"]);
export type IntegrationStatus = z.infer<typeof IntegrationStatusSchema>;

/** Échec isolé d'une intégration : la mutation métier a réussi, l'effet externe est à rejouer (INT-01). */
export const IntegrationWarningCodeSchema = z.enum(["INTEGRATION_FAILED", "INTEGRATION_TIMEOUT"]);
export type IntegrationWarningCode = z.infer<typeof IntegrationWarningCodeSchema>;
export interface IntegrationWarning {
  provider: IntegrationProvider;
  code: IntegrationWarningCode;
}

const PUBLIC_CONTACT_URL_REGEX =
  /^https:\/\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,63}(?::[0-9]{1,5})?(?:[/?#][^\s]*)?$/;

/** Lien de contact public d'une organisation (SEC-08 / #102, doublé par `organizations_invite_url_check`). */
export const PublicContactUrlSchema = z
  .string()
  .trim()
  .max(512, "Lien de contact trop long (512 caractères maximum)")
  .regex(PUBLIC_CONTACT_URL_REGEX, "Lien de contact invalide (URL https:// attendue)")
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === "https:" && !parsed.username && !parsed.password;
    } catch {
      return false;
    }
  }, "Lien de contact invalide (URL https:// attendue)");

/**
 * SEC-19 : code stable d'une réponse 5xx du bot (`{ error: "Internal Server Error", code }`).
 * Le détail de l'erreur reste dans les logs du bot ; le web affiche un message générique traduit.
 */
export const INTERNAL_ERROR_CODE = "INTERNAL_ERROR";
export type InternalErrorCode = typeof INTERNAL_ERROR_CODE;

/**
 * SCR-07 (#179) : issue de la progression de bracket exécutée après la persistance d'un score.
 * `BRACKET_PROGRESSION_FAILED` est renvoyé en avertissement (`progressionWarning`) : le score reste
 * enregistré et un TO relance la progression en re-forçant le score (RPC idempotente).
 */
export const BRACKET_PROGRESSED = "PROGRESSED" as const;
export const BRACKET_PROGRESSION_FAILED = "BRACKET_PROGRESSION_FAILED" as const;
export const PROGRESSION_OUTCOMES = [BRACKET_PROGRESSED, BRACKET_PROGRESSION_FAILED] as const;
export type ProgressionOutcome = (typeof PROGRESSION_OUTCOMES)[number];

/**
 * LB-10 (#191) : issue du recalcul d'un classement (poule ou Suisse) après un score.
 * `STANDINGS_RECALC_FAILED` est renvoyé en avertissement (`standingsWarning`) : le score reste enregistré,
 * l'ancien classement est conservé intact (fail-closed) et un TO relance le calcul en re-forçant un score.
 */
export const STANDINGS_UPDATED = "STANDINGS_UPDATED" as const;
export const STANDINGS_RECALC_FAILED = "STANDINGS_RECALC_FAILED" as const;
export const STANDINGS_OUTCOMES = [STANDINGS_UPDATED, STANDINGS_RECALC_FAILED] as const;
export type StandingsOutcome = (typeof STANDINGS_OUTCOMES)[number];
