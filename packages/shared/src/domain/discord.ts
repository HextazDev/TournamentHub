import { z } from "zod";
import { DISCORD_SNOWFLAKE_REGEX, isPlainObject } from "../internal/helpers";
import type { ParticipationMode } from "./constants";

export const DISCORD_MODULE_KEYS = [
  "announce_registration_open",
  "announce_team_registered",
  "announce_checkin",
  "announce_match_results",
  "announce_tournament_end",
  "auto_create_channels",
  "assign_captain_role",
  "rename_captain_nickname",
] as const;
export type DiscordModuleKey = (typeof DISCORD_MODULE_KEYS)[number];
export type DiscordModulesConfig = Record<DiscordModuleKey, boolean>;

export const DEFAULT_DISCORD_MODULES: Readonly<DiscordModulesConfig> = Object.freeze({
  announce_registration_open: true,
  announce_team_registered: true,
  announce_checkin: true,
  announce_match_results: true,
  announce_tournament_end: true,
  auto_create_channels: true,
  assign_captain_role: true,
  rename_captain_nickname: true,
});

export const DiscordModulesConfigSchema = z
  .object({
    announce_registration_open: z.boolean(),
    announce_team_registered: z.boolean(),
    announce_checkin: z.boolean(),
    announce_match_results: z.boolean(),
    announce_tournament_end: z.boolean(),
    auto_create_channels: z.boolean(),
    assign_captain_role: z.boolean(),
    rename_captain_nickname: z.boolean(),
  })
  .partial()
  .strict();
export type DiscordModulesPatch = z.infer<typeof DiscordModulesConfigSchema>;

export const DISCORD_TEMPLATE_KEYS = [
  "registration_open",
  "team_registered",
  "checkin",
  "match_result",
  "tournament_end",
] as const;
export type DiscordTemplateKey = (typeof DISCORD_TEMPLATE_KEYS)[number];
export const DISCORD_TEMPLATE_MAX_LENGTH = 1500;
export type NormalizedDiscordTemplatesConfig = Record<DiscordTemplateKey, string | null>;

// Autorise \n et \t dans les templates multilignes, refuse les autres caractères de contrôle (NUL, ESC, etc.).
const MULTILINE_CONTROL_CHAR_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

const NullableDiscordTemplateInput = z
  .union([
    z
      .string()
      .max(
        DISCORD_TEMPLATE_MAX_LENGTH,
        `Le template d'annonce ne peut pas dépasser ${DISCORD_TEMPLATE_MAX_LENGTH} caractères`,
      )
      .refine((value) => !MULTILINE_CONTROL_CHAR_REGEX.test(value), "Le template contient des caractères de contrôle invalides"),
    z.null(),
  ])
  .transform((value) => (typeof value === "string" && value.trim().length > 0 ? value.trim() : null));

export const DiscordTemplatesConfigSchema = z
  .object({
    registration_open: NullableDiscordTemplateInput,
    team_registered: NullableDiscordTemplateInput,
    checkin: NullableDiscordTemplateInput,
    match_result: NullableDiscordTemplateInput,
    tournament_end: NullableDiscordTemplateInput,
  })
  .partial()
  .strict();
export type DiscordTemplatesPatch = z.infer<typeof DiscordTemplatesConfigSchema>;

export const DISCORD_REGISTRATION_MODAL_MODES = ["INDIVIDUAL_FIELDS", "MULTILINE_ROSTER"] as const;
export type DiscordRegistrationModalMode = (typeof DISCORD_REGISTRATION_MODAL_MODES)[number];
export const DiscordRegistrationModalModeSchema = z.enum(DISCORD_REGISTRATION_MODAL_MODES);

/** Limite Discord : 5 champs max par modale (1 nom d'équipe + 4 titulaires). Au-delà, le mode multiligne est forcé. */
export const DISCORD_INDIVIDUAL_FIELDS_MAX_PLAYERS = 4;

/** REG-13 (#142) : Indique si le mode de modale Discord est verrouillé sur `MULTILINE_ROSTER` (équipe > 4 titulaires). */
export function isDiscordModalModeLocked(tournament: {
  participation_mode?: ParticipationMode | null;
  team_size?: number | null;
}): boolean {
  return (
    tournament.participation_mode !== "FFA" &&
    typeof tournament.team_size === "number" &&
    tournament.team_size > DISCORD_INDIVIDUAL_FIELDS_MAX_PLAYERS
  );
}

/** REG-13 (#142) : Résout le mode de modale Discord effectif en appliquant le verrouillage automatique > 4 joueurs et le mode FFA. */
export function resolveEffectiveDiscordModalMode(
  configuredMode: DiscordRegistrationModalMode | null | undefined,
  tournament: { participation_mode?: ParticipationMode | null; team_size?: number | null },
): DiscordRegistrationModalMode {
  if (tournament.participation_mode === "FFA") return "INDIVIDUAL_FIELDS";
  if (isDiscordModalModeLocked(tournament)) return "MULTILINE_ROSTER";
  return configuredMode === "MULTILINE_ROSTER" ? "MULTILINE_ROSTER" : "INDIVIDUAL_FIELDS";
}

/**
 * DISC-19 (#142) : Neutralise `@everyone`, `@here` et les mentions Discord `<@...>`, `<@!...>`, `<@&...>`
 * tout en préservant les timestamps Discord (`<t:...:R>`).
 */
export function sanitizeDiscordMentions(text: string): string {
  return text
    .replace(/@(everyone|here)/gi, "@\u200B$1")
    .replace(/<@([!&]?\d+)>/g, "<@\u200B$1>");
}

/**
 * DISC-19 (#142) : Rendu d'un template d'annonce Discord en un seul passage (pas de ré-expansion de `{var}`)
 * avec neutralisation anti-mentions sur le template comme sur chaque variable substituée.
 */
export function renderAnnouncementTemplate(
  template: string,
  vars: Readonly<Record<string, string | number | null | undefined>>,
): string {
  const rendered = template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(vars, key)) return match;
    const raw = vars[key];
    if (raw === null || raw === undefined) return "";
    return sanitizeDiscordMentions(String(raw));
  });
  return sanitizeDiscordMentions(rendered);
}

/** Lecture défensive des 8 modules Discord : tout champ absent ou non booléen retombe sur `true` (DISC-20). */
export function readDiscordModulesConfig(raw: unknown): DiscordModulesConfig {
  const record = isPlainObject(raw) ? raw : {};
  const resolved: DiscordModulesConfig = { ...DEFAULT_DISCORD_MODULES };
  for (const key of DISCORD_MODULE_KEYS) {
    if (typeof record[key] === "boolean") {
      resolved[key] = record[key];
    }
  }
  return resolved;
}

/** Lecture défensive des templates d'annonces Discord (clé absente ou vide ➜ `null`, repli i18n). */
export function readDiscordTemplatesConfig(raw: unknown): NormalizedDiscordTemplatesConfig {
  const record = isPlainObject(raw) ? raw : {};
  return {
    registration_open: readOptionalNonEmptyString(record, "registration_open"),
    team_registered: readOptionalNonEmptyString(record, "team_registered"),
    checkin: readOptionalNonEmptyString(record, "checkin"),
    match_result: readOptionalNonEmptyString(record, "match_result"),
    tournament_end: readOptionalNonEmptyString(record, "tournament_end"),
  };
}

export interface TournamentDiscordConfig {
  category_id?: string | null;
  announcement_channel_id?: string | null;
  registration_channel_id?: string | null;
  checkin_channel_id?: string | null;
  captain_role_id?: string | null;
  to_role_id?: string | null;
  registration_message_id?: string | null;
  end_announcement_message_id?: string | null;
  registration_modal_mode?: DiscordRegistrationModalMode | null;
  modules?: DiscordModulesPatch | null;
  templates?: DiscordTemplatesPatch | null;
}

export interface NormalizedTournamentDiscordConfig {
  category_id: string | null;
  announcement_channel_id: string | null;
  registration_channel_id: string | null;
  checkin_channel_id: string | null;
  captain_role_id: string | null;
  to_role_id: string | null;
  registration_message_id: string | null;
  end_announcement_message_id: string | null;
  registration_modal_mode: DiscordRegistrationModalMode;
  modules: DiscordModulesConfig;
  templates: NormalizedDiscordTemplatesConfig;
}

const TOURNAMENT_DISCORD_STRING_KEYS = [
  "category_id",
  "announcement_channel_id",
  "registration_channel_id",
  "checkin_channel_id",
  "captain_role_id",
  "to_role_id",
  "registration_message_id",
  "end_announcement_message_id",
] as const;

function readOptionalNonEmptyString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

/** Lecture typée et défensive de `tournaments.discord_config` (RFC 0001 / #101 / #142). */
export function readTournamentDiscordConfig(discordConfig: unknown): NormalizedTournamentDiscordConfig {
  const record = isPlainObject(discordConfig) ? discordConfig : {};
  const parsedModalMode = DiscordRegistrationModalModeSchema.safeParse(record.registration_modal_mode);
  return {
    category_id: readOptionalNonEmptyString(record, "category_id"),
    announcement_channel_id: readOptionalNonEmptyString(record, "announcement_channel_id"),
    registration_channel_id: readOptionalNonEmptyString(record, "registration_channel_id"),
    checkin_channel_id: readOptionalNonEmptyString(record, "checkin_channel_id"),
    captain_role_id: readOptionalNonEmptyString(record, "captain_role_id"),
    to_role_id: readOptionalNonEmptyString(record, "to_role_id"),
    registration_message_id: readOptionalNonEmptyString(record, "registration_message_id"),
    end_announcement_message_id: readOptionalNonEmptyString(record, "end_announcement_message_id"),
    registration_modal_mode: parsedModalMode.success ? parsedModalMode.data : "INDIVIDUAL_FIELDS",
    modules: readDiscordModulesConfig(record.modules),
    templates: readDiscordTemplatesConfig(record.templates),
  };
}

/** Fusionne un patch partiel dans `tournaments.discord_config` en préservant les autres clés et en retirant les clés vidées. */
export function mergeTournamentDiscordConfig(
  current: unknown,
  patch: Partial<TournamentDiscordConfig>,
): Record<string, unknown> {
  const next: Record<string, unknown> = isPlainObject(current) ? { ...current } : {};
  for (const key of TOURNAMENT_DISCORD_STRING_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) continue;
    const raw = patch[key];
    if (typeof raw === "string" && raw.trim().length > 0) {
      next[key] = raw;
    } else {
      delete next[key];
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, "registration_modal_mode")) {
    const parsedMode = DiscordRegistrationModalModeSchema.safeParse(patch.registration_modal_mode);
    if (parsedMode.success) {
      next.registration_modal_mode = parsedMode.data;
    } else {
      delete next.registration_modal_mode;
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, "modules")) {
    if (patch.modules && isPlainObject(patch.modules)) {
      const existingModules = isPlainObject(next.modules) ? next.modules : {};
      const mergedModules: Record<string, boolean> = {};
      for (const key of DISCORD_MODULE_KEYS) {
        if (typeof patch.modules[key] === "boolean") {
          mergedModules[key] = patch.modules[key];
        } else if (typeof existingModules[key] === "boolean") {
          mergedModules[key] = existingModules[key];
        }
      }
      if (Object.keys(mergedModules).length > 0) {
        next.modules = mergedModules;
      } else {
        delete next.modules;
      }
    } else {
      delete next.modules;
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, "templates")) {
    if (patch.templates && isPlainObject(patch.templates)) {
      const existingTemplates = isPlainObject(next.templates) ? next.templates : {};
      const mergedTemplates: Record<string, string> = {};
      for (const key of DISCORD_TEMPLATE_KEYS) {
        if (Object.prototype.hasOwnProperty.call(patch.templates, key)) {
          const raw = patch.templates[key];
          if (typeof raw === "string" && raw.trim().length > 0) {
            mergedTemplates[key] = raw.trim();
          }
        } else {
          const existing = existingTemplates[key];
          if (typeof existing === "string" && existing.trim().length > 0) {
            mergedTemplates[key] = existing.trim();
          }
        }
      }
      if (Object.keys(mergedTemplates).length > 0) {
        next.templates = mergedTemplates;
      } else {
        delete next.templates;
      }
    } else {
      delete next.templates;
    }
  }
  return next;
}

// Invitation Discord publique (conservée pour reconnaître les invitations Discord côté UI).
export const DiscordSnowflakeSchema = z.string().regex(DISCORD_SNOWFLAKE_REGEX, "Identifiant Discord invalide");

export const DiscordInviteUrlSchema = z
  .string()
  .trim()
  .regex(/^https:\/\/(discord\.gg|discord\.com\/invite)\/[A-Za-z0-9-]+$/, "Invitation Discord invalide");

/**
 * Vérifie si une chaîne correspond à un snowflake Discord réel valide (17 à 20 chiffres numériques).
 * Utilisé pour filtrer les identifiants d'organisation (slugs, UUID) des appels Discord API (SEC-11 / ORG-04).
 */
export function isDiscordSnowflake(id: string | null | undefined): boolean {
  return typeof id === "string" && DISCORD_SNOWFLAKE_REGEX.test(id);
}

/**
 * Génère un identifiant Discord synthétique (18 chiffres, préfixe 000000)
 * pour les équipes manuelles ou tournois fermés sans compte Discord (#15).
 * Les snowflakes Discord réels étant des entiers sans zéro de tête, le préfixe 000000
 * garantit l'absence de collision avec de vrais comptes.
 */
export function generateSyntheticDiscordId(): string {
  const randomPart = Math.floor(100000000000 + Math.random() * 900000000000).toString();
  return `000000${randomPart}`;
}

export function isSyntheticDiscordId(id: string | null | undefined): boolean {
  return typeof id === "string" && (id.startsWith("000000") || id.startsWith("999999"));
}
