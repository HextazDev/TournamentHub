import { PermissionFlagsBits } from "discord.js";
import { readTournamentDiscordConfig, type GuildDirectoryReason } from "@hub/shared";
import { supabase } from "../lib/supabase";
import { logger } from "../utils/logger";
import { resolveAdminReason } from "../utils/adminAccess";
import { resolveOrganization } from "../utils/tenant";

/** Sous-ensemble de GuildMember utilisé ici (facilite les tests sans client Discord). */
export interface MemberLike {
  id: string;
  user: { bot: boolean };
  permissions: { has(flag: bigint): boolean };
  roles: { cache: { has(roleId: string): boolean } };
}

/** Sous-ensemble de Guild utilisé ici. */
export interface GuildLike {
  id: string;
  name: string;
  icon: string | null;
  ownerId: string;
  preferredLocale: string;
  members: { fetch(): Promise<Map<string, MemberLike> | { values(): IterableIterator<MemberLike> }> };
}

/** Sous-ensemble du client Discord nécessaire au chargement d'un serveur (facilite les tests). */
export interface GuildFetcher {
  guilds: { fetch(guildId: string): Promise<GuildLike> };
}

/** Rôles qui donnent accès au panel : rôle TO du serveur et rôles TO des tournois non archivés. */
export interface AdminRoles {
  toRoleId: string | null;
  tournamentRoles: TournamentToRole[];
}

/**
 * Motif d'annuaire d'un membre (DISC-08) : motif serveur d'abord (même règle que resolveMemberAccess),
 * sinon TOURNAMENT_TO_ROLE s'il porte le rôle TO d'un tournoi non archivé.
 */
export function memberDirectoryReason(guild: GuildLike, member: MemberLike, roles: AdminRoles): GuildDirectoryReason | null {
  const serverReason = resolveAdminReason({
    isOwner: guild.ownerId === member.id,
    hasAdministrator: member.permissions.has(PermissionFlagsBits.Administrator),
    hasManageGuild: member.permissions.has(PermissionFlagsBits.ManageGuild),
    hasToRole: !!roles.toRoleId && member.roles.cache.has(roles.toRoleId),
  });
  if (serverReason) return serverReason;
  return roles.tournamentRoles.some((role) => member.roles.cache.has(role.roleId)) ? "TOURNAMENT_TO_ROLE" : null;
}

export async function readToRoleId(guildId: string): Promise<{ ok: true; toRoleId: string | null } | { ok: false }> {
  const { data, error } = await supabase
    .from("organization_integrations")
    .select("config")
    .eq("provider", "DISCORD")
    .eq("external_id", guildId)
    .maybeSingle();
  if (error) {
    logger.error(`[GuildRegistry] Lecture du rôle TO impossible pour ${guildId}:`, error);
    return { ok: false };
  }
  const row = data as { config?: Record<string, unknown> | null } | null;
  const config = row?.config;
  const toRoleId =
    config && typeof config === "object" && typeof config.to_role_id === "string" ? config.to_role_id : null;
  return { ok: true, toRoleId };
}

export interface TournamentToRole {
  tournamentId: string;
  roleId: string;
}

/**
 * Rôles TO propres aux tournois de l'organisation (`tournaments.discord_config.to_role_id`), hors tournois archivés (SEC-23).
 * Un tournoi COMPLETED reste géré : son TO peut encore corriger les résultats.
 */
export async function readTournamentToRoles(guildIdOrOrg: string): Promise<{ ok: true; roles: TournamentToRole[] } | { ok: false }> {
  let org;
  try {
    org = await resolveOrganization(guildIdOrOrg);
  } catch (error) {
    logger.error(`[GuildRegistry] Résolution de l'organisation impossible pour ${guildIdOrOrg}:`, error);
    return { ok: false };
  }
  if (!org) return { ok: true, roles: [] };

  const { data, error } = await supabase
    .from("tournaments")
    .select("id, discord_config")
    .eq("organization_id", org.id)
    .neq("status", "ARCHIVED");
  if (error) {
    logger.error(`[GuildRegistry] Lecture des rôles TO de tournoi impossible pour ${guildIdOrOrg}:`, error);
    return { ok: false };
  }
  const rows = (data ?? []) as { id: string; discord_config?: unknown }[];
  return {
    ok: true,
    roles: rows.flatMap((row) => {
      const roleId = readTournamentDiscordConfig(row.discord_config).to_role_id;
      return roleId ? [{ tournamentId: row.id, roleId }] : [];
    }),
  };
}

/** Lecture groupée des rôles d'accès ; `ok: false` si l'une des lectures échoue (rien n'est alors purgé). */
export async function readAdminRoles(guildId: string): Promise<({ ok: true } & AdminRoles) | { ok: false }> {
  const [settings, tournaments] = await Promise.all([readToRoleId(guildId), readTournamentToRoles(guildId)]);
  if (!settings.ok || !tournaments.ok) return { ok: false };
  return { ok: true, toRoleId: settings.toRoleId, tournamentRoles: tournaments.roles };
}
