import type { AdminCheck } from "../middleware/auth";
import { clearOrganizationCache, type ResolvedOrganization } from "../utils/tenant";
import { refreshGuildAccess, type GuildFetcher } from "./AccessRefreshService";
import { GuildRegistryService } from "./GuildRegistryService";
import { invalidateGuildAccess } from "./MemberAccessService";

// Contexte d'appel et effets de bord partagés par OrganizationService et OrganizationIntegrationService.

/** Appelant authentifié et autorisé sur l'organisation (résultat de `authorize` dans le routeur). */
export interface OrganizationCaller {
  callerId: string;
  org: ResolvedOrganization;
  access: AdminCheck["access"];
}

/** Une même décision d'accès est mise en cache sous chaque identifiant de l'organisation (UUID, slug, serveur). */
export function invalidateOrganizationCaches(org: ResolvedOrganization, extraGuildId?: string | null): void {
  invalidateGuildAccess(org.id);
  invalidateGuildAccess(org.slug);
  if (org.discordGuildId) invalidateGuildAccess(org.discordGuildId);
  if (extraGuildId) invalidateGuildAccess(extraGuildId);
  clearOrganizationCache();
}

/**
 * DISC-16 (#105) : quand un serveur Discord perd son intégration (suppression d'organisation, changement ou
 * retrait du serveur lié) alors que le bot y est toujours présent, le réenregistrer immédiatement pour éviter
 * qu'il n'apparaisse « Bot non installé » sur `/admin`, puis resynchroniser son annuaire en arrière-plan.
 */
export async function reRegisterOrphanedGuild(client: GuildFetcher, guildId: string): Promise<void> {
  const registered = await GuildRegistryService.reRegisterGuildById(client, guildId);
  if (registered) {
    clearOrganizationCache();
    refreshGuildAccess(client, guildId);
  }
}
