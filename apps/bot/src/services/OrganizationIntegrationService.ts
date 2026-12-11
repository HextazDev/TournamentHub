import { randomUUID } from "node:crypto";
import type { Client } from "discord.js";
import type { IntegrationProvider, UpdateIntegrationInput } from "@hub/shared";
import { supabase } from "../lib/supabase";
import { encryptSecretPayload, getActiveEncryptionKeyVersion } from "../utils/crypto";
import { logger } from "../utils/logger";
import { DomainError } from "../utils/serverError";
import type { ResolvedOrganization } from "../utils/tenant";
import { cancelGuildAccessRefresh, refreshGuildAccess } from "./AccessRefreshService";
import { ChannelAccessService } from "./ChannelAccessService";
import { discordIntegrationPlugin } from "./integrations/DiscordIntegrationPlugin";
import { checkGuildManageRights } from "./MemberAccessService";
import { UNAVAILABLE_DISCORD_CLIENT } from "../utils/unavailableDiscordClient";
import { UNIQUE_VIOLATION } from "../utils/postgresErrors";
import { invalidateOrganizationCaches, reRegisterOrphanedGuild, type OrganizationCaller } from "./OrganizationSupport";

// Intégrations d'une organisation (Discord, Twitch…) : rattachement de serveur, reprise d'une org shell,
// validation des salons, secrets chiffrés et révocation des accès à la désactivation.

const NATIVE_MANAGER_ROLES: ReadonlySet<string> = new Set(["ORG_OWNER", "ORG_ADMIN"]);

const CUSTOM_DISCORD_CONFIG_KEYS = [
  "to_role_id",
  "captain_role_id",
  "registration_channel_id",
  "announcement_channel_id",
  "checkin_channel_id",
] as const;

function hasCustomDiscordConfig(config: Record<string, unknown> | null | undefined): boolean {
  if (!config || typeof config !== "object") return false;
  return CUSTOM_DISCORD_CONFIG_KEYS.some((key) => typeof config[key] === "string" && config[key].length > 0);
}

/**
 * SEC-18 / SEC-42 : vérifie en lecture seule qu'un serveur Discord est rattachable.
 * Renvoie l'identifiant d'une organisation shell `discord-<guildId>` vierge à reprendre (sans encore la supprimer),
 * ou `null` si aucun conflit n'existe. Refuse toute reprise si la shell a des tournois, une configuration Discord
 * personnalisée, des invitations, ou un propriétaire natif différent de l'appelant.
 */
async function resolveLinkableDiscordGuild(
  discordClient: Client | undefined,
  org: ResolvedOrganization,
  guildId: string,
  callerId: string,
): Promise<string | null> {
  const rights = await checkGuildManageRights(discordClient ?? UNAVAILABLE_DISCORD_CLIENT, guildId, callerId);
  if (rights === "BOT_NOT_IN_GUILD") {
    throw new DomainError(409, "Installez d'abord le bot sur ce serveur Discord.", { code: "BOT_NOT_IN_GUILD" });
  }
  if (rights === "NO_RIGHTS") {
    throw new DomainError(403, "Vous devez pouvoir gérer ce serveur Discord pour le rattacher.", { code: "GUILD_RIGHTS_REQUIRED" });
  }

  const { data: conflict, error } = await supabase
    .from("organization_integrations")
    .select("organization_id, config")
    .eq("provider", "DISCORD")
    .eq("external_id", guildId)
    .neq("organization_id", org.id)
    .maybeSingle();
  if (error) throw error;
  if (!conflict) return null;

  const conflictRow = conflict as { organization_id: string; config?: Record<string, unknown> | null };
  const conflictingId = conflictRow.organization_id;
  const alreadyLinked = new DomainError(409, "Cet identifiant externe est déjà rattaché à une autre organisation.", {
    code: "EXTERNAL_ID_ALREADY_LINKED",
  });
  if (hasCustomDiscordConfig(conflictRow.config)) throw alreadyLinked;

  const { data: shell, error: shellError } = await supabase
    .from("organizations")
    .select("id")
    .eq("id", conflictingId)
    .eq("slug", `discord-${guildId}`)
    .maybeSingle();
  if (shellError) throw shellError;
  if (!shell) throw alreadyLinked;

  const [tournamentsRes, membersRes, invitesRes] = await Promise.all([
    supabase.from("tournaments").select("id").eq("organization_id", conflictingId).limit(1),
    supabase.from("organization_members").select("user_id").eq("organization_id", conflictingId),
    supabase.from("organization_invites").select("id").eq("organization_id", conflictingId).limit(1),
  ]);
  if (tournamentsRes.error) throw tournamentsRes.error;
  if (membersRes.error) throw membersRes.error;
  if (invitesRes.error) throw invitesRes.error;

  if ((tournamentsRes.data ?? []).length > 0) throw alreadyLinked;
  if ((invitesRes.data ?? []).length > 0) throw alreadyLinked;

  const shellMembers = (membersRes.data ?? []) as { user_id: string }[];
  const onlyEmptyOrCaller = shellMembers.length === 0 || (shellMembers.length === 1 && shellMembers[0]?.user_id === callerId);
  if (!onlyEmptyOrCaller) throw alreadyLinked;

  return conflictingId;
}

/** ACC-01 : couper Discord ne doit jamais laisser l'organisation sans personne pour l'administrer. */
async function assertHasNativeManager(orgId: string): Promise<void> {
  const { data, error } = await supabase.from("organization_members").select("role").eq("organization_id", orgId);
  if (error) throw error;
  if (!((data ?? []) as { role: string }[]).some((member) => NATIVE_MANAGER_ROLES.has(member.role))) {
    throw new DomainError(409, "Nommez d'abord un propriétaire ou un administrateur natif de l'organisation.", {
      code: "NO_NATIVE_MANAGER",
    });
  }
}

/** Activer / configurer / désactiver une intégration (SEC-18/21/26/28/29/42/45, ACC-01, DISC-16). */
export async function updateIntegration(auth: OrganizationCaller, provider: IntegrationProvider, input: UpdateIntegrationInput, discordClient: Client | undefined) {

  const { data: existing, error: existingError } = await supabase
    .from("organization_integrations")
    .select("*")
    .eq("organization_id", auth.org.id)
    .eq("provider", provider)
    .maybeSingle();
  if (existingError) throw existingError;

  const existingRow = existing as {
    id: string;
    enabled: boolean;
    external_id: string | null;
    config: Record<string, unknown> | null;
  } | null;
  const now = new Date().toISOString();
  const previousExternalId = existingRow?.external_id ?? null;
  const externalId = input.external_id !== undefined ? input.external_id : previousExternalId;
  // Sans serveur, une intégration Discord ne peut pas rester active : délier revient à la couper.
  const enabled = input.enabled ?? (input.external_id === null ? false : (existingRow?.enabled ?? true));
  const wasActive = Boolean(existingRow?.enabled);
  const serverChanged = provider === "DISCORD" && previousExternalId !== null && externalId !== previousExternalId;

  let shellOrgIdToReclaim: string | null = null;
  if (provider === "DISCORD") {
    if (enabled && !externalId) {
      throw new DomainError(400, "Choisissez un serveur Discord à rattacher.", { code: "GUILD_REQUIRED" });
    }
    if (wasActive && !enabled) await assertHasNativeManager(auth.org.id);
    if (enabled && externalId && (!wasActive || externalId !== previousExternalId)) {
      shellOrgIdToReclaim = await resolveLinkableDiscordGuild(discordClient, auth.org, externalId, auth.callerId);
    }

    // SEC-21 (#88) : tout salon configuré/modifié (ou porté sur un nouveau serveur) doit être accessible au TO et au bot.
    if (input.provider === "DISCORD" && input.config) {
      const currentCfg = serverChanged ? {} : (existingRow?.config ?? {});
      const channelKeys = ["registration_channel_id", "announcement_channel_id", "checkin_channel_id"] as const;
      const modifiedChannels: string[] = [];
      for (const key of channelKeys) {
        const requested = input.config[key];
        const current = typeof currentCfg[key] === "string" ? currentCfg[key] : null;
        if (typeof requested === "string" && requested !== current) {
          modifiedChannels.push(requested);
        }
      }

      if (modifiedChannels.length > 0) {
        if (!externalId || !discordClient) {
          throw new DomainError(403, "Access denied: missing Discord client or guild", { code: "CHANNEL_NOT_ACCESSIBLE" });
        }
        const channelCheck = await ChannelAccessService.validateChannelAccess({
          client: discordClient,
          guildId: externalId,
          discordId: auth.callerId,
          channelIds: modifiedChannels,
        });
        if (!channelCheck.ok) {
          throw new DomainError(403, channelCheck.error, { code: channelCheck.code });
        }
      }
    }
  } else if (externalId && externalId !== previousExternalId) {
    const { data: conflict, error: conflictError } = await supabase
      .from("organization_integrations")
      .select("organization_id")
      .eq("provider", provider)
      .eq("external_id", externalId)
      .neq("organization_id", auth.org.id)
      .maybeSingle();
    if (conflictError) throw conflictError;
    if (conflict) {
      throw new DomainError(409, "Cet identifiant externe est déjà rattaché à une autre organisation.", { code: "EXTERNAL_ID_ALREADY_LINKED" });
    }
  }

  // SEC-07 / CLN-08 : chiffrer AVANT toute mutation (y compris la suppression de l'org shell) avec la version active.
  const activeKeyVersion = input.secret_payload ? getActiveEncryptionKeyVersion() : 1;
  const encryptedPayload = input.secret_payload
    ? encryptSecretPayload({ secret: input.secret_payload }, undefined, activeKeyVersion)
    : null;

  // SEC-42 : l'org shell n'est supprimée qu'après toutes les validations et le chiffrement réussis.
  if (shellOrgIdToReclaim) {
    const { error: deleteError } = await supabase.from("organizations").delete().eq("id", shellOrgIdToReclaim);
    if (deleteError) throw deleteError;
  }

  // SEC-45 / DAT-04 : en cas de changement ou déliaison de serveur Discord, purger les rôles/salons de l'ancien serveur.
  const DISCORD_GUILD_CONFIG_KEYS = new Set([
    "to_role_id",
    "captain_role_id",
    "registration_channel_id",
    "announcement_channel_id",
    "checkin_channel_id",
    "guild_name",
    "guild_icon",
    "bot_present",
  ]);
  const baseConfig = serverChanged
    ? Object.fromEntries(Object.entries(existingRow?.config ?? {}).filter(([key]) => !DISCORD_GUILD_CONFIG_KEYS.has(key)))
    : (existingRow?.config ?? {});
  const config = { ...baseConfig, ...(input.config ?? {}) };
  const integrationId = existingRow?.id ?? randomUUID();
  const status = enabled ? "CONNECTED" : "DISCONNECTED";

  const { error: writeError } = existingRow
    ? await supabase
        .from("organization_integrations")
        .update({ external_id: externalId, enabled, config, status, last_error: null, updated_at: now })
        .eq("id", integrationId)
    : await supabase.from("organization_integrations").insert({
        id: integrationId,
        organization_id: auth.org.id,
        provider,
        type: provider,
        external_id: externalId,
        enabled,
        config,
        status,
        created_at: now,
        updated_at: now,
      });
  if (writeError?.code === UNIQUE_VIOLATION) {
    throw new DomainError(409, "Cet identifiant externe est déjà rattaché à une autre organisation.", { code: "EXTERNAL_ID_ALREADY_LINKED" });
  }
  if (writeError) throw writeError;

  // SEC-45 : en cas de changement ou déliaison d'un serveur déjà lié, purger les identifiants Discord des tournois.
  // Une simple désactivation (même external_id) préserve `discord_config` pour retrouver salons et rôles à la réactivation (#101).
  if (serverChanged) {
    const { error: tournamentsError } = await supabase
      .from("tournaments")
      .update({ discord_config: {} })
      .eq("organization_id", auth.org.id);
    if (tournamentsError) throw tournamentsError;
  }

  // SEC-28 / CLN-08 / ARC-04 : stockage chiffré versionné et calcul exact de has_secret.
  let hasSecret = encryptedPayload !== null;
  if (encryptedPayload) {
    const { data: existingSecret, error: secretReadError } = await supabase
      .from("organization_integration_secrets")
      .select("integration_id")
      .eq("integration_id", integrationId)
      .maybeSingle();
    if (secretReadError) throw secretReadError;

    const { error: secretError } = existingSecret
      ? await supabase
          .from("organization_integration_secrets")
          .update({ encrypted_payload: encryptedPayload, key_version: activeKeyVersion, updated_at: now })
          .eq("integration_id", integrationId)
      : await supabase.from("organization_integration_secrets").insert({
          integration_id: integrationId,
          encrypted_payload: encryptedPayload,
          key_version: activeKeyVersion,
          updated_at: now,
        });
    if (secretError) throw secretError;
  } else if (existingRow) {
    const { data: existingSecret, error: secretReadError } = await supabase
      .from("organization_integration_secrets")
      .select("integration_id")
      .eq("integration_id", integrationId)
      .maybeSingle();
    if (secretReadError) throw secretReadError;
    hasSecret = Boolean(existingSecret);
  }

  // SEC-26 : révocation immédiate des accès issus de l'intégration et invalidation du cache
  if (!enabled) {
    const { error: grantsError } = await supabase
      .from("integration_access_grants")
      .delete()
      .eq("organization_id", auth.org.id)
      .eq("provider", provider);
    if (grantsError) throw grantsError;

    if (input.cleanupExternalResources && provider === "DISCORD" && previousExternalId) {
      discordIntegrationPlugin
        .cleanupExternalResources?.({
          organizationId: auth.org.id,
          guildId: previousExternalId,
          ...(discordClient ? { discordClient } : {}),
          integration: {
            id: integrationId,
            organization_id: auth.org.id,
            provider,
            external_id: previousExternalId,
            enabled,
            config,
            status,
            created_at: now,
            updated_at: now,
          },
        })
        .catch((err: unknown) => logger.error("[OrganizationRouter] Nettoyage Discord échoué:", err));
    }
  }

  invalidateOrganizationCaches(auth.org, externalId);
  if (provider === "DISCORD") {
    if (!enabled) {
      if (previousExternalId) cancelGuildAccessRefresh(previousExternalId);
      if (externalId && externalId !== previousExternalId) cancelGuildAccessRefresh(externalId);
    }
    if (discordClient) {
      if (enabled) {
        refreshGuildAccess(discordClient, auth.org.id);
      }
      const isSelfShell = previousExternalId !== null && auth.org.slug === `discord-${previousExternalId}`;
      if (serverChanged && previousExternalId && !isSelfShell) {
        await reRegisterOrphanedGuild(discordClient, previousExternalId);
      }
    }
  }

  return {
    id: integrationId,
    organization_id: auth.org.id,
    provider,
    external_id: externalId,
    enabled,
    config,
    status,
    has_secret: hasSecret,
    updated_at: now,
  };
}
