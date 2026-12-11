import type { Client } from "discord.js";
import {
  canPerform,
  DiscordModulesConfigSchema,
  isDiscordModalModeLocked,
  mergeTournamentAutomationSettings,
  mergeTournamentDiscordConfig,
  normalizeTournamentPlayerIdFields,
  readTournamentDiscordConfig,
  resolveEffectiveDiscordModalMode,
  resolveTournamentPlayerIdConfig,
  type CreateTournamentInput,
  type GuildAccess,
  type OrganizationAccess,
  type TournamentDiscordConfig,
  type UpdateTournamentSettingsInput,
} from "@hub/shared";
import { supabase } from "../lib/supabase";
import { logger } from "../utils/logger";
import { DomainError } from "../utils/serverError";
import { resolveOrganization } from "../utils/tenant";
import { refreshGuildAccess, type GuildFetcher } from "./AccessRefreshService";
import { ChannelAccessService } from "./ChannelAccessService";
import { SchedulerService } from "./SchedulerService";

// Création et réglages d'un tournoi (#182) : l'appelant (TournamentRouter) a déjà validé le corps (Zod),
// authentifié le membre et vérifié que le tournoi appartient à son organisation (SEC-21).

/** Membre à l'origine de la requête et client Discord du bot (absent si le bot n'est pas connecté). */
export interface TournamentActor {
  discordId: string | undefined;
  discordClient: Client | undefined;
}

export interface TournamentSettingsActor extends TournamentActor {
  access: GuildAccess | OrganizationAccess | undefined;
}

type TournamentRow = Record<string, unknown> & { discord_config?: unknown };

/** Un champ de rôle est modifié s'il est fourni et diffère de la valeur enregistrée (vide = aucun rôle). */
function roleChanged(requested: unknown, current: string | null): boolean {
  return requested !== undefined && (requested || null) !== current;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** SEC-21 (#88) : un salon spécifié ou modifié doit être accessible au membre demandeur et au bot. */
async function assertChannelsAccessible(
  channelIds: string[],
  discordGuildId: string | null,
  actor: TournamentActor,
): Promise<void> {
  if (channelIds.length === 0) return;
  if (!actor.discordId || !actor.discordClient || !discordGuildId) {
    throw new DomainError(403, "Access denied: missing Discord client or user", { code: "CHANNEL_NOT_ACCESSIBLE" });
  }
  const channelCheck = await ChannelAccessService.validateChannelAccess({
    client: actor.discordClient,
    guildId: discordGuildId,
    discordId: actor.discordId,
    channelIds,
  });
  if (!channelCheck.ok) {
    throw new DomainError(403, channelCheck.error, { code: channelCheck.code });
  }
}

/** Client de repli quand le bot n'est pas connecté : aucun serveur à charger (resynchronisation journalisée en échec). */
const NO_DISCORD_CLIENT: GuildFetcher = {
  guilds: { fetch: () => Promise.reject(new Error("Discord client unavailable")) },
};

/**
 * SEC-05 / DISC-08 : un rôle TO de tournoi ouvre l'accès au panel. Le cache d'accès est invalidé sous chaque
 * identifiant de l'organisation et l'annuaire resynchronisé, même sans client Discord (invalidation seule).
 */
function refreshPanelAccess(actor: TournamentActor, organizationId: string): void {
  refreshGuildAccess(actor.discordClient ?? NO_DISCORD_CLIENT, organizationId);
}

/** POST /api/tournaments : crée un tournoi en DRAFT dans l'organisation `tenantId`. */
export async function createTournament(
  tenantId: string,
  input: CreateTournamentInput,
  actor: TournamentActor,
): Promise<TournamentRow> {
  const {
    checkin_mode,
    discord_registration_channel_id,
    discord_announcement_channel_id,
    discord_checkin_channel_id,
    discord_captain_role_id,
    discord_to_role_id,
  } = input;

  const org = await resolveOrganization(tenantId);
  if (!org) throw new DomainError(404, "Organization not found");

  const requestedChannels: string[] = [];
  if (typeof discord_registration_channel_id === "string") requestedChannels.push(discord_registration_channel_id);
  if (typeof discord_announcement_channel_id === "string") requestedChannels.push(discord_announcement_channel_id);
  if (checkin_mode !== "DISABLED" && typeof discord_checkin_channel_id === "string") {
    requestedChannels.push(discord_checkin_channel_id);
  }
  await assertChannelsAccessible(requestedChannels, org.discordEnabled ? org.discordGuildId : null, actor);

  // AUD-DAT-03 : n'hériter des salons/rôles/modules Discord par défaut que si l'intégration DISCORD est active.
  const discordCfg = org.discordEnabled ? org.discordConfig : {};
  const inheritedModules = DiscordModulesConfigSchema.safeParse(discordCfg.modules);
  const initialDiscordConfig = mergeTournamentDiscordConfig(
    {},
    {
      registration_channel_id: discord_registration_channel_id || stringOrNull(discordCfg.registration_channel_id),
      announcement_channel_id: discord_announcement_channel_id || stringOrNull(discordCfg.announcement_channel_id),
      checkin_channel_id:
        checkin_mode === "DISABLED" ? null : discord_checkin_channel_id || stringOrNull(discordCfg.checkin_channel_id),
      captain_role_id: discord_captain_role_id || stringOrNull(discordCfg.captain_role_id),
      to_role_id: discord_to_role_id || stringOrNull(discordCfg.to_role_id),
      ...(inheritedModules.success && Object.keys(inheritedModules.data).length > 0
        ? { modules: inheritedModules.data }
        : {}),
    },
  );

  const insertPayload: Record<string, unknown> = {
    organization_id: org.id,
    name: input.name,
    description: input.description || null,
    game_type: input.game_type,
    participation_mode: input.participation_mode,
    team_size: input.team_size,
    platform: input.platform,
    match_format_summary: input.match_format_summary,
    player_id_type: input.player_id_type,
    player_id_label: input.player_id_label,
    player_id_required: input.player_id_required,
    status: "DRAFT",
    checkin_mode,
    automation_settings: input.automation_settings,
    start_at: input.start_at || null,
    checkin_start_at: input.checkin_start_at || null,
    checkin_end_at: input.checkin_end_at || null,
    discord_config: initialDiscordConfig,
    language: input.language ?? org.language ?? "fr",
  };

  const { data: created, error } = await supabase.from("tournaments").insert(insertPayload).select().single();
  if (error) throw error;

  if (readTournamentDiscordConfig(created?.discord_config).to_role_id) {
    refreshPanelAccess(actor, org.id);
  }
  return created;
}

/** AUD-DAT-01 : seuls les champs explicitement fournis modifient `discord_config` (un PUT partiel préserve les autres clés). */
function buildDiscordPatch(
  input: UpdateTournamentSettingsInput,
  current: TournamentDiscordConfig,
  context: { checkinMode: string; canManageRoles: boolean; participation_mode: "TEAM" | "FFA"; team_size: number | null },
): Partial<TournamentDiscordConfig> {
  const patch: Partial<TournamentDiscordConfig> = {};
  if (input.discord_registration_channel_id !== undefined) {
    patch.registration_channel_id = input.discord_registration_channel_id;
  }
  if (input.discord_announcement_channel_id !== undefined) {
    patch.announcement_channel_id = input.discord_announcement_channel_id;
  }
  if (context.checkinMode === "DISABLED") {
    patch.checkin_channel_id = null;
  } else if (input.discord_checkin_channel_id !== undefined) {
    patch.checkin_channel_id = input.discord_checkin_channel_id;
  }
  if (context.canManageRoles) {
    if (input.discord_captain_role_id !== undefined) patch.captain_role_id = input.discord_captain_role_id;
    if (input.discord_to_role_id !== undefined) patch.to_role_id = input.discord_to_role_id;
  }
  if (input.discord_modules !== undefined) patch.modules = input.discord_modules;
  if (input.discord_templates !== undefined) patch.templates = input.discord_templates;

  const format = { participation_mode: context.participation_mode, team_size: context.team_size };
  if (input.discord_registration_modal_mode !== undefined) {
    patch.registration_modal_mode = resolveEffectiveDiscordModalMode(input.discord_registration_modal_mode, format);
  } else if (isDiscordModalModeLocked(format) && current.registration_modal_mode !== "MULTILINE_ROSTER") {
    patch.registration_modal_mode = "MULTILINE_ROSTER";
  }
  return patch;
}

/** Salons Discord dont la valeur change (seuls ceux-là sont revalidés, SEC-21). */
function modifiedChannels(input: UpdateTournamentSettingsInput, current: TournamentDiscordConfig, checkinMode: string): string[] {
  const channels: string[] = [];
  const { discord_registration_channel_id: registration, discord_announcement_channel_id: announcement } = input;
  if (typeof registration === "string" && registration !== current.registration_channel_id) channels.push(registration);
  if (typeof announcement === "string" && announcement !== current.announcement_channel_id) channels.push(announcement);
  const checkin = input.discord_checkin_channel_id;
  if (checkinMode !== "DISABLED" && typeof checkin === "string" && checkin !== current.checkin_channel_id) {
    channels.push(checkin);
  }
  return channels;
}

/** PUT /api/tournaments/:id/settings : fusionne les réglages, gère DRAFT ➜ REGISTRATION (LIFE-01) et la replanification. */
export async function updateTournamentSettings(
  tournamentId: string,
  tenantId: string,
  input: UpdateTournamentSettingsInput,
  actor: TournamentSettingsActor,
): Promise<TournamentRow> {
  const { data: current, error: fetchErr } = await supabase
    .from("tournaments")
    .select("*")
    .eq("id", tournamentId)
    .single();
  if (fetchErr || !current) throw new DomainError(404, "Tournament not found");

  const currentDiscordCfg = readTournamentDiscordConfig(current.discord_config);
  const mergedAutomation = mergeTournamentAutomationSettings(current, input.automation_settings, input.checkin_mode);
  const resolvedAutomation = mergedAutomation.automation_settings;
  const resolvedCheckinMode = mergedAutomation.checkin_mode;

  // SEC-22 : les rôles du tournoi décident qui le gère ; un TO de tournoi ne peut pas les changer.
  const canManageRoles = !!actor.access && canPerform(actor.access, "MANAGE_TOURNAMENT_ROLES", tournamentId);
  if (
    !canManageRoles &&
    (roleChanged(input.discord_to_role_id, currentDiscordCfg.to_role_id) ||
      roleChanged(input.discord_captain_role_id, currentDiscordCfg.captain_role_id))
  ) {
    throw new DomainError(403, "Tournament roles are reserved to server managers", { code: "TOURNAMENT_ROLES_RESERVED" });
  }

  const channels = modifiedChannels(input, currentDiscordCfg, resolvedCheckinMode);
  if (channels.length > 0) {
    const org = await resolveOrganization(current.organization_id ?? tenantId);
    await assertChannelsAccessible(channels, org?.discordEnabled ? org.discordGuildId : null, actor);
  }

  const nextStartAt = input.start_at !== undefined ? input.start_at : (current.start_at ?? null);
  const clearCheckinDates = resolvedAutomation.checkin_mode !== "REQUIRED_AUTO";
  const nextCheckinStartAt = clearCheckinDates
    ? null
    : (input.checkin_start_at !== undefined ? input.checkin_start_at : (current.checkin_start_at ?? null));
  const nextCheckinEndAt = clearCheckinDates
    ? null
    : (input.checkin_end_at !== undefined ? input.checkin_end_at : (current.checkin_end_at ?? null));

  // LIFE-01 (#15 / #21 / #87) : DRAFT ➜ REGISTRATION dès que le check-in ne dépend plus de dates manquantes.
  let newStatus = current.status;
  if (
    current.status === "DRAFT" &&
    (resolvedAutomation.checkin_mode === "DISABLED" ||
      resolvedAutomation.checkin_mode === "REQUIRED_MANUAL" ||
      (nextCheckinStartAt && nextCheckinEndAt))
  ) {
    newStatus = "REGISTRATION";
  }

  const nextParticipationMode = input.participation_mode ?? (current.participation_mode === "FFA" ? "FFA" : "TEAM");
  const nextTeamSize =
    nextParticipationMode === "FFA"
      ? null
      : input.team_size !== undefined
        ? input.team_size
        : (current.team_size ?? null);

  const discordPatch = buildDiscordPatch(input, currentDiscordCfg, {
    checkinMode: resolvedCheckinMode,
    canManageRoles,
    participation_mode: nextParticipationMode,
    team_size: nextTeamSize,
  });

  const currentPlayerIdCfg = resolveTournamentPlayerIdConfig(current);
  const normalizedPlayerId = normalizeTournamentPlayerIdFields({
    player_id_type: input.player_id_type ?? currentPlayerIdCfg.type,
    player_id_label: input.player_id_label !== undefined ? input.player_id_label : currentPlayerIdCfg.label,
    player_id_required: input.player_id_required !== undefined ? input.player_id_required : currentPlayerIdCfg.required,
  });
  if (normalizedPlayerId.player_id_type === "CUSTOM" && !normalizedPlayerId.player_id_label) {
    throw new DomainError(400, "player_id_label: Le libellé de l'identifiant personnalisé est obligatoire");
  }

  const payload: Record<string, unknown> = {
    status: newStatus,
    game_type: input.game_type !== undefined ? input.game_type : (current.game_type ?? "GENERIC"),
    participation_mode: nextParticipationMode,
    team_size: nextTeamSize,
    platform: input.platform !== undefined ? input.platform : (current.platform ?? "CROSSPLAY"),
    match_format_summary:
      input.match_format_summary !== undefined ? input.match_format_summary : (current.match_format_summary ?? null),
    ...normalizedPlayerId,
    checkin_mode: resolvedCheckinMode,
    automation_settings: resolvedAutomation,
    start_at: nextStartAt,
    checkin_start_at: nextCheckinStartAt,
    checkin_end_at: nextCheckinEndAt,
    discord_config: mergeTournamentDiscordConfig(current.discord_config, discordPatch),
    language: input.language ?? current.language,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase.from("tournaments").update(payload).eq("id", tournamentId).select().single();
  if (error) throw error;
  if (!data) throw new DomainError(404, "Tournament not found");

  // Planifie / replanifie les tâches de check-in ; une panne du scheduler n'annule pas les réglages enregistrés.
  if (newStatus === "REGISTRATION") {
    try {
      await SchedulerService.scheduleTournament(data);
    } catch (schedErr: unknown) {
      logger.error("[TournamentSettings] Scheduling failed:", schedErr);
    }
  }

  // SEC-05 / DISC-08 : nouveau rôle TO de tournoi ➜ cache invalidé tout de suite, annuaire resynchronisé en arrière-plan.
  if (readTournamentDiscordConfig(data.discord_config).to_role_id !== currentDiscordCfg.to_role_id) {
    refreshPanelAccess(actor, current.organization_id);
  }
  return data;
}
