import { z } from "zod";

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

const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

// Mode de participation (tournaments.participation_mode) : TEAM (défaut) ou FFA (#20)
export const ParticipationModeSchema = z.enum(["TEAM", "FFA"]);
export type ParticipationMode = z.infer<typeof ParticipationModeSchema>;

// Plateformes supportées (tournaments.platform) : CROSSPLAY par défaut (#20)
export const TOURNAMENT_PLATFORMS = ["CROSSPLAY", "PC", "SWITCH", "PLAYSTATION", "XBOX"] as const;
export const TournamentPlatformSchema = z.enum(TOURNAMENT_PLATFORMS);
export type TournamentPlatform = z.infer<typeof TournamentPlatformSchema>;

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

export const WEB_TEAM_MEMBERS_MAX = TEAM_SIZE_MAX + 5;

/**
 * CHK-06 (#20) : Retourne la taille minimale requise au check-in, ou `null` si aucun minimum ne s'applique
 * (mode `FFA` ou `team_size` non défini). Source unique pour éviter la duplication des gardes côté bot.
 */
export function getRequiredTeamSize(
  tournament: { participation_mode?: ParticipationMode | null; team_size?: number | null },
): number | null {
  if (tournament.participation_mode === "FFA") return null;
  return typeof tournament.team_size === "number" && tournament.team_size >= TEAM_SIZE_MIN ? tournament.team_size : null;
}

/**
 * CHK-06 (#20) : Vérifie si le roster d'une équipe atteint le minimum requis pour le check-in.
 * En mode FFA ou sans `team_size` défini, aucun minimum n'est imposé ; les remplaçants au-delà restent autorisés.
 */
export function checkRosterMinimum(
  tournament: { participation_mode?: ParticipationMode | null; team_size?: number | null },
  memberCount: number,
): { ok: true } | { ok: false; required: number; current: number } {
  const required = getRequiredTeamSize(tournament);
  if (required === null) return { ok: true };
  if (memberCount < required) {
    return { ok: false, required, current: memberCount };
  }
  return { ok: true };
}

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

// Moteur d'automatisation granulaire par tournoi (tournaments.automation_settings, #21)
export const AUTOMATION_REGISTRATION_MODES = ["AUTO", "MANUAL"] as const;
export const AutomationRegistrationModeSchema = z.enum(AUTOMATION_REGISTRATION_MODES);
export type AutomationRegistrationMode = z.infer<typeof AutomationRegistrationModeSchema>;

export const AUTOMATION_CHECKIN_MODES = ["REQUIRED_AUTO", "REQUIRED_MANUAL", "DISABLED"] as const;
export const AutomationCheckinModeSchema = z.enum(AUTOMATION_CHECKIN_MODES);
export type AutomationCheckinMode = z.infer<typeof AutomationCheckinModeSchema>;

export const AUTOMATION_SCORE_VALIDATION_MODES = ["CAPTAINS_REPORT", "TO_APPROVAL_ONLY"] as const;
export const AutomationScoreValidationSchema = z.enum(AUTOMATION_SCORE_VALIDATION_MODES);
export type AutomationScoreValidation = z.infer<typeof AutomationScoreValidationSchema>;

export const AUTOMATION_BRACKET_PROGRESSION_MODES = ["AUTO", "MANUAL"] as const;
export const AutomationBracketProgressionSchema = z.enum(AUTOMATION_BRACKET_PROGRESSION_MODES);
export type AutomationBracketProgression = z.infer<typeof AutomationBracketProgressionSchema>;

export const TournamentAutomationSettingsSchema = z
  .object({
    registration_mode: AutomationRegistrationModeSchema,
    checkin_mode: AutomationCheckinModeSchema,
    score_validation: AutomationScoreValidationSchema,
    bracket_progression: AutomationBracketProgressionSchema,
  })
  .strict();

export const TournamentAutomationSettingsPatchSchema = TournamentAutomationSettingsSchema.partial().strict();

export type TournamentAutomationSettings = z.infer<typeof TournamentAutomationSettingsSchema>;
export type TournamentAutomationSettingsPatch = z.infer<typeof TournamentAutomationSettingsPatchSchema>;

export const AUTOMATION_PRESET_AUTO: Readonly<TournamentAutomationSettings> = Object.freeze({
  registration_mode: "AUTO",
  checkin_mode: "REQUIRED_AUTO",
  score_validation: "CAPTAINS_REPORT",
  bracket_progression: "AUTO",
});

export const AUTOMATION_PRESET_MANUAL: Readonly<TournamentAutomationSettings> = Object.freeze({
  registration_mode: "MANUAL",
  checkin_mode: "REQUIRED_MANUAL",
  score_validation: "TO_APPROVAL_ONLY",
  bracket_progression: "MANUAL",
});

export const DEFAULT_TOURNAMENT_AUTOMATION_SETTINGS: Readonly<TournamentAutomationSettings> = AUTOMATION_PRESET_AUTO;

export type AutomationPreset = "AUTO" | "MANUAL" | "CUSTOM";

/** Détermine si une configuration d'automatisation correspond à un preset rapide ou personnalisé (#21). */
export function detectAutomationPreset(settings: TournamentAutomationSettings): AutomationPreset {
  if (
    settings.registration_mode === AUTOMATION_PRESET_AUTO.registration_mode &&
    settings.checkin_mode === AUTOMATION_PRESET_AUTO.checkin_mode &&
    settings.score_validation === AUTOMATION_PRESET_AUTO.score_validation &&
    settings.bracket_progression === AUTOMATION_PRESET_AUTO.bracket_progression
  ) {
    return "AUTO";
  }
  if (
    settings.registration_mode === AUTOMATION_PRESET_MANUAL.registration_mode &&
    settings.checkin_mode === AUTOMATION_PRESET_MANUAL.checkin_mode &&
    settings.score_validation === AUTOMATION_PRESET_MANUAL.score_validation &&
    settings.bracket_progression === AUTOMATION_PRESET_MANUAL.bracket_progression
  ) {
    return "MANUAL";
  }
  return "CUSTOM";
}

/**
 * AUTO-01 (#21) : Lecture défensive et rétrocompatible de `tournaments.automation_settings`.
 * Toute clé absente ou invalide retombe sur le preset 100% Automatique, tout en respectant
 * la colonne historique `tournaments.checkin_mode === "DISABLED"` (#15).
 */
export function readTournamentAutomationSettings(tournament: {
  automation_settings?: unknown;
  checkin_mode?: unknown;
}): TournamentAutomationSettings {
  const raw = tournament.automation_settings;
  const record = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const fallbackCheckinMode: AutomationCheckinMode =
    tournament.checkin_mode === "DISABLED" ? "DISABLED" : AUTOMATION_PRESET_AUTO.checkin_mode;

  const reg = AutomationRegistrationModeSchema.safeParse(record.registration_mode);
  const chk = AutomationCheckinModeSchema.safeParse(record.checkin_mode);
  const score = AutomationScoreValidationSchema.safeParse(record.score_validation);
  const bracket = AutomationBracketProgressionSchema.safeParse(record.bracket_progression);

  return {
    registration_mode: reg.success ? reg.data : AUTOMATION_PRESET_AUTO.registration_mode,
    checkin_mode: chk.success ? chk.data : fallbackCheckinMode,
    score_validation: score.success ? score.data : AUTOMATION_PRESET_AUTO.score_validation,
    bracket_progression: bracket.success ? bracket.data : AUTOMATION_PRESET_AUTO.bracket_progression,
  };
}

/** Convertit un mode de check-in granulaire en colonne historique `tournaments.checkin_mode` (#15). */
export function toLegacyCheckinMode(mode: AutomationCheckinMode): CheckinMode {
  return mode === "DISABLED" ? "DISABLED" : "ENABLED";
}

/**
 * AUTO-01 (#21) : Fusionne un patch `automation_settings` et/ou un `checkin_mode` historique,
 * garantissant une synchronisation bidirectionnelle entre les deux colonnes.
 */
export function mergeTournamentAutomationSettings(
  current: { automation_settings?: unknown; checkin_mode?: unknown },
  patch?: TournamentAutomationSettingsPatch,
  legacyCheckinMode?: CheckinMode,
): { automation_settings: TournamentAutomationSettings; checkin_mode: CheckinMode } {
  const base = readTournamentAutomationSettings(current);
  let nextCheckinMode: AutomationCheckinMode = base.checkin_mode;

  if (patch?.checkin_mode !== undefined) {
    nextCheckinMode = patch.checkin_mode;
  } else if (legacyCheckinMode === "DISABLED") {
    nextCheckinMode = "DISABLED";
  } else if (legacyCheckinMode === "ENABLED" && base.checkin_mode === "DISABLED") {
    nextCheckinMode = "REQUIRED_AUTO";
  }

  const nextSettings: TournamentAutomationSettings = {
    registration_mode: patch?.registration_mode ?? base.registration_mode,
    checkin_mode: nextCheckinMode,
    score_validation: patch?.score_validation ?? base.score_validation,
    bracket_progression: patch?.bracket_progression ?? base.bracket_progression,
  };

  return {
    automation_settings: nextSettings,
    checkin_mode: toLegacyCheckinMode(nextSettings.checkin_mode),
  };
}

export interface RegistrationOpenTournament {
  status?: string | null;
  is_registration_open?: boolean | null;
  start_at?: string | null;
  start_date?: string | null;
  checkin_start_at?: string | null;
  checkin_mode?: unknown;
  automation_settings?: unknown;
}

/**
 * AUTO-02 (#21) : Règle canonique unique d'ouverture des inscriptions (Discord, API Web et UI).
 * - Un tournoi hors `DRAFT`/`REGISTRATION` est toujours fermé.
 * - `is_registration_open` doit être explicitement `true` (fail-closed : `false` ou `null` = fermé,
 *   y compris en mode `AUTO` lorsqu'un TO ferme manuellement les inscriptions).
 * - En mode `registration_mode = AUTO`, l'arrivée de `checkin_start_at` ou `start_at`/`start_date`
 *   clôt automatiquement les inscriptions. En `MANUAL`, les dates ne bloquent pas.
 */
export function isTournamentRegistrationOpen(
  tournament: RegistrationOpenTournament,
  now: Date = new Date(),
): boolean {
  if (tournament.status !== "DRAFT" && tournament.status !== "REGISTRATION") {
    return false;
  }
  if (tournament.is_registration_open !== true) {
    return false;
  }
  const automation = readTournamentAutomationSettings(tournament);
  if (automation.registration_mode === "MANUAL") {
    return true;
  }
  const nowMs = now.getTime();
  const checkinStartMs = tournament.checkin_start_at ? new Date(tournament.checkin_start_at).getTime() : Number.NaN;
  if (!Number.isNaN(checkinStartMs) && nowMs >= checkinStartMs) {
    return false;
  }
  const startRaw = tournament.start_at ?? tournament.start_date;
  const startMs = startRaw ? new Date(startRaw).getTime() : Number.NaN;
  if (!Number.isNaN(startMs) && nowMs >= startMs) {
    return false;
  }
  return true;
}

// Plafond de génération d'équipes fictives (back-office de test) : borne l'UI et l'API bot.
export const MAX_FAKE_TEAMS = 64;

// SEC-27 / RFC 0001 : plafond d'organisations possédées (ORG_OWNER) par un même utilisateur.
export const MAX_OWNED_ORGANIZATIONS = 5;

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

export const OrganizationRoleSchema = z.enum(["ORG_OWNER", "ORG_ADMIN", "ORG_TO"]);
export type OrganizationRole = z.infer<typeof OrganizationRoleSchema>;

export const OrganizationMemberRoleSchema = z.enum(["ORG_OWNER", "ORG_ADMIN", "ORG_TO", "CASTER", "STATISTICIAN", "MEMBER"]);
export type OrganizationMemberRole = z.infer<typeof OrganizationMemberRoleSchema>;

export const TournamentStaffRoleSchema = z.enum(["TOURNAMENT_TO", "CASTER", "STATISTICIAN"]);
export type TournamentStaffRole = z.infer<typeof TournamentStaffRoleSchema>;

export const IntegrationProviderSchema = z.enum(["DISCORD", "TWITCH", "AI"]);
export type IntegrationProvider = z.infer<typeof IntegrationProviderSchema>;

export const IntegrationStatusSchema = z.enum(["CONNECTED", "DEGRADED", "REVOKED", "DISCONNECTED"]);
export type IntegrationStatus = z.infer<typeof IntegrationStatusSchema>;

export const AccessSourceSchema = z.enum(["NATIVE", "DISCORD", "TWITCH", "AI"]);
export type AccessSource = z.infer<typeof AccessSourceSchema>;

export interface Organization {
  id: string;
  slug: string;
  name: string;
  logo_url?: string | null;
  icon_url?: string | null;
  language: Locale;
  invite_url?: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrganizationMember {
  organization_id: string;
  user_id: string;
  role: OrganizationMemberRole;
  created_at: string;
}

export interface TournamentStaff {
  tournament_id: string;
  user_id: string;
  role: TournamentStaffRole;
  created_at: string;
}

export interface OrganizationIntegration {
  id: string;
  organization_id: string;
  provider: IntegrationProvider;
  type?: IntegrationProvider;
  external_id: string | null;
  enabled: boolean;
  config: Record<string, unknown>;
  status: IntegrationStatus;
  last_error?: string | null;
  last_sync_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrganizationInvite {
  id: string;
  organization_id: string;
  role: "ORG_ADMIN" | "ORG_TO" | "CASTER" | "STATISTICIAN" | "MEMBER" | "TOURNAMENT_TO";
  tournament_id?: string | null;
  created_by: string;
  expires_at: string;
  used_by?: string | null;
  used_at?: string | null;
  created_at: string;
}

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

// Common Domain Interfaces
export interface Tournament {
  id: string;
  organization_id: string;
  name: string;
  description?: string | null;
  is_public: boolean;
  status: TournamentStatus;
  game_type: GameType;
  participation_mode?: ParticipationMode;
  team_size?: number | null;
  platform?: TournamentPlatform;
  match_format_summary?: string | null;
  player_id_type?: PlayerIdType;
  player_id_label?: string | null;
  player_id_required?: boolean;
  language: Locale;
  checkin_mode?: CheckinMode;
  automation_settings?: TournamentAutomationSettings | null;
  start_at?: string | null;
  start_date?: string | null;
  is_registration_open?: boolean | null;
  checkin_message_id?: string | null;
  tie_breaker_method?: string | null;
  checkin_start_at?: string | null;
  checkin_end_at?: string | null;
  discord_config?: TournamentDiscordConfig | null;
  created_at: string;
  updated_at: string;
}

export interface Phase {
  id: string;
  tournament_id: string;
  name: string;
  phase_order: number;
  format: PhaseType;
  max_groups?: number | null;
  allow_asymmetric_groups?: boolean;
  bracket_size?: number;
  settings?: Record<string, any>;
  discord_channel_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Team {
  id: string;
  tournament_id: string;
  name: string;
  captain_discord_id: string;
  is_checked_in: boolean;
  created_at: string;
  updated_at: string;
}

export interface Match {
  id: string;
  phase_id: string;
  team1_id?: string | null;
  team2_id?: string | null;
  team1_score: number;
  team2_score: number;
  status: string;
  round_number?: number;
  match_number?: number;
  group_id?: string | null;
  next_match_winner_id?: string | null;
  next_match_loser_id?: string | null;
  created_at: string;
  updated_at: string;
}

// Invitation Discord publique (conservée pour reconnaître les invitations Discord côté UI).
export const DiscordSnowflakeSchema = z.string().regex(/^\d{17,20}$/, "Identifiant Discord invalide");

export const DiscordInviteUrlSchema = z
  .string()
  .trim()
  .regex(/^https:\/\/(discord\.gg|discord\.com\/invite)\/[A-Za-z0-9-]+$/, "Invitation Discord invalide");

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

export interface ServerSettings {
  organization_id?: string;
  slug?: string;
  guild_id: string;
  guild_name: string | null;
  guild_icon: string | null;
  bot_present: boolean;
  invite_url: string | null;
  language: Locale;
  to_role_id: string | null;
  captain_role_id: string | null;
  checkin_channel_id: string | null;
  announcement_channel_id: string | null;
  registration_channel_id: string | null;
  updated_at: string;
}

// Motif d'accès au back-office d'un serveur (colonne guild_admins.reason).
export const GuildAdminReasonSchema = z.enum(["SERVER_OWNER", "ADMINISTRATOR", "MANAGE_GUILD", "TO_ROLE"]);
export type GuildAdminReason = z.infer<typeof GuildAdminReasonSchema>;

/**
 * Motif d'une ligne de l'annuaire guild_admins (serveurs affichés dans le hub). TOURNAMENT_TO_ROLE : le membre ne
 * porte que le rôle TO d'un tournoi non archivé. Ce motif n'est jamais un motif d'accès SERVER (SEC-24) :
 * GuildAccessSchema le refuse, et seul le bot décide de l'accès (SEC-17).
 */
export const GuildDirectoryReasonSchema = z.enum([...GuildAdminReasonSchema.options, "TOURNAMENT_TO_ROLE"]);
export type GuildDirectoryReason = z.infer<typeof GuildDirectoryReasonSchema>;

/**
 * Accès d'un membre au back-office d'un serveur (SEC-11) :
 * - SERVER : propriétaire, Administrateur, Gérer le serveur ou rôle TO du serveur (server_settings.to_role_id) ;
 * - TOURNAMENT : rôle TO propre à certains tournois (tournaments.discord_to_role_id), limité à ces tournois.
 */
export type GuildAccess =
  | { level: "SERVER"; reason: GuildAdminReason; nativeRole?: OrganizationRole; source?: AccessSource }
  | {
      level: "TOURNAMENT";
      tournamentIds: readonly string[];
      tournamentRoles?: Readonly<Record<string, TournamentStaffRole>>;
      source?: AccessSource;
    };

/**
 * Accès généralisé à une organisation (RFC 0001 / #97) :
 * - ORGANIZATION : rôle natif (ORG_OWNER, ORG_ADMIN, ORG_TO) ou issu d'une intégration active ;
 * - SERVER : alias historique (compatible avec GuildAccess) ;
 * - TOURNAMENT : accès limité à certains tournois (TOURNAMENT_TO, CASTER, STATISTICIAN).
 */
export type OrganizationAccess =
  | { level: "ORGANIZATION"; role: OrganizationRole; source?: AccessSource; reason?: GuildAdminReason }
  | GuildAccess;

/** Validation de `GuildAccess` reçu d'un tiers (réponse du bot côté web). */
export const GuildAccessSchema = z.discriminatedUnion("level", [
  z.object({
    level: z.literal("SERVER"),
    reason: GuildAdminReasonSchema,
    nativeRole: OrganizationRoleSchema.optional(),
    source: AccessSourceSchema.optional(),
  }),
  z.object({
    level: z.literal("TOURNAMENT"),
    tournamentIds: z.array(z.string().min(1)),
    tournamentRoles: z.record(z.string(), TournamentStaffRoleSchema).optional(),
    source: AccessSourceSchema.optional(),
  }),
]);

export const OrganizationAccessSchema = z.discriminatedUnion("level", [
  z.object({
    level: z.literal("ORGANIZATION"),
    role: OrganizationRoleSchema,
    source: AccessSourceSchema.optional(),
    reason: GuildAdminReasonSchema.optional(),
  }),
  z.object({
    level: z.literal("SERVER"),
    reason: GuildAdminReasonSchema,
    nativeRole: OrganizationRoleSchema.optional(),
    source: AccessSourceSchema.optional(),
  }),
  z.object({
    level: z.literal("TOURNAMENT"),
    tournamentIds: z.array(z.string().min(1)),
    tournamentRoles: z.record(z.string(), TournamentStaffRoleSchema).optional(),
    source: AccessSourceSchema.optional(),
  }),
]);

/**
 * MANAGE_TOURNAMENT_ROLES : modifier les rôles d'un tournoi (discord_to_role_id, discord_captain_role_id).
 * Le rôle TO d'un tournoi désigne qui le gère : un TO de tournoi ne peut donc pas le changer (SEC-22).
 */
export const GUILD_ACTIONS = [
  "MANAGE_SERVER_SETTINGS",
  "CREATE_TOURNAMENT",
  "DELETE_TOURNAMENT",
  "MANAGE_TOURNAMENT",
  "MANAGE_TOURNAMENT_ROLES",
] as const;
export type GuildAction = (typeof GUILD_ACTIONS)[number];

export const ORGANIZATION_ACTIONS = [
  ...GUILD_ACTIONS,
  "MANAGE_ORG_SETTINGS",
  "MANAGE_INTEGRATIONS",
  "MANAGE_ORG_MEMBERS",
  "TRANSFER_OWNERSHIP",
  "DELETE_ORGANIZATION",
  "SCORE_MATCH",
  "VIEW_PRIVATE_TOURNAMENT",
] as const;
export type OrganizationAction = (typeof ORGANIZATION_ACTIONS)[number];

/** Motifs de refus d'accès, partagés par le bot (champ `code` des réponses) et le web (messages traduits). */
export const AccessDeniedCodeSchema = z.enum([
  "NOT_LOGGED_IN",
  "NOT_A_MEMBER",
  "NO_RIGHTS",
  "BOT_NOT_IN_GUILD",
  "CHECK_FAILED",
  "SERVER_SETTINGS_RESERVED",
  // SEC-21 : route réservée au niveau SERVER (création, archivage, paramètres serveur…), refusée au TO de tournoi.
  "SERVER_LEVEL_REQUIRED",
  // SEC-22 : modification des rôles d'un tournoi refusée au TO de ce tournoi.
  "TOURNAMENT_ROLES_RESERVED",
  // SEC-21 (#88) : salon Discord inaccessible au membre demandeur ou au bot.
  "CHANNEL_NOT_ACCESSIBLE",
]);
export type AccessDeniedCode = z.infer<typeof AccessDeniedCodeSchema>;

export const PermissionResponseSchema = z.discriminatedUnion("hasPermission", [
  z.object({ hasPermission: z.literal(true), access: OrganizationAccessSchema }),
  z.object({
    hasPermission: z.literal(false),
    reason: z.enum(["NOT_A_MEMBER", "NO_RIGHTS", "BOT_NOT_IN_GUILD"]),
  }),
]);
export type PermissionResponse = z.infer<typeof PermissionResponseSchema>;

/**
 * SEC-19 : code stable d'une réponse 5xx du bot (`{ error: "Internal Server Error", code }`).
 * Le détail de l'erreur reste dans les logs du bot ; le web affiche un message générique traduit.
 */
export const INTERNAL_ERROR_CODE = "INTERNAL_ERROR";
export type InternalErrorCode = typeof INTERNAL_ERROR_CODE;

/** Les paramètres du serveur décident qui est TO : ils restent hors de portée du rôle TO (SEC-16). */
const SERVER_SETTINGS_REASONS: ReadonlySet<GuildAdminReason> = new Set(["SERVER_OWNER", "ADMINISTRATOR", "MANAGE_GUILD"]);

function resolveEffectiveOrgRole(access: Exclude<OrganizationAccess, { level: "TOURNAMENT" }>): OrganizationRole {
  if (access.level === "ORGANIZATION") return access.role;
  if (access.nativeRole) return access.nativeRole;
  // SEC-38 : ORG_OWNER est exclusivement natif (RFC Q2). Le propriétaire du serveur Discord vaut ORG_ADMIN.
  if (SERVER_SETTINGS_REASONS.has(access.reason)) return "ORG_ADMIN";
  return "ORG_TO";
}

/** Règle pure des actions autorisées (SEC-15 / SEC-16 / RFC 0001), partagée par le bot et le web. Fermée par défaut. */
export function canPerform(
  access: OrganizationAccess,
  action: OrganizationAction,
  tournamentId?: string,
): boolean {
  if (access.level === "TOURNAMENT") {
    if (tournamentId === undefined || !access.tournamentIds.includes(tournamentId)) return false;
    const role: TournamentStaffRole = access.tournamentRoles?.[tournamentId] ?? "TOURNAMENT_TO";
    switch (action) {
      case "MANAGE_TOURNAMENT":
        return role === "TOURNAMENT_TO";
      case "SCORE_MATCH":
        return role === "TOURNAMENT_TO" || role === "STATISTICIAN";
      case "VIEW_PRIVATE_TOURNAMENT":
        return role === "TOURNAMENT_TO" || role === "STATISTICIAN" || role === "CASTER";
      default:
        return false;
    }
  }

  const orgRole = resolveEffectiveOrgRole(access);
  switch (action) {
    case "TRANSFER_OWNERSHIP":
    case "DELETE_ORGANIZATION":
      return orgRole === "ORG_OWNER";
    case "MANAGE_SERVER_SETTINGS":
    case "MANAGE_ORG_SETTINGS":
    case "MANAGE_INTEGRATIONS":
    case "MANAGE_ORG_MEMBERS":
      return orgRole === "ORG_OWNER" || orgRole === "ORG_ADMIN";
    case "CREATE_TOURNAMENT":
    case "DELETE_TOURNAMENT":
    case "MANAGE_TOURNAMENT":
    case "MANAGE_TOURNAMENT_ROLES":
    case "SCORE_MATCH":
    case "VIEW_PRIVATE_TOURNAMENT":
      return orgRole === "ORG_OWNER" || orgRole === "ORG_ADMIN" || orgRole === "ORG_TO";
    default:
      return false;
  }
}

export const CreateOrganizationSchema = z.object({
  name: z.string().trim().min(2, "Le nom de l'organisation doit comporter au moins 2 caractères").max(100),
  slug: OrganizationSlugSchema,
  language: LocaleSchema.optional().default("fr"),
  logo_url: z.string().url().optional().nullable(),
  invite_url: z
    .union([PublicContactUrlSchema, z.literal(""), z.null()])
    .optional()
    .transform((v) => (v === undefined ? undefined : v || null)),
});
export type CreateOrganizationInput = z.infer<typeof CreateOrganizationSchema>;

export const UpdateOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  slug: OrganizationSlugSchema.optional(),
  language: LocaleSchema.optional(),
  logo_url: z.string().url().optional().nullable(),
  invite_url: z
    .union([PublicContactUrlSchema, z.literal(""), z.null()])
    .optional()
    .transform((v) => (v === undefined ? undefined : v || null)),
});
export type UpdateOrganizationInput = z.infer<typeof UpdateOrganizationSchema>;

export const UpsertOrganizationMemberSchema = z.object({
  user_id: z.string().trim().min(1),
  role: OrganizationMemberRoleSchema,
});
export type UpsertOrganizationMemberInput = z.infer<typeof UpsertOrganizationMemberSchema>;

export const UpsertTournamentStaffSchema = z.object({
  user_id: z.string().trim().min(1),
  role: TournamentStaffRoleSchema,
});
export type UpsertTournamentStaffInput = z.infer<typeof UpsertTournamentStaffSchema>;

const NullableSnowflake = z
  .union([DiscordSnowflakeSchema, z.literal(""), z.null()])
  .transform((value) => value || null);

/** Paramètres non secrets par intégration (RFC 5.2) : toute clé inconnue, donc tout secret mal rangé, est refusée (SEC-08). */
export const DiscordIntegrationConfigSchema = z
  .object({
    to_role_id: NullableSnowflake,
    captain_role_id: NullableSnowflake,
    registration_channel_id: NullableSnowflake,
    announcement_channel_id: NullableSnowflake,
    checkin_channel_id: NullableSnowflake,
    modules: DiscordModulesConfigSchema,
  })
  .partial()
  .strict();
export const TwitchIntegrationConfigSchema = z
  .object({ channel_login: z.string().trim().min(1).max(50) })
  .partial()
  .strict();
export const AiIntegrationConfigSchema = z
  .object({ model: z.string().trim().min(1).max(100) })
  .partial()
  .strict();

const IntegrationEnvelope = {
  enabled: z.boolean().optional(),
  secret_payload: z.string().trim().min(1).optional(),
  cleanupExternalResources: z.boolean().optional().default(false),
};

export const UpdateIntegrationSchema = z.discriminatedUnion("provider", [
  z.object({
    ...IntegrationEnvelope,
    provider: z.literal("DISCORD"),
    external_id: DiscordSnowflakeSchema.optional().nullable(),
    config: DiscordIntegrationConfigSchema.optional(),
  }),
  z.object({
    ...IntegrationEnvelope,
    provider: z.literal("TWITCH"),
    external_id: z.string().trim().min(1).optional().nullable(),
    config: TwitchIntegrationConfigSchema.optional(),
  }),
  z.object({
    ...IntegrationEnvelope,
    provider: z.literal("AI"),
    external_id: z.string().trim().min(1).optional().nullable(),
    config: AiIntegrationConfigSchema.optional(),
  }),
]);
export type UpdateIntegrationInput = z.infer<typeof UpdateIntegrationSchema>;

export const TransferOwnershipSchema = z.object({
  new_owner_id: z.string().trim().min(1),
  demote_self: z.boolean().default(false),
});

/** Le slug retapé confirme une suppression irréversible (cascade sur tous les tournois). */
export const DeleteOrganizationSchema = z.object({ confirm_slug: z.string().trim().min(1) });

export const INVITE_MAX_HOURS = 24 * 30;

/** Invitation à l'organisation (sans tournoi) ou au staff d'un tournoi. Jamais ORG_OWNER : la propriété se transfère. */
export const CreateInviteSchema = z
  .object({
    role: z.enum(["ORG_ADMIN", "ORG_TO", "CASTER", "STATISTICIAN", "MEMBER", "TOURNAMENT_TO"]),
    tournament_id: z.string().uuid().optional(),
    expires_in_hours: z.number().int().min(1).max(INVITE_MAX_HOURS).default(72),
  })
  .refine(
    (invite) =>
      invite.tournament_id
        ? ["TOURNAMENT_TO", "CASTER", "STATISTICIAN"].includes(invite.role)
        : invite.role !== "TOURNAMENT_TO",
    "Rôle incompatible avec la portée de l'invitation",
  );

export const AcceptInviteSchema = z.object({ token: z.string().trim().min(32).max(128) });

const NullableDateInput = z
  .union([z.string(), z.null()])
  .transform((value) => (typeof value === "string" && value.trim().length > 0 ? value.trim() : null))
  .refine((value) => value === null || !Number.isNaN(Date.parse(value)), "Date invalide (format ISO attendu)");

const NullablePlayerIdLabelInput = z
  .union([z.string(), z.null()])
  .transform((value) => (typeof value === "string" && value.trim().length > 0 ? value.trim() : null));

// Common Zod Schemas
export const CreateTournamentSchema = z
  .object({
    name: z.string().trim().min(2, "Le nom du tournoi doit comporter au moins 2 caractères").max(100),
    organization_id: z.string().min(1).optional(),
    description: z.string().optional().nullable(),
    game_type: GameTypeSchema.default("GENERIC"),
    participation_mode: ParticipationModeSchema.default("TEAM"),
    team_size: TeamSizeSchema.nullable().optional(),
    platform: TournamentPlatformSchema.default("CROSSPLAY"),
    match_format_summary: MatchFormatSummarySchema.nullable().optional(),
    player_id_type: PlayerIdTypeSchema.default("NONE"),
    player_id_label: NullablePlayerIdLabelInput.optional(),
    player_id_required: z.boolean().default(false),
    language: LocaleSchema.optional(),
    checkin_mode: CheckinModeSchema.default("ENABLED"),
    automation_settings: TournamentAutomationSettingsPatchSchema.optional(),
    start_at: NullableDateInput.optional(),
    checkin_start_at: NullableDateInput.optional(),
    checkin_end_at: NullableDateInput.optional(),
    discord_registration_channel_id: NullableSnowflake.optional(),
    discord_announcement_channel_id: NullableSnowflake.optional(),
    discord_checkin_channel_id: NullableSnowflake.optional(),
    discord_captain_role_id: NullableSnowflake.optional(),
    discord_to_role_id: NullableSnowflake.optional(),
  })
  .superRefine((data, ctx) => {
    if (data.player_id_type === "CUSTOM") {
      if (!data.player_id_label) {
        ctx.addIssue({
          code: "custom",
          path: ["player_id_label"],
          message: "Le libellé de l'identifiant personnalisé est obligatoire",
        });
      } else {
        const parsedLabel = PlayerIdLabelSchema.safeParse(data.player_id_label);
        if (!parsedLabel.success) {
          ctx.addIssue({
            code: "custom",
            path: ["player_id_label"],
            message: parsedLabel.error.issues[0]?.message ?? "Libellé d'identifiant invalide",
          });
        }
      }
    }
  })
  .transform((data) => {
    const mergedAutomation = mergeTournamentAutomationSettings(
      {},
      data.automation_settings,
      data.checkin_mode,
    );
    return {
      ...data,
      team_size: data.participation_mode === "FFA" ? null : (data.team_size ?? null),
      match_format_summary: data.match_format_summary ?? null,
      ...normalizeTournamentPlayerIdFields({
        player_id_type: data.player_id_type,
        player_id_label: data.player_id_label,
        player_id_required: data.player_id_required,
      }),
      ...mergedAutomation,
    };
  });
export type CreateTournamentInput = z.infer<typeof CreateTournamentSchema>;

/** Corps validé à la frontière de PUT /api/tournaments/:id/settings (AUD-DAT-01) : seuls les champs fournis sont modifiés. */
export const UpdateTournamentSettingsSchema = z
  .object({
    game_type: GameTypeSchema.optional(),
    participation_mode: ParticipationModeSchema.optional(),
    team_size: TeamSizeSchema.nullable().optional(),
    platform: TournamentPlatformSchema.optional(),
    match_format_summary: MatchFormatSummarySchema.nullable().optional(),
    player_id_type: PlayerIdTypeSchema.optional(),
    player_id_label: NullablePlayerIdLabelInput.optional(),
    player_id_required: z.boolean().optional(),
    checkin_mode: CheckinModeSchema.optional(),
    automation_settings: TournamentAutomationSettingsPatchSchema.optional(),
    start_at: NullableDateInput.optional(),
    checkin_start_at: NullableDateInput.optional(),
    checkin_end_at: NullableDateInput.optional(),
    discord_registration_channel_id: NullableSnowflake.optional(),
    discord_announcement_channel_id: NullableSnowflake.optional(),
    discord_checkin_channel_id: NullableSnowflake.optional(),
    discord_captain_role_id: NullableSnowflake.optional(),
    discord_to_role_id: NullableSnowflake.optional(),
    discord_modules: DiscordModulesConfigSchema.optional(),
    discord_templates: DiscordTemplatesConfigSchema.optional(),
    discord_registration_modal_mode: DiscordRegistrationModalModeSchema.optional(),
    language: LocaleSchema.optional(),
  })
  .superRefine((data, ctx) => {
    if (typeof data.player_id_label === "string") {
      const parsedLabel = PlayerIdLabelSchema.safeParse(data.player_id_label);
      if (!parsedLabel.success) {
        ctx.addIssue({
          code: "custom",
          path: ["player_id_label"],
          message: parsedLabel.error.issues[0]?.message ?? "Libellé d'identifiant invalide",
        });
      }
    }
  });
export type UpdateTournamentSettingsInput = z.infer<typeof UpdateTournamentSettingsSchema>;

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

/** Sort des équipes non check-in au lancement : décision explicite du TO (LCH-01), jamais implicite. */
export const LaunchTournamentSchema = z.object({
  uncheckedTeams: z.enum(["keep", "remove"]).optional(),
});
export type LaunchTournamentInput = z.infer<typeof LaunchTournamentSchema>;

/** Échec isolé d'une intégration : la mutation métier a réussi, l'effet externe est à rejouer (INT-01). */
export const IntegrationWarningCodeSchema = z.enum(["INTEGRATION_FAILED", "INTEGRATION_TIMEOUT"]);
export type IntegrationWarningCode = z.infer<typeof IntegrationWarningCodeSchema>;
export interface IntegrationWarning {
  provider: IntegrationProvider;
  code: IntegrationWarningCode;
}

/** Déclaration de score Web par le capitaine d'une équipe participante ou un membre du staff (SEC-30 / INT-02). */
export const WebReportScoreSchema = z.object({
  team1_score: z.number().int().min(0).max(99),
  team2_score: z.number().int().min(0).max(99),
});
export type WebReportScoreInput = z.infer<typeof WebReportScoreSchema>;

const SafeTeamNameSchema = z
  .string()
  .trim()
  .min(1, "Le nom de l'équipe est obligatoire")
  .max(TEAM_NAME_MAX_LENGTH, `Le nom de l'équipe ne peut pas dépasser ${TEAM_NAME_MAX_LENGTH} caractères`)
  .refine((value) => !CONTROL_CHAR_REGEX.test(value), "Le nom de l'équipe contient des caractères invalides");

const SafeIngameNameSchema = z
  .string()
  .trim()
  .min(1, "Le pseudo en jeu est obligatoire")
  .max(50, "Le pseudo en jeu ne peut pas dépasser 50 caractères")
  .refine((value) => !CONTROL_CHAR_REGEX.test(value), "Le pseudo en jeu contient des caractères invalides");

const OptionalPlayerIdentifierSchema = z
  .string()
  .trim()
  .max(PLAYER_IDENTIFIER_MAX_LENGTH, `L'identifiant joueur ne peut pas dépasser ${PLAYER_IDENTIFIER_MAX_LENGTH} caractères`)
  .refine((value) => !CONTROL_CHAR_REGEX.test(value), "L'identifiant joueur contient des caractères invalides")
  .default("");

const WebRosterMemberSchema = z.object({
  ingame_name: SafeIngameNameSchema,
  friend_code: OptionalPlayerIdentifierSchema,
});

const WebUpdateRosterMemberSchema = WebRosterMemberSchema.extend({
  /** Identifiant existant du coéquipier (utilisé uniquement pour préserver son user_id Discord côté serveur, AUD-DAT-02). */
  id: z.string().uuid().optional(),
});

/** Inscription autonome d'une équipe ou d'un participant FFA depuis le portail Web (INT-02 / REG-11 / REG-12). */
export const WebRegisterTeamSchema = z.object({
  /** Jeton du lien de partage : donne accès à l'inscription d'un tournoi privé (RFC, décision 3). */
  invite_token: z.string().trim().min(32).max(128).optional(),
  name: SafeTeamNameSchema.optional(),
  captain_ingame_name: SafeIngameNameSchema,
  captain_friend_code: OptionalPlayerIdentifierSchema,
  members: z.array(WebRosterMemberSchema).max(WEB_TEAM_MEMBERS_MAX).default([]),
});
export type WebRegisterTeamInput = z.infer<typeof WebRegisterTeamSchema>;

/** Édition autonome du roster par le capitaine (ou participant FFA) avant le lancement du tournoi (REG-12). */
export const WebUpdateRosterSchema = z.object({
  captain_ingame_name: SafeIngameNameSchema,
  captain_friend_code: OptionalPlayerIdentifierSchema,
  members: z.array(WebUpdateRosterMemberSchema).max(WEB_TEAM_MEMBERS_MAX).default([]),
  confirm_checkin_invalidation: z.boolean().optional().default(false),
});
export type WebUpdateRosterInput = z.infer<typeof WebUpdateRosterSchema>;

/** Corps de `POST /api/tournaments/:id/registrations` (ouverture / fermeture des inscriptions, AUTO-02). */
export const TournamentRegistrationActionSchema = z.object({
  action: z.enum(["open", "close"]),
});
export type TournamentRegistrationActionInput = z.infer<typeof TournamentRegistrationActionSchema>;

export const ReportScoreSchema = z.object({
  match_id: z.string().uuid(),
  team1_score: z.number().min(0),
  team2_score: z.number().min(0),
  reported_by_team_id: z.string().optional(),
});

/** Bornes d'un score saisi (alignées sur `isValidScore` côté Discord et la contrainte SQL `>= 0`). */
const MATCH_SCORE_MAX = 99;
const MatchScoreSchema = z.number().int().min(0).max(MATCH_SCORE_MAX);

/** Statuts qu'un TO peut imposer via un score forcé : résultat ordinaire ou forfait (SCR-10). */
export const FORCE_SCORE_STATUSES = ["COMPLETED", "FF"] as const;

/** Corps de `PUT /api/matches/:id/force-score` (back-office). Les clés inconnues (`guildId`) sont retirées. */
export const ForceScoreSchema = z.object({
  team1_score: MatchScoreSchema,
  team2_score: MatchScoreSchema,
  status: z.enum(FORCE_SCORE_STATUSES),
});
export type ForceScoreInput = z.infer<typeof ForceScoreSchema>;

// Plafond de membres sur les routes back-office (`POST /api/teams`, `PUT /api/teams/:id`).
export const TEAM_MEMBERS_MAX = 10;

/**
 * Vérifie si une chaîne correspond à un snowflake Discord réel valide (17 à 20 chiffres numériques).
 * Utilisé pour filtrer les identifiants d'organisation (slugs, UUID) des appels Discord API (SEC-11 / ORG-04).
 */
export function isDiscordSnowflake(id: string | null | undefined): boolean {
  return typeof id === "string" && /^\d{17,20}$/.test(id);
}

/**
 * Formate un libellé convivial pour un numéro de round.
 * Gère notamment la numérotation technique du Double Élimination :
 * - Winners Bracket : r < 10 -> "Winners - Round {r}"
 * - Losers Bracket  : 11 <= r < 21 -> "Losers - Round {r - 10}"
 * - Grand Final     : r === 21 -> "Grande Finale" / "Grand Final"
 * - GF Reset        : r === 22 -> "Grande Finale (Reset)" / "Grand Final (Reset)"
 */
export function formatRoundName(roundNumber: number, phaseFormat?: string, locale: "fr" | "en" = "fr"): string {
  if (phaseFormat === "DOUBLE_ELIM") {
    if (roundNumber < 10) {
      return `Winners - Round ${roundNumber}`;
    }
    if (roundNumber >= 11 && roundNumber < 21) {
      return `Losers - Round ${roundNumber - 10}`;
    }
    if (roundNumber === 21) {
      return locale === "fr" ? "Grande Finale" : "Grand Final";
    }
    if (roundNumber === 22) {
      return locale === "fr" ? "Grande Finale (Reset)" : "Grand Final (Reset)";
    }
  }
  return `Round ${roundNumber}`;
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

export const CreateTeamMemberSchema = z.object({
  user_id: DiscordSnowflakeSchema.nullable().default(null),
  ingame_name: z.string().trim().max(50),
  friend_code: z.string().trim().max(PLAYER_IDENTIFIER_MAX_LENGTH),
  is_captain: z.boolean().default(false),
});

/**
 * Corps de `POST /api/teams` (ajout manuel d'une équipe par un TO, REG-09).
 * `is_checked_in` absent ➜ le bot applique la règle par défaut selon l'état du tournoi.
 */
export const CreateTeamSchema = z.object({
  tournament_id: z.string().uuid(),
  name: z.string().trim().min(1, "Le nom de l'équipe est obligatoire").max(TEAM_NAME_MAX_LENGTH),
  captain_discord_id: DiscordSnowflakeSchema,
  is_checked_in: z.boolean().optional(),
  members: z.array(CreateTeamMemberSchema).max(TEAM_MEMBERS_MAX).default([]),
});
export type CreateTeamInput = z.infer<typeof CreateTeamSchema>;

/**
 * Corps de `PUT /api/teams/:id` (modification d'une équipe par un TO, REG-10).
 * `captain_discord_id` absent ➜ inchangé (jamais `null` : colonne NOT NULL) ;
 * `members` absent ou vide ➜ roster inchangé, sinon il est remplacé en entier.
 */
export const UpdateTeamSchema = z.object({
  name: CreateTeamSchema.shape.name,
  captain_discord_id: DiscordSnowflakeSchema.optional(),
  members: z.array(CreateTeamMemberSchema).max(TEAM_MEMBERS_MAX).optional(),
});
export type UpdateTeamInput = z.infer<typeof UpdateTeamSchema>;

/**
 * Corps de `POST /api/teams/generate-fake` (back-office de test, REG-07). Un `count` au-delà de
 * `MAX_FAKE_TEAMS` reste accepté : la route le plafonne. Les clés inconnues (`guildId`) sont retirées.
 */
export const GenerateFakeTeamsSchema = z.object({
  tournament_id: z.string().uuid(),
  count: z.number().int().positive(),
});
export type GenerateFakeTeamsInput = z.infer<typeof GenerateFakeTeamsSchema>;

// ─── Placement d'une phase (PUT /api/phases/:id/seeding) ─────────────────────

/** Nombre maximal d'emplacements d'une phase : borne la taille du placement et la valeur absolue d'un seed. */
export const MAX_PHASE_SEEDS = 256;

const PhaseSeedSchema = z.object({
  team_id: z.string().uuid(),
  // Seed négatif = départ en bracket perdant (double élimination) ; 0 n'est pas un emplacement.
  seed: z.number().int().min(-MAX_PHASE_SEEDS).max(MAX_PHASE_SEEDS).refine((seed) => seed !== 0, "Seed invalide"),
});

/**
 * Corps de `PUT /api/phases/:id/seeding` (PH-02). Tableau vide ➜ la phase est vidée.
 * Une équipe n'occupe qu'un emplacement et un emplacement (|seed|, `3` et `-3` compris) n'a qu'une équipe.
 * Les clés inconnues (`guildId`) sont retirées.
 */
export const PhaseSeedingSchema = z.object({
  participants: z
    .array(PhaseSeedSchema)
    .max(MAX_PHASE_SEEDS)
    .refine((list) => new Set(list.map((p) => p.team_id)).size === list.length, "Équipe placée plusieurs fois")
    .refine((list) => new Set(list.map((p) => Math.abs(p.seed))).size === list.length, "Emplacement attribué plusieurs fois"),
});
export type PhaseSeedingInput = z.infer<typeof PhaseSeedingSchema>;

// ─── Barème de points des poules (phase.settings) ────────────────────────────
// Source unique partagée par le formulaire web, la route PUT /api/phases/:id,
// le classement persisté (LeaderboardService) et le classement web (LeaderboardTable).

export const GROUP_POINTS_MIN = -99;
export const GROUP_POINTS_MAX = 99;

export const GROUP_POINTS_KEYS = ["points_win", "points_draw", "points_loss", "points_forfeit"] as const;
export type GroupPointsKey = (typeof GROUP_POINTS_KEYS)[number];
export type GroupPoints = Record<GroupPointsKey, number>;

export const GROUP_POINTS_DEFAULTS: Readonly<GroupPoints> = Object.freeze({
  points_win: 3,
  points_draw: 1,
  points_loss: 0,
  points_forfeit: 0,
});

/** Une valeur de points : entier borné (le forfait peut être négatif, à titre de pénalité). */
export const GroupPointValueSchema = z.number().int().min(GROUP_POINTS_MIN).max(GROUP_POINTS_MAX);

/**
 * Validation à l'écriture de `phase.settings` : les clés de points présentes doivent être valides,
 * les autres clés (bracket_reset, swiss_rounds_count…) sont conservées telles quelles.
 */
export const GroupPointsSettingsSchema = z
  .object({
    points_win: GroupPointValueSchema.optional(),
    points_draw: GroupPointValueSchema.optional(),
    points_loss: GroupPointValueSchema.optional(),
    points_forfeit: GroupPointValueSchema.optional(),
  })
  .passthrough();

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Lecture tolérante du barème : chaque clé valide est conservée, chaque clé absente ou invalide
 * (`""`, `NaN`, chaîne, décimal, hors bornes) retombe sur sa valeur par défaut.
 */
export function resolveGroupPoints(settings: unknown): GroupPoints {
  const source = isPlainObject(settings) ? settings : {};
  const resolved: GroupPoints = { ...GROUP_POINTS_DEFAULTS };
  for (const key of GROUP_POINTS_KEYS) {
    const parsed = GroupPointValueSchema.safeParse(source[key]);
    if (parsed.success) resolved[key] = parsed.data;
  }
  return resolved;
}

// ─── Classement d'une phase (poules & Suisse) ────────────────────────────────
// Calcul unique partagé par le classement persisté (LeaderboardService ➜ phase_teams)
// et le classement web (LeaderboardTable) : bot et web affichent les mêmes valeurs (LB-06).

/** Statuts de match qui comptent au classement ; tous les autres (PENDING, CONTESTED, DSQ…) sont ignorés. */
export const STANDINGS_MATCH_STATUSES = ["COMPLETED", "FF", "BYE"] as const;

/**
 * Match terminé : son résultat est acquis (`COMPLETED`, `FF`, `BYE`). Sert à la fin de ronde Suisse (SCR-08)
 * et suit exactement les statuts comptés au classement.
 */
export function isFinishedMatchStatus(status: string): boolean {
  return (STANDINGS_MATCH_STATUSES as readonly string[]).includes(status);
}

export interface PhaseCompletionInput {
  format?: string | null;
  settings?: { swiss_rounds_count?: number | null } | Record<string, unknown> | null;
}

export interface PhaseCompletionMatch {
  status: string;
  round_number?: number | null;
}

export interface PhaseCompletionState {
  totalMatches: number;
  completedMatches: number;
  currentRound: number;
  maxRounds: number | null;
  isFinished: boolean;
}

/**
 * AUTO-05 (#21) : Calcule l'avancement réel d'une phase (brackets, poules et Suisse).
 * En format SWISS, `matches` ne contient que les rondes déjà générées : la phase n'est terminée
 * que lorsque toutes les rondes prévues (`swiss_rounds_count`, défaut 3) sont générées et achevées.
 */
export function getPhaseCompletionState(
  phase: PhaseCompletionInput,
  matches: readonly PhaseCompletionMatch[],
): PhaseCompletionState {
  const totalMatches = matches.length;
  const completedMatches = matches.filter((m) => isFinishedMatchStatus(m.status)).length;
  const currentRound = matches.reduce((max, m) => Math.max(max, m.round_number ?? 0), 0);

  if (phase.format === "SWISS") {
    const rawMax =
      phase.settings && typeof phase.settings === "object" && "swiss_rounds_count" in phase.settings
        ? Number((phase.settings as { swiss_rounds_count?: unknown }).swiss_rounds_count)
        : Number.NaN;
    const maxRounds = Number.isInteger(rawMax) && rawMax > 0 ? rawMax : 3;
    const isFinished = totalMatches > 0 && completedMatches === totalMatches && currentRound >= maxRounds;
    return { totalMatches, completedMatches, currentRound, maxRounds, isFinished };
  }

  return {
    totalMatches,
    completedMatches,
    currentRound,
    maxRounds: null,
    isFinished: totalMatches > 0 && completedMatches === totalMatches,
  };
}

/** Statut d'un match généré et pas encore joué. */
export const MATCH_INITIAL_STATUS = "PENDING";

/**
 * Match réel (deux équipes) commencé : statut sorti de `PENDING` (joué, forfait, déclaré, contesté…) ou score non nul.
 * Un BYE (une seule équipe) n'est jamais commencé. Garde le placement d'une phase (SCR-09). Tout statut
 * terminé (`isFinishedMatchStatus`) est donc commencé, mais l'inverse est faux (`WAITING_VALIDATION`, `CONTESTED`).
 */
export function isMatchStarted(match: StandingsMatch): boolean {
  if (match.team1_id === null || match.team2_id === null) return false;
  return match.status !== MATCH_INITIAL_STATUS || (match.team1_score ?? 0) > 0 || (match.team2_score ?? 0) > 0;
}

/** Champs d'un match lus par le calcul du classement. */
export interface StandingsMatch {
  team1_id: string | null;
  team2_id: string | null;
  team1_score: number | null;
  team2_score: number | null;
  status: string;
}

export interface TeamStanding {
  played: number;
  wins: number;
  draws: number;
  losses: number;
  forfeits: number;
  score_for: number;
  score_against: number;
  differential: number;
  points: number;
}

type MatchOutcome = "win" | "draw" | "loss" | "forfeit";

function emptyStanding(): TeamStanding {
  return {
    played: 0, wins: 0, draws: 0, losses: 0, forfeits: 0,
    score_for: 0, score_against: 0, differential: 0, points: 0,
  };
}

function isStandingsStatus(status: string): boolean {
  return (STANDINGS_MATCH_STATUSES as readonly string[]).includes(status);
}

function applyOutcome(
  standing: TeamStanding,
  outcome: MatchOutcome,
  scoreFor: number,
  scoreAgainst: number,
  points: GroupPoints,
): void {
  standing.played += 1;
  standing.score_for += scoreFor;
  standing.score_against += scoreAgainst;
  standing.differential = standing.score_for - standing.score_against;
  switch (outcome) {
    case "win":
      standing.wins += 1;
      standing.points += points.points_win;
      break;
    case "draw":
      standing.draws += 1;
      standing.points += points.points_draw;
      break;
    case "loss":
      standing.losses += 1;
      standing.points += points.points_loss;
      break;
    case "forfeit":
      standing.forfeits += 1;
      standing.points += points.points_forfeit;
      break;
  }
}

/**
 * Classement des équipes `teamIds` à partir de leurs matchs.
 * - `COMPLETED` : victoire / nul / défaite selon le score.
 * - `FF` : forfait **exclusif** — le gagnant prend `points_win`, le perdant un forfait et `points_forfeit`
 *   (jamais `points_loss` en plus, LB-05). À égalité, double forfait (LB-07).
 * - `BYE`, ou adversaire `null` : victoire de l'équipe présente au barème `points_win` (LB-08, SWS-05).
 * Les équipes absentes de `teamIds` (autre groupe) ne sont pas créditées.
 */
export function computeStandings(
  teamIds: readonly string[],
  matches: readonly StandingsMatch[],
  points: GroupPoints,
): Map<string, TeamStanding> {
  const standings = new Map<string, TeamStanding>();
  for (const teamId of teamIds) standings.set(teamId, emptyStanding());

  for (const match of matches) {
    if (!isStandingsStatus(match.status)) continue;
    const s1 = match.team1_score ?? 0;
    const s2 = match.team2_score ?? 0;
    const team1 = match.team1_id === null ? undefined : standings.get(match.team1_id);
    const team2 = match.team2_id === null ? undefined : standings.get(match.team2_id);

    const isBye = match.status === "BYE" || match.team1_id === null || match.team2_id === null;
    if (isBye) {
      // Une seule équipe réelle : elle gagne, son score est le plus haut des deux (1-0 à la génération).
      const realTeam = match.team1_id !== null ? team1 : team2;
      if (realTeam) applyOutcome(realTeam, "win", Math.max(s1, s2), Math.min(s1, s2), points);
      continue;
    }

    let outcome1: MatchOutcome;
    let outcome2: MatchOutcome;
    if (match.status === "FF") {
      outcome1 = s1 > s2 ? "win" : "forfeit";
      outcome2 = s2 > s1 ? "win" : "forfeit";
    } else {
      outcome1 = s1 > s2 ? "win" : s1 < s2 ? "loss" : "draw";
      outcome2 = s2 > s1 ? "win" : s2 < s1 ? "loss" : "draw";
    }
    if (team1) applyOutcome(team1, outcome1, s1, s2, points);
    if (team2) applyOutcome(team2, outcome2, s2, s1, points);
  }

  return standings;
}

/** Ordre du classement : points ➜ différence ➜ score marqué (décroissants). */
export function compareStandings(
  a: Pick<TeamStanding, "points" | "differential" | "score_for">,
  b: Pick<TeamStanding, "points" | "differential" | "score_for">,
): number {
  if (b.points !== a.points) return b.points - a.points;
  if (b.differential !== a.differential) return b.differential - a.differential;
  return b.score_for - a.score_for;
}

/**
 * Confrontation directe entre 2 équipes (Head-to-Head).
 * Renvoie un nombre > 0 si teamA a l'avantage sur teamB,
 * < 0 si teamB a l'avantage, ou 0 en cas d'égalité ou si aucun match joué.
 */
export function computeHeadToHead(
  teamAId: string,
  teamBId: string,
  matches: readonly StandingsMatch[],
): number {
  let netWins = 0;
  let netScore = 0;

  for (const m of matches) {
    if (!isStandingsStatus(m.status)) continue;
    const isTeam1A = m.team1_id === teamAId && m.team2_id === teamBId;
    const isTeam2A = m.team2_id === teamAId && m.team1_id === teamBId;
    if (!isTeam1A && !isTeam2A) continue;

    const sA = (isTeam1A ? m.team1_score : m.team2_score) ?? 0;
    const sB = (isTeam1A ? m.team2_score : m.team1_score) ?? 0;

    if (sA > sB) netWins += 1;
    else if (sB > sA) netWins -= 1;

    netScore += sA - sB;
  }

  if (netWins !== 0) return netWins;
  return netScore;
}

/**
 * Calcul du score Buchholz (somme des points de tous les adversaires réels affrontés).
 * Ignore les matchs BYE et statuts non terminés.
 */
export function computeBuchholz(
  teamId: string,
  matches: readonly StandingsMatch[],
  standings: Map<string, Pick<TeamStanding, "points">>,
): number {
  let buchholz = 0;
  const facedOpponents = new Set<string>();

  for (const m of matches) {
    if (!isStandingsStatus(m.status)) continue;
    if (m.status === "BYE" || m.team1_id === null || m.team2_id === null) continue;

    let oppId: string | null = null;
    if (m.team1_id === teamId && m.team2_id) oppId = m.team2_id;
    else if (m.team2_id === teamId && m.team1_id) oppId = m.team1_id;

    if (oppId && !facedOpponents.has(oppId)) {
      facedOpponents.add(oppId);
      const oppStanding = standings.get(oppId);
      if (oppStanding) {
        buchholz += oppStanding.points;
      }
    }
  }

  return buchholz;
}

export interface TiebreakOptions {
  matches?: readonly StandingsMatch[];
  buchholzStandings?: Map<string, Pick<TeamStanding, "points">>;
}

/**
 * Ordre étendu du classement avec critères de départage e-sport :
 * 1. Points décroissants
 * 2. Différence de score (Goal Average direct) décroissante
 * 3. Confrontation directe (Head-to-Head) si match joué entre les 2 équipes
 * 4. Score Buchholz décroissant (en ronde suisse) si disponible
 * 5. Buts / scores marqués décroissants
 */
export function compareStandingsExtended(
  a: Pick<TeamStanding, "points" | "differential" | "score_for"> & { id: string },
  b: Pick<TeamStanding, "points" | "differential" | "score_for"> & { id: string },
  options?: TiebreakOptions,
): number {
  if (b.points !== a.points) return b.points - a.points;
  if (b.differential !== a.differential) return b.differential - a.differential;

  if (options?.matches) {
    const h2h = computeHeadToHead(a.id, b.id, options.matches);
    if (h2h !== 0) return -h2h; // si a a l'avantage (h2h > 0), a doit être placé avant b (négatif)
  }

  if (options?.buchholzStandings && options?.matches) {
    const bBuchholz = computeBuchholz(b.id, options.matches, options.buchholzStandings);
    const aBuchholz = computeBuchholz(a.id, options.matches, options.buchholzStandings);
    if (bBuchholz !== aBuchholz) return bBuchholz - aBuchholz;
  }

  return b.score_for - a.score_for;
}


