import { z } from "zod";
import type { IntegrationProvider, IntegrationStatus, Locale } from "./constants";

export const OrganizationRoleSchema = z.enum(["ORG_OWNER", "ORG_ADMIN", "ORG_TO"]);
export type OrganizationRole = z.infer<typeof OrganizationRoleSchema>;

export const OrganizationMemberRoleSchema = z.enum(["ORG_OWNER", "ORG_ADMIN", "ORG_TO", "CASTER", "STATISTICIAN", "MEMBER"]);
export type OrganizationMemberRole = z.infer<typeof OrganizationMemberRoleSchema>;

export const TournamentStaffRoleSchema = z.enum(["TOURNAMENT_TO", "CASTER", "STATISTICIAN"]);
export type TournamentStaffRole = z.infer<typeof TournamentStaffRoleSchema>;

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
