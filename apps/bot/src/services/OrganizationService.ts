import { createHash, randomBytes } from "node:crypto";
import type { Client } from "discord.js";
import type { z } from "zod";
import {
  canPerform,
  MAX_OWNED_ORGANIZATIONS,
  type AcceptInviteSchema,
  type CreateInviteSchema,
  type CreateOrganizationInput,
  type TransferOwnershipSchema,
  type UpdateOrganizationInput,
  type UpsertOrganizationMemberInput,
  type UpsertTournamentStaffInput,
} from "@hub/shared";
import { supabase } from "../lib/supabase";
import type { AdminCheck } from "../middleware/auth";
import { DomainError } from "../utils/serverError";
import { clearOrganizationCache, resolveOrganization, verifyTournamentOrganization, type ResolvedOrganization } from "../utils/tenant";
import { refreshGuildAccess, type GuildFetcher } from "./AccessRefreshService";
import { GuildRegistryService } from "./GuildRegistryService";
import { invalidateGuildAccess } from "./MemberAccessService";

// Gestion d'une organisation (profil, membres natifs, invitations, staff de tournoi).
// L'authentification et le contrôle `canPerform` restent dans `OrganizationRouter` ; les refus métier sont des `DomainError`.

export const UNIQUE_VIOLATION = "23505";
export const QUOTA_EXCEEDED = "HT001";
const LAST_OWNER = "HT002";
const INVALID_INVITE = "HT003";
const INVALID_TRANSFER = "HT004";

type AcceptInviteInput = z.infer<typeof AcceptInviteSchema>;
type CreateInviteInput = z.infer<typeof CreateInviteSchema>;
type TransferOwnershipInput = z.infer<typeof TransferOwnershipSchema>;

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

const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

/** Organisation 100 % Web et son propriétaire en une transaction, quota sérialisé par trigger (SEC-06 / SEC-27). */
export async function createOrganization(callerId: string, input: CreateOrganizationInput) {

  // SEC-06 : organisation et propriétaire dans une seule transaction, quota sérialisé par le trigger SQL.
  const { data, error } = await supabase.rpc("create_organization_with_owner", {
    p_slug: input.slug,
    p_name: input.name,
    p_language: input.language,
    p_logo_url: input.logo_url ?? null,
    p_invite_url: input.invite_url ?? null,
    p_owner_id: callerId,
  });

  if (error?.code === QUOTA_EXCEEDED) {
    throw new DomainError(403, `Quota atteint : vous ne pouvez posséder que ${MAX_OWNED_ORGANIZATIONS} organisations maximum.`, { code: "QUOTA_EXCEEDED" });
  }
  if (error?.code === UNIQUE_VIOLATION) {
    throw new DomainError(409, "Ce slug d'organisation est déjà utilisé.", { code: "SLUG_TAKEN" });
  }
  if (error) throw error;

  return data;
}

/** Invitation à usage unique (RFC Q2.4). */
export async function acceptInvite(callerId: string, input: AcceptInviteInput) {

  const { data, error } = await supabase.rpc("accept_organization_invite", {
    p_token_hash: hashToken(input.token),
    p_user_id: callerId,
  });
  if (error?.code === INVALID_INVITE) {
    throw new DomainError(410, "Invitation invalide, expirée ou déjà utilisée.", { code: "INVALID_INVITE" });
  }
  if (error) throw error;

  const accepted = (Array.isArray(data) ? data[0] : data) as { organization_id: string; slug: string } | undefined;
  if (!accepted) throw new Error("accept_organization_invite n'a renvoyé aucune organisation");
  const org = await resolveOrganization(accepted.organization_id);
  if (org) invalidateOrganizationCaches(org);
  return accepted;
}

/** Profil, membres et intégrations (avec `has_secret`, jamais le secret) (SEC-04, SEC-19). */
export async function getOrganizationDetails(auth: OrganizationCaller) {

  const [membersRes, integrationsRes] = await Promise.all([
    supabase.from("organization_members").select("*").eq("organization_id", auth.org.id),
    supabase.from("organization_integrations").select("*").eq("organization_id", auth.org.id),
  ]);
  if (membersRes.error) throw membersRes.error;
  if (integrationsRes.error) throw integrationsRes.error;

  const integrations = (integrationsRes.data ?? []) as { id: string }[];
  const { data: secrets, error: secretsError } = integrations.length
    ? await supabase
        .from("organization_integration_secrets")
        .select("integration_id")
        .in("integration_id", integrations.map((i) => i.id))
    : { data: [], error: null };
  if (secretsError) throw secretsError;
  const withSecret = new Set(((secrets ?? []) as { integration_id: string }[]).map((s) => s.integration_id));

  return {
    ...auth.org,
    organization: auth.org,
    members: membersRes.data ?? [],
    integrations: integrations.map((integration) => ({ ...integration, has_secret: withSecret.has(integration.id) })),
  };
}

export async function updateOrganization(auth: OrganizationCaller, input: UpdateOrganizationInput) {

  if (input.slug && input.slug !== auth.org.slug) {
    const { data: taken, error: takenError } = await supabase
      .from("organizations")
      .select("id")
      .eq("slug", input.slug)
      .maybeSingle();
    if (takenError) throw takenError;
    if (taken) throw new DomainError(409, "Ce slug d'organisation est déjà utilisé.", { code: "SLUG_TAKEN" });
  }

  const payload = Object.fromEntries(
    Object.entries({
      ...input,
      ...(input.logo_url !== undefined ? { icon_url: input.logo_url } : {}),
      updated_at: new Date().toISOString(),
    }).filter(([, v]) => v !== undefined),
  );

  const { data, error } = await supabase
    .from("organizations")
    .update(payload)
    .eq("id", auth.org.id)
    .select()
    .maybeSingle();

  if (error?.code === UNIQUE_VIOLATION) {
    throw new DomainError(409, "Ce slug d'organisation est déjà utilisé.", { code: "SLUG_TAKEN" });
  }
  if (error) throw error;
  invalidateOrganizationCaches(auth.org);
  return data ?? { ...auth.org, ...payload };
}

/** Suppression définitive ; le serveur Discord orphelin est réenregistré (DISC-16). */
export async function deleteOrganization(auth: OrganizationCaller, discordClient: Client | undefined) {

  const formerGuildId = auth.org.discordGuildId;
  const { error } = await supabase.from("organizations").delete().eq("id", auth.org.id);
  if (error) throw error;
  invalidateOrganizationCaches(auth.org);
  if (formerGuildId && discordClient) {
    await reRegisterOrphanedGuild(discordClient, formerGuildId);
  }
  return { success: true };
}

/** Transfert de propriété atomique (RFC Q2.4). */
export async function transferOwnership(auth: OrganizationCaller, input: TransferOwnershipInput) {

  const { error } = await supabase.rpc("transfer_organization_ownership", {
    p_organization_id: auth.org.id,
    p_from_user_id: auth.callerId,
    p_to_user_id: input.new_owner_id,
    p_demote_self: input.demote_self,
  });
  if (error?.code === INVALID_TRANSFER) {
    throw new DomainError(400, "Le nouveau propriétaire doit être un administrateur de l'organisation.", { code: "INVALID_TRANSFER" });
  }
  if (error?.code === QUOTA_EXCEEDED) {
    throw new DomainError(400, `Ce membre possède déjà ${MAX_OWNED_ORGANIZATIONS} organisations.`, { code: "QUOTA_EXCEEDED" });
  }
  if (error) throw error;

  invalidateOrganizationCaches(auth.org);
  return { success: true };
}

/** Ajout ou modification d'un membre natif ; le dernier ORG_OWNER est protégé (SEC-27). */
export async function upsertMember(auth: OrganizationCaller, input: UpsertOrganizationMemberInput) {

  const { user_id, role } = input;
  const { data: currentMembers, error: membersErr } = await supabase
    .from("organization_members")
    .select("*")
    .eq("organization_id", auth.org.id);
  if (membersErr) throw membersErr;

  const list = (currentMembers ?? []) as { organization_id: string; user_id: string; role: string }[];
  const targetCurrent = list.find((m) => m.user_id === user_id);
  const isTargetOwner = targetCurrent?.role === "ORG_OWNER";

  // Seul ORG_OWNER peut nommer ou modifier un ORG_OWNER
  if ((role === "ORG_OWNER" || isTargetOwner) && !canPerform(auth.access, "TRANSFER_OWNERSHIP")) {
    throw new DomainError(403, "Seul un propriétaire (ORG_OWNER) peut gérer le rôle ORG_OWNER.", { code: "NO_RIGHTS" });
  }

  // SEC-27 : interdiction de rétrograder le dernier ORG_OWNER
  if (isTargetOwner && role !== "ORG_OWNER") {
    const otherOwners = list.filter((m) => m.user_id !== user_id && m.role === "ORG_OWNER");
    if (otherOwners.length === 0) {
      throw new DomainError(400, "Impossible de rétrograder le dernier propriétaire (ORG_OWNER) de l'organisation.", { code: "LAST_OWNER" });
    }
  }

  const { error } = targetCurrent
    ? await supabase
        .from("organization_members")
        .update({ role })
        .eq("organization_id", auth.org.id)
        .eq("user_id", user_id)
    : await supabase.from("organization_members").insert({
        organization_id: auth.org.id,
        user_id,
        role,
        created_at: new Date().toISOString(),
      });
  if (error?.code === QUOTA_EXCEEDED) {
    throw new DomainError(400, `Ce membre possède déjà ${MAX_OWNED_ORGANIZATIONS} organisations.`, { code: "QUOTA_EXCEEDED" });
  }
  if (error?.code === LAST_OWNER) {
    throw new DomainError(400, "Impossible de rétrograder le dernier propriétaire (ORG_OWNER) de l'organisation.", { code: "LAST_OWNER" });
  }
  if (error) throw error;

  invalidateOrganizationCaches(auth.org);
  return { organization_id: auth.org.id, user_id, role };
}

/** Retrait d'un membre natif ; le dernier ORG_OWNER est protégé (SEC-27). */
export async function removeMember(auth: OrganizationCaller, targetUserId: string) {

  const { data: currentMembers, error: membersErr } = await supabase
    .from("organization_members")
    .select("*")
    .eq("organization_id", auth.org.id);
  if (membersErr) throw membersErr;

  const list = (currentMembers ?? []) as { user_id: string; role: string }[];
  const targetCurrent = list.find((m) => m.user_id === targetUserId);
  if (!targetCurrent) {
    throw new DomainError(404, "Member not found");
  }

  const isTargetOwner = targetCurrent.role === "ORG_OWNER";
  if (isTargetOwner && !canPerform(auth.access, "TRANSFER_OWNERSHIP")) {
    throw new DomainError(403, "Seul un propriétaire peut retirer un propriétaire.", { code: "NO_RIGHTS" });
  }

  if (isTargetOwner) {
    const otherOwners = list.filter((m) => m.user_id !== targetUserId && m.role === "ORG_OWNER");
    if (otherOwners.length === 0) {
      throw new DomainError(400, "Impossible de supprimer le dernier propriétaire (ORG_OWNER) de l'organisation.", { code: "LAST_OWNER" });
    }
  }

  const { error } = await supabase
    .from("organization_members")
    .delete()
    .eq("organization_id", auth.org.id)
    .eq("user_id", targetUserId);
  if (error) throw error;

  invalidateOrganizationCaches(auth.org);
  return { success: true };
}

/** Invitation : seul son hash est stocké, le jeton n'est renvoyé qu'ici (RFC 5.2). */
export async function createInvite(auth: OrganizationCaller, input: CreateInviteInput) {
  const { role, tournament_id, expires_in_hours } = input;
  if (tournament_id && !(await verifyTournamentOrganization(tournament_id, auth.org.id))) {
    throw new DomainError(403, "Ce tournoi n'appartient pas à cette organisation.");
  }

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + expires_in_hours * 3_600_000).toISOString();
  const { data, error } = await supabase
    .from("organization_invites")
    .insert({
      organization_id: auth.org.id,
      token_hash: hashToken(token),
      role,
      tournament_id: tournament_id ?? null,
      created_by: auth.callerId,
      expires_at: expiresAt,
    })
    .select("id, role, tournament_id, expires_at")
    .single();
  if (error) throw error;

  return { ...data, token };
}

export async function listInvites(auth: OrganizationCaller) {

  const { data, error } = await supabase
    .from("organization_invites")
    .select("id, role, tournament_id, created_by, expires_at, used_by, used_at, created_at")
    .eq("organization_id", auth.org.id);
  if (error) throw error;
  return data ?? [];
}

export async function revokeInvite(auth: OrganizationCaller, inviteId: string) {

  const { error } = await supabase
    .from("organization_invites")
    .delete()
    .eq("id", inviteId)
    .eq("organization_id", auth.org.id);
  if (error) throw error;
  return { success: true };
}

export async function listTournamentStaff(tournamentId: string) {
  const { data, error } = await supabase.from("tournament_staff").select("*").eq("tournament_id", tournamentId);
  if (error) throw error;
  return data ?? [];
}

export async function upsertTournamentStaff(auth: OrganizationCaller, tournamentId: string, input: UpsertTournamentStaffInput) {

  const { user_id, role } = input;
  const { data: existing, error: existingError } = await supabase
    .from("tournament_staff")
    .select("*")
    .eq("tournament_id", tournamentId)
    .eq("user_id", user_id)
    .maybeSingle();
  if (existingError) throw existingError;

  const { error } = existing
    ? await supabase
        .from("tournament_staff")
        .update({ role })
        .eq("tournament_id", tournamentId)
        .eq("user_id", user_id)
    : await supabase.from("tournament_staff").insert({
        tournament_id: tournamentId,
        user_id,
        role,
        created_at: new Date().toISOString(),
      });
  if (error) throw error;

  invalidateOrganizationCaches(auth.org);
  return { tournament_id: tournamentId, user_id, role };
}

export async function removeTournamentStaff(auth: OrganizationCaller, tournamentId: string, userId: string) {
  const { error } = await supabase
    .from("tournament_staff")
    .delete()
    .eq("tournament_id", tournamentId)
    .eq("user_id", userId);
  if (error) throw error;
  invalidateOrganizationCaches(auth.org);
  return { success: true };
}
