import { createHash, randomBytes } from "node:crypto";
import { Router, type Request } from "express";
import { supabase } from "../lib/supabase";
import { LifecycleService } from "../services/LifecycleService";
import { SchedulerService } from "../services/SchedulerService";
import { getAuthenticatedGuildId, resolveOrganization, verifyTournamentOrganization } from "../utils/tenant";
import {
  canPerform,
  CreateTournamentSchema,
  DiscordModulesConfigSchema,
  isDiscordModalModeLocked,
  isTournamentRegistrationOpen,
  LaunchTournamentSchema,
  mergeTournamentAutomationSettings,
  mergeTournamentDiscordConfig,
  normalizeTournamentPlayerIdFields,
  readTournamentAutomationSettings,
  readTournamentDiscordConfig,
  resolveEffectiveDiscordModalMode,
  resolveTournamentPlayerIdConfig,
  TournamentRegistrationActionSchema,
  UpdateTournamentSettingsSchema,
  type IntegrationWarning,
  type TournamentDiscordConfig,
} from "@hub/shared";
import { sendServerError } from "../utils/serverError";
import { requireServerLevel, requireTournamentScope, tournamentFrom } from "../middleware/auth";
import { refreshGuildAccess } from "../services/AccessRefreshService";
import { ChannelAccessService } from "../services/ChannelAccessService";
import { IntegrationBus, type IntegrationEventName } from "../services/IntegrationBus";
import { logger } from "../utils/logger";

/** Notifie les intégrations de l'organisation authentifiée, une fois la mutation métier enregistrée. */
async function emitForTenant(
  event: IntegrationEventName,
  tenantId: string,
  tournamentId: string,
  req: Request,
): Promise<IntegrationWarning[]> {
  const org = await resolveOrganization(tenantId);
  if (!org) return [];
  return IntegrationBus.emit(event, { organizationId: org.id, tournamentId, discordClient: req.app.locals.discordClient });
}

export const tournamentRouter = Router();

// SEC-21 : chaque route déclare sa garde (montage ouvert aux TO de tournoi) ; la création reste au niveau SERVER.
const tournamentScope = requireTournamentScope(tournamentFrom.param("id"));

/** Un champ de rôle est modifié s'il est fourni et diffère de la valeur enregistrée (vide = aucun rôle). */
function roleChanged(requested: unknown, current: string | null): boolean {
  return requested !== undefined && (requested || null) !== current;
}

// POST /api/tournaments — Create a new tournament (defaults to DRAFT)
tournamentRouter.post("/", requireServerLevel, async (req, res) => {
  try {
    const rawBody = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const effectiveTenantId =
      (typeof rawBody.organization_id === "string" && rawBody.organization_id) ||
      (typeof rawBody.organizationId === "string" && rawBody.organizationId) ||
      (typeof rawBody.guild_id === "string" && rawBody.guild_id) ||
      (typeof rawBody.guildId === "string" && rawBody.guildId) ||
      undefined;
    const authTenantId = getAuthenticatedGuildId(req);

    if (!authTenantId || (effectiveTenantId && effectiveTenantId !== authTenantId)) {
      return res.status(403).json({ error: "Accès refusé : vous ne pouvez créer un tournoi que sur votre propre organisation." });
    }

    const targetTenantId = effectiveTenantId || authTenantId;
    if (!targetTenantId) {
      return res.status(400).json({ error: "organization_id and name are required" });
    }

    const parsed = CreateTournamentSchema.safeParse(rawBody);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue?.path.join(".");
      const message = issue?.message ?? "Invalid tournament payload";
      return res.status(400).json({ error: field ? `${field}: ${message}` : message });
    }

    const {
      name,
      description,
      game_type,
      participation_mode,
      team_size,
      platform,
      match_format_summary,
      player_id_type,
      player_id_label,
      player_id_required,
      language,
      checkin_mode,
      automation_settings,
      start_at,
      checkin_start_at,
      checkin_end_at,
      discord_registration_channel_id,
      discord_announcement_channel_id,
      discord_checkin_channel_id,
      discord_captain_role_id,
      discord_to_role_id,
    } = parsed.data;

    const org = await resolveOrganization(targetTenantId);
    if (!org) {
      return res.status(404).json({ error: "Organization not found" });
    }
    const requestedChannels: string[] = [];
    if (typeof discord_registration_channel_id === "string") {
      requestedChannels.push(discord_registration_channel_id);
    }
    if (typeof discord_announcement_channel_id === "string") {
      requestedChannels.push(discord_announcement_channel_id);
    }
    if (checkin_mode !== "DISABLED" && typeof discord_checkin_channel_id === "string") {
      requestedChannels.push(discord_checkin_channel_id);
    }
    if (requestedChannels.length > 0) {
      const discordId = req.adminCheck?.discordId ?? (req.headers["x-discord-user-id"] as string | undefined);
      const targetDiscordGuildId = org.discordEnabled ? org.discordGuildId : null;
      if (!discordId || !req.app.locals.discordClient || !targetDiscordGuildId) {
        return res.status(403).json({ error: "Access denied: missing Discord client or user", code: "CHANNEL_NOT_ACCESSIBLE" });
      }
      const channelCheck = await ChannelAccessService.validateChannelAccess({
        client: req.app.locals.discordClient,
        guildId: targetDiscordGuildId,
        discordId,
        channelIds: requestedChannels,
      });
      if (!channelCheck.ok) {
        return res.status(403).json({ error: channelCheck.error, code: channelCheck.code ?? "CHANNEL_NOT_ACCESSIBLE" });
      }
    }

    // AUD-DAT-03 : n'hériter des salons/rôles/modules Discord par défaut que si l'intégration DISCORD est active.
    const discordCfg = org.discordEnabled ? org.discordConfig : {};
    const inheritedModules = DiscordModulesConfigSchema.safeParse(discordCfg.modules);
    const initialDiscordConfig = mergeTournamentDiscordConfig(
      {},
      {
        registration_channel_id:
          discord_registration_channel_id ||
          (typeof discordCfg.registration_channel_id === "string" ? discordCfg.registration_channel_id : null),
        announcement_channel_id:
          discord_announcement_channel_id ||
          (typeof discordCfg.announcement_channel_id === "string" ? discordCfg.announcement_channel_id : null),
        checkin_channel_id:
          checkin_mode === "DISABLED"
            ? null
            : discord_checkin_channel_id ||
              (typeof discordCfg.checkin_channel_id === "string" ? discordCfg.checkin_channel_id : null),
        captain_role_id:
          discord_captain_role_id ||
          (typeof discordCfg.captain_role_id === "string" ? discordCfg.captain_role_id : null),
        to_role_id:
          discord_to_role_id ||
          (typeof discordCfg.to_role_id === "string" ? discordCfg.to_role_id : null),
        ...(inheritedModules.success && Object.keys(inheritedModules.data).length > 0
          ? { modules: inheritedModules.data }
          : {}),
      },
    );

    const insertPayload: Record<string, unknown> = {
      organization_id: org.id,
      name,
      description: description || null,
      game_type,
      participation_mode,
      team_size,
      platform,
      match_format_summary,
      player_id_type,
      player_id_label,
      player_id_required,
      status: "DRAFT",
      checkin_mode,
      automation_settings,
      start_at: start_at || null,
      checkin_start_at: checkin_start_at || null,
      checkin_end_at: checkin_end_at || null,
      discord_config: initialDiscordConfig,
      language: language ?? org.language ?? "fr",
    };

    const { data: created, error } = await supabase
      .from("tournaments")
      .insert(insertPayload)
      .select()
      .single();

    if (error) throw error;

    // SEC-05 / DISC-08 : un rôle TO de tournoi ouvre l'accès au panel ; cache invalidé, annuaire resynchronisé.
    if (readTournamentDiscordConfig(created?.discord_config).to_role_id) {
      refreshGuildAccess(req.app.locals.discordClient, org.id);
    }
    res.status(201).json(created);
  } catch (error: unknown) {
    sendServerError(res, error, "TournamentRouter.create");
  }
});

// PUT /api/tournaments/:id/settings — Update tournament settings
tournamentRouter.put("/:id/settings", tournamentScope, async (req, res) => {
  try {
    const tournamentId = req.params.id;
    const authTenantId = getAuthenticatedGuildId(req);
    if (!authTenantId || !(await verifyTournamentOrganization(tournamentId, authTenantId))) {
      return res.status(403).json({ error: "Accès refusé : ce tournoi n'appartient pas à votre organisation." });
    }

    const parsed = UpdateTournamentSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue?.path.join(".");
      const message = issue?.message ?? "Invalid settings payload";
      return res.status(400).json({ error: field ? `${field}: ${message}` : message });
    }

    const {
      game_type, participation_mode, team_size, platform, match_format_summary,
      player_id_type, player_id_label, player_id_required,
      start_at, checkin_start_at, checkin_end_at, checkin_mode, automation_settings,
      discord_registration_channel_id, discord_announcement_channel_id,
      discord_checkin_channel_id, discord_captain_role_id, discord_to_role_id,
      discord_modules, discord_templates, discord_registration_modal_mode,
      language,
    } = parsed.data;

    // Fetch the current tournament state to check if we transition from DRAFT to REGISTRATION
    const { data: currentTournament, error: fetchErr } = await supabase
      .from("tournaments")
      .select("*")
      .eq("id", tournamentId)
      .single();

    if (fetchErr || !currentTournament) {
      return res.status(404).json({ error: "Tournament not found" });
    }

    const currentDiscordCfg = readTournamentDiscordConfig(currentTournament.discord_config);
    const mergedAutomation = mergeTournamentAutomationSettings(
      currentTournament,
      automation_settings,
      checkin_mode,
    );
    const resolvedAutomation = mergedAutomation.automation_settings;
    const resolvedCheckinMode = mergedAutomation.checkin_mode;

    // SEC-22 : les rôles du tournoi décident qui le gère ; un TO de tournoi ne peut pas les changer.
    const access = req.adminCheck?.access;
    const canManageRoles = !!access && canPerform(access, "MANAGE_TOURNAMENT_ROLES", tournamentId);
    if (
      !canManageRoles &&
      (roleChanged(discord_to_role_id, currentDiscordCfg.to_role_id) ||
        roleChanged(discord_captain_role_id, currentDiscordCfg.captain_role_id))
    ) {
      return res.status(403).json({ error: "Tournament roles are reserved to server managers", code: "TOURNAMENT_ROLES_RESERVED" });
    }

    // SEC-21 (#88) : un salon spécifié ou modifié doit être accessible au membre demandeur et au bot.
    const discordId = req.adminCheck?.discordId ?? (req.headers["x-discord-user-id"] as string | undefined);
    const modifiedChannels: string[] = [];
    if (typeof discord_registration_channel_id === "string" && discord_registration_channel_id !== currentDiscordCfg.registration_channel_id) {
      modifiedChannels.push(discord_registration_channel_id);
    }
    if (typeof discord_announcement_channel_id === "string" && discord_announcement_channel_id !== currentDiscordCfg.announcement_channel_id) {
      modifiedChannels.push(discord_announcement_channel_id);
    }
    if (
      resolvedCheckinMode !== "DISABLED" &&
      typeof discord_checkin_channel_id === "string" &&
      discord_checkin_channel_id !== currentDiscordCfg.checkin_channel_id
    ) {
      modifiedChannels.push(discord_checkin_channel_id);
    }

    if (modifiedChannels.length > 0) {
      const org = await resolveOrganization(currentTournament.organization_id ?? authTenantId);
      const targetDiscordGuildId = org?.discordEnabled ? org.discordGuildId : null;
      if (!discordId || !req.app.locals.discordClient || !targetDiscordGuildId) {
        return res.status(403).json({ error: "Access denied: missing Discord client or user", code: "CHANNEL_NOT_ACCESSIBLE" });
      }
      const channelCheck = await ChannelAccessService.validateChannelAccess({
        client: req.app.locals.discordClient,
        guildId: targetDiscordGuildId,
        discordId,
        channelIds: modifiedChannels,
      });
      if (!channelCheck.ok) {
        return res.status(403).json({ error: channelCheck.error, code: channelCheck.code ?? "CHANNEL_NOT_ACCESSIBLE" });
      }
    }

    const nextStartAt = start_at !== undefined ? start_at : (currentTournament.start_at ?? null);
    const clearCheckinDates = resolvedAutomation.checkin_mode !== "REQUIRED_AUTO";
    const nextCheckinStartAt = clearCheckinDates
      ? null
      : (checkin_start_at !== undefined ? checkin_start_at : (currentTournament.checkin_start_at ?? null));
    const nextCheckinEndAt = clearCheckinDates
      ? null
      : (checkin_end_at !== undefined ? checkin_end_at : (currentTournament.checkin_end_at ?? null));

    let newStatus = currentTournament.status;

    // Transition automatically from DRAFT to REGISTRATION if valid checkin dates are provided or checkin doesn't require cron (#15 / #21 / #87 / LIFE-01)
    if (currentTournament.status === "DRAFT") {
      if (
        resolvedAutomation.checkin_mode === "DISABLED" ||
        resolvedAutomation.checkin_mode === "REQUIRED_MANUAL" ||
        (nextCheckinStartAt && nextCheckinEndAt)
      ) {
        newStatus = "REGISTRATION";
      }
    }

    const nextParticipationMode =
      participation_mode ?? (currentTournament.participation_mode === "FFA" ? "FFA" : "TEAM");
    const nextTeamSize =
      nextParticipationMode === "FFA"
        ? null
        : team_size !== undefined
          ? team_size
          : (currentTournament.team_size ?? null);

    // AUD-DAT-01 : seuls les champs explicitement fournis modifient `discord_config` (un PUT partiel préserve les autres clés).
    const discordPatch: Partial<TournamentDiscordConfig> = {};
    if (discord_registration_channel_id !== undefined) {
      discordPatch.registration_channel_id = discord_registration_channel_id;
    }
    if (discord_announcement_channel_id !== undefined) {
      discordPatch.announcement_channel_id = discord_announcement_channel_id;
    }
    if (resolvedCheckinMode === "DISABLED") {
      discordPatch.checkin_channel_id = null;
    } else if (discord_checkin_channel_id !== undefined) {
      discordPatch.checkin_channel_id = discord_checkin_channel_id;
    }
    if (canManageRoles) {
      if (discord_captain_role_id !== undefined) {
        discordPatch.captain_role_id = discord_captain_role_id;
      }
      if (discord_to_role_id !== undefined) {
        discordPatch.to_role_id = discord_to_role_id;
      }
    }
    if (discord_modules !== undefined) {
      discordPatch.modules = discord_modules;
    }
    if (discord_templates !== undefined) {
      discordPatch.templates = discord_templates;
    }
    if (discord_registration_modal_mode !== undefined) {
      discordPatch.registration_modal_mode = resolveEffectiveDiscordModalMode(discord_registration_modal_mode, {
        participation_mode: nextParticipationMode,
        team_size: nextTeamSize,
      });
    } else if (
      isDiscordModalModeLocked({ participation_mode: nextParticipationMode, team_size: nextTeamSize }) &&
      currentDiscordCfg.registration_modal_mode !== "MULTILINE_ROSTER"
    ) {
      discordPatch.registration_modal_mode = "MULTILINE_ROSTER";
    }
    const nextDiscordConfig = mergeTournamentDiscordConfig(currentTournament.discord_config, discordPatch);

    const nextGameType = game_type !== undefined ? game_type : (currentTournament.game_type ?? "GENERIC");
    const nextPlatform = platform !== undefined ? platform : (currentTournament.platform ?? "CROSSPLAY");
    const nextMatchFormatSummary =
      match_format_summary !== undefined
        ? match_format_summary
        : (currentTournament.match_format_summary ?? null);

    const currentPlayerIdCfg = resolveTournamentPlayerIdConfig(currentTournament);
    const nextPlayerIdType = player_id_type ?? currentPlayerIdCfg.type;
    const rawNextPlayerIdLabel =
      player_id_label !== undefined ? player_id_label : currentPlayerIdCfg.label;
    const normalizedPlayerId = normalizeTournamentPlayerIdFields({
      player_id_type: nextPlayerIdType,
      player_id_label: rawNextPlayerIdLabel,
      player_id_required: player_id_required !== undefined ? player_id_required : currentPlayerIdCfg.required,
    });
    if (normalizedPlayerId.player_id_type === "CUSTOM" && !normalizedPlayerId.player_id_label) {
      return res.status(400).json({ error: "player_id_label: Le libellé de l'identifiant personnalisé est obligatoire" });
    }

    const payload: Record<string, unknown> = {
      status: newStatus,
      game_type: nextGameType,
      participation_mode: nextParticipationMode,
      team_size: nextTeamSize,
      platform: nextPlatform,
      match_format_summary: nextMatchFormatSummary,
      ...normalizedPlayerId,
      checkin_mode: resolvedCheckinMode,
      automation_settings: resolvedAutomation,
      start_at: nextStartAt,
      checkin_start_at: nextCheckinStartAt,
      checkin_end_at: nextCheckinEndAt,
      discord_config: nextDiscordConfig,
      language: language ?? currentTournament.language,
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from("tournaments")
      .update(payload)
      .eq("id", tournamentId)
      .select()
      .single();

    if (error) throw error;
    if (!data) return res.status(404).json({ error: "Tournament not found" });

    // Schedule/reschedule check-in tasks if status is REGISTRATION
    if (newStatus === "REGISTRATION") {
      try {
        await SchedulerService.scheduleTournament(data);
      } catch (schedErr: unknown) {
        logger.error("[TournamentRouter] Scheduling failed:", schedErr);
      }
    }

    // SEC-05 / DISC-08 : nouveau rôle TO de tournoi : cache invalidé tout de suite,
    // annuaire resynchronisé en arrière-plan (la réponse n'attend pas le chargement des membres).
    const nextToRoleId = readTournamentDiscordConfig(data.discord_config).to_role_id;
    if (nextToRoleId !== currentDiscordCfg.to_role_id) {
      refreshGuildAccess(req.app.locals.discordClient, currentTournament.organization_id);
    }

    res.json(data);
  } catch (error: unknown) {
    sendServerError(res, error, "TournamentRouter.updateSettings");
  }
});

// PATCH /api/tournaments/:id/visibility — Toggle is_public
tournamentRouter.patch("/:id/visibility", tournamentScope, async (req, res) => {
  try {
    const tournamentId = req.params.id;
    const authGuildId = getAuthenticatedGuildId(req);
    if (!authGuildId || !(await verifyTournamentOrganization(tournamentId, authGuildId))) {
      return res.status(403).json({ error: "Accès refusé : ce tournoi n'appartient pas à votre serveur." });
    }

    const { is_public } = req.body;

    if (typeof is_public !== "boolean") {
      return res.status(400).json({ error: "is_public (boolean) is required" });
    }

    const { data, error } = await supabase
      .from("tournaments")
      .update({ is_public })
      .eq("id", tournamentId)
      .select()
      .single();

    if (error) throw error;
    if (!data) return res.status(404).json({ error: "Tournament not found" });

    res.json(data);
  } catch (error: unknown) {
    sendServerError(res, error, "TournamentRouter.visibility");
  }
});

// /api/tournaments/:id/launch
tournamentRouter.post("/:id/launch", tournamentScope, async (req, res) => {
  try {
    const tournamentId = req.params.id;
    const authGuildId = getAuthenticatedGuildId(req);
    if (!authGuildId || !(await verifyTournamentOrganization(tournamentId, authGuildId))) {
      return res.status(403).json({ error: "Accès refusé : ce tournoi n'appartient pas à votre serveur." });
    }

    const parsed = LaunchTournamentSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: "uncheckedTeams must be 'keep' or 'remove'" });
    }

    // DISC-02 : la base d'abord ; une panne d'intégration ne bloque jamais le lancement.
    await LifecycleService.launchTournament(tournamentId, parsed.data);
    const integrationWarnings = await emitForTenant("onTournamentLaunched", authGuildId, tournamentId, req);
    res.json({ success: true, status: "ACTIVE", message: "Tournament launched successfully.", integrationWarnings });
  } catch (error: unknown) {
    sendServerError(res, error, "TournamentRouter.launch");
  }
});

// /api/tournaments/:id/close
tournamentRouter.post("/:id/close", tournamentScope, async (req, res) => {
  try {
    const tournamentId = req.params.id;
    const authGuildId = getAuthenticatedGuildId(req);
    if (!authGuildId || !(await verifyTournamentOrganization(tournamentId, authGuildId))) {
      return res.status(403).json({ error: "Accès refusé : ce tournoi n'appartient pas à votre serveur." });
    }

    await LifecycleService.closeTournament(tournamentId);
    const integrationWarnings = await emitForTenant("onTournamentCompleted", authGuildId, tournamentId, req);
    res.json({ success: true, status: "COMPLETED", message: "Tournament closed successfully.", integrationWarnings });
  } catch (error: unknown) {
    sendServerError(res, error, "TournamentRouter.close");
  }
});

// POST /api/tournaments/:id/invite-link — (Re)génère le lien de partage ; le jeton n'est renvoyé qu'ici (RFC 5.2)
tournamentRouter.post("/:id/invite-link", tournamentScope, async (req, res) => {
  try {
    const tournamentId = req.params.id;
    const authGuildId = getAuthenticatedGuildId(req);
    if (!authGuildId || !(await verifyTournamentOrganization(tournamentId, authGuildId))) {
      return res.status(403).json({ error: "Accès refusé : ce tournoi n'appartient pas à votre serveur." });
    }

    const token = randomBytes(32).toString("base64url");
    const { error: deleteError } = await supabase.from("tournament_invite_tokens").delete().eq("tournament_id", tournamentId);
    if (deleteError) throw deleteError;
    const { error } = await supabase.from("tournament_invite_tokens").insert({
      tournament_id: tournamentId,
      token_hash: createHash("sha256").update(token).digest("hex"),
      created_by: req.adminCheck?.discordId,
    });
    if (error) throw error;
    res.status(201).json({ token });
  } catch (error: unknown) {
    sendServerError(res, error, "TournamentRouter.createInviteLink");
  }
});

// DELETE /api/tournaments/:id/invite-link — Révoque le lien de partage
tournamentRouter.delete("/:id/invite-link", tournamentScope, async (req, res) => {
  try {
    const tournamentId = req.params.id;
    const authGuildId = getAuthenticatedGuildId(req);
    if (!authGuildId || !(await verifyTournamentOrganization(tournamentId, authGuildId))) {
      return res.status(403).json({ error: "Accès refusé : ce tournoi n'appartient pas à votre serveur." });
    }
    const { error } = await supabase.from("tournament_invite_tokens").delete().eq("tournament_id", tournamentId);
    if (error) throw error;
    res.json({ success: true });
  } catch (error: unknown) {
    sendServerError(res, error, "TournamentRouter.revokeInviteLink");
  }
});

// POST /api/tournaments/:id/integrations/sync — Rejoue l'effet externe de l'étape en cours (INT-01, idempotent)
tournamentRouter.post("/:id/integrations/sync", tournamentScope, async (req, res) => {
  try {
    const tournamentId = req.params.id;
    const authGuildId = getAuthenticatedGuildId(req);
    if (!authGuildId || !(await verifyTournamentOrganization(tournamentId, authGuildId))) {
      return res.status(403).json({ error: "Accès refusé : ce tournoi n'appartient pas à votre serveur." });
    }

    const { data: tournament, error } = await supabase
      .from("tournaments")
      .select("status, is_registration_open")
      .eq("id", tournamentId)
      .single();
    if (error) throw error;

    const event: IntegrationEventName | null =
      tournament.status === "ACTIVE"
        ? "onTournamentLaunched"
        : tournament.status === "COMPLETED"
          ? "onTournamentCompleted"
          : tournament.is_registration_open
            ? "onRegistrationOpened"
            : null;

    const integrationWarnings = event ? await emitForTenant(event, authGuildId, tournamentId, req) : [];
    res.json({ success: integrationWarnings.length === 0, integrationWarnings });
  } catch (error: unknown) {
    sendServerError(res, error, "TournamentRouter.integrationsSync");
  }
});

// /api/tournaments/:id/registrations
tournamentRouter.post("/:id/registrations", tournamentScope, async (req, res) => {
  try {
    const tournamentId = req.params.id;
    const authGuildId = getAuthenticatedGuildId(req);
    if (!authGuildId || !(await verifyTournamentOrganization(tournamentId, authGuildId))) {
      return res.status(403).json({ error: "Accès refusé : ce tournoi n'appartient pas à votre serveur." });
    }

    const parsedAction = TournamentRegistrationActionSchema.safeParse(req.body);
    if (!parsedAction.success) {
      return res.status(400).json({ error: "Unknown registration action" });
    }
    const { action } = parsedAction.data;

    const { data: tournament, error: fetchError } = await supabase
      .from('tournaments')
      .select('start_at, start_date, checkin_start_at, status, checkin_mode, automation_settings')
      .eq('id', tournamentId)
      .single();

    if (fetchError || !tournament) {
      return res.status(404).json({ error: "Tournament not found" });
    }

    if (['ACTIVE', 'COMPLETED', 'ARCHIVED'].includes(tournament.status)) {
      return res.status(400).json({ error: "Cannot modify registrations: The tournament has already started or ended." });
    }

    if (action === "close") {
      const { error: closeError } = await supabase
        .from('tournaments')
        .update({ is_registration_open: false })
        .eq('id', tournamentId);
      if (closeError) {
        sendServerError(res, closeError, `TournamentRouter.registrations: fermeture des inscriptions non enregistrée pour ${tournamentId}`);
        return;
      }
      return res.json({ success: true, message: "Registrations closed.", integrationWarnings: [] });
    }

    // REG-08 / AUTO-02 : en mode registration_mode = MANUAL, le TO ouvre librement sans blocage sur les dates.
    if (!isTournamentRegistrationOpen({ ...tournament, is_registration_open: true })) {
      return res.status(400).json({ error: "Cannot open registrations: The tournament has already reached the check-in phase or has already started." });
    }

    const { error: flagError } = await supabase
      .from('tournaments')
      .update({ is_registration_open: true })
      .eq('id', tournamentId);
    if (flagError) {
      sendServerError(res, flagError, `TournamentRouter.registrations: ouverture des inscriptions non enregistrée pour ${tournamentId}`);
      return;
    }

    // REG-08 : les inscriptions Web sont ouvertes ; l'annonce Discord n'est plus qu'un effet rejouable.
    const integrationWarnings = await emitForTenant("onRegistrationOpened", authGuildId, tournamentId, req);
    res.json({ success: true, message: "Registration action executed.", integrationWarnings });
  } catch (error: unknown) {
    sendServerError(res, error, "TournamentRouter.registrations");
  }
});

// POST /api/tournaments/:id/checkin/stop — Stop check-in immediately (Kill Switch)
tournamentRouter.post("/:id/checkin/stop", tournamentScope, async (req, res) => {
  try {
    const tournamentId = req.params.id;
    const authGuildId = getAuthenticatedGuildId(req);
    if (!authGuildId || !(await verifyTournamentOrganization(tournamentId, authGuildId))) {
      return res.status(403).json({ error: "Accès refusé : ce tournoi n'appartient pas à votre serveur." });
    }

    const { data: tournament, error: fetchErr } = await supabase
      .from("tournaments")
      .select("*")
      .eq("id", tournamentId)
      .single();

    if (fetchErr || !tournament) {
      return res.status(404).json({ error: "Tournament not found" });
    }

    if (tournament.status !== "REGISTRATION") {
      return res.status(400).json({ error: "Check-in is not active (status is not REGISTRATION)." });
    }

    const automation = readTournamentAutomationSettings(tournament);
    if (automation.checkin_mode !== "REQUIRED_AUTO") {
      return res.status(400).json({
        error: "Check-in kill switch is only available when automatic check-in is enabled.",
        code: automation.checkin_mode === "DISABLED" ? "CHECKIN_DISABLED" : "CHECKIN_MANUAL_ONLY",
      });
    }

    // 1. Cancel memory jobs in Scheduler
    try {
      SchedulerService.cancelTournamentJobs(tournamentId);
    } catch (schedErr) {
      console.error("[TournamentRouter] Failed to cancel scheduled jobs:", schedErr);
    }

    // 2. Perform direct Discord close actions (sans purge automatique : le TO décide au lancement, LCH-01 / AUTO-03)
    try {
      await SchedulerService.handleCloseCheckin(tournamentId, { purgeAbsent: false });
    } catch (discErr) {
      console.error("[TournamentRouter] Failed to update Discord check-in message:", discErr);
    }

    // 3. Update database
    const now = new Date();
    const { data: updated, error: updateErr } = await supabase
      .from("tournaments")
      .update({
        checkin_end_at: now.toISOString(),
        updated_at: now.toISOString(),
      })
      .eq("id", tournamentId)
      .select()
      .single();

    if (updateErr || !updated) {
      throw updateErr || new Error("Failed to update tournament");
    }

    res.json(updated);
  } catch (error: unknown) {
    sendServerError(res, error, "TournamentRouter.stopCheckin");
  }
});
