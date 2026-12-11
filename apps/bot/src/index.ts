import { Client, GatewayIntentBits, Collection, Events, type AutocompleteInteraction, type ChatInputCommandInteraction } from "discord.js";
import express from "express";
import { botEnvironment } from "./config/runtime";
import { createHealthRouter } from "./routes/HealthRouter";
import cors from "cors";
import http from "http";
import { logger } from "./utils/logger";
import { sendServerError } from "./utils/serverError";
import {
  authMiddleware,
  guildPermissionsHandler,
  requireGuildAction,
  requireGuildAdmin,
  requireTournamentScope,
  tournamentFrom,
} from "./middleware/auth";
import { invalidateGuildAccess, invalidateMemberAccess } from "./services/MemberAccessService";
import { resolveOrganization, runWithRequestTenantCache } from "./utils/tenant";
import { isCheckinWindowOpen } from "./utils/manualTeamCheckin";
import { supabase } from "./lib/supabase";
import { verifyTeamRosterForCheckin } from "./services/RosterCheckinService";
import { tBot, getGuildLanguage } from "./i18n";
import { SchedulerService } from "./services/SchedulerService";
import { SchedulerRecovery } from "./services/SchedulerRecovery";
import { ScoreService } from "./services/ScoreService";
import { RegistrationService } from "./services/RegistrationService";
import { applyPresence, hasPresenceFailure } from "./services/CaptainPresenceService";
import { GuildRegistryService, readAdminRoles } from "./services/GuildRegistryService";
import { cancelGuildAccessRefresh, refreshGuildAccess } from "./services/AccessRefreshService";
import { phaseRouter } from "./routes/PhaseRouter";
import { matchRouter } from "./routes/MatchRouter";
import { tournamentRouter } from "./routes/TournamentRouter";
import { teamRouter } from "./routes/TeamRouter";
import { organizationRouter } from "./routes/OrganizationRouter";
import { playerRouter } from "./routes/PlayerRouter";
import { IntegrationBus } from "./services/IntegrationBus";
import { discordIntegrationPlugin } from "./services/integrations/DiscordIntegrationPlugin";
import { archiveAndInit, syncSchedule } from "./routes/LifecycleRouter";
import { discordListHandlers } from "./routes/DiscordListRouter";
import { autoSetupHandler } from "./routes/DiscordSetupRouter";
import { createWebhookRouter } from "./routes/WebhookRouter";

// Importer les commandes locales
import * as adminTransferCommand from "./commands/admin-transfer";
import * as adminSetupCheckinCommand from "./commands/admin-setup-checkin";
import * as scoreCommand from "./commands/score";

const PORT = botEnvironment.PORT;
const DISCORD_TOKEN = botEnvironment.DISCORD_TOKEN;

// Collections pour stocker nos commandes
/** Module de commande slash (`commands/*.ts`) : définition, exécution et autocomplétion facultative. */
interface BotCommand {
  data: { name: string };
  execute(interaction: ChatInputCommandInteraction): Promise<unknown>;
  autocomplete?(interaction: AutocompleteInteraction): Promise<unknown>;
}

const commands = new Collection<string, BotCommand>();
commands.set(adminTransferCommand.data.name, adminTransferCommand);
commands.set(adminSetupCheckinCommand.data.name, adminSetupCheckinCommand);
commands.set(scoreCommand.data.name, scoreCommand);

// 1. Initialize Discord Client
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMembers,
  ],
});

// Discord client error handlers
client.on("error", (err) => logger.error("[Discord] Client error:", err));
client.on("warn", (info) => logger.warn("[Discord] Client warning:", info));

// 2. Initialize Express Server
const app = express();
app.use(express.json());
app.use(cors({ origin: process.env.FRONTEND_URL || false }));

// PERF-01 : cache de résolution de tenant borné à la requête, actif sur tout /api.
app.use("/api", (req, res, next) => runWithRequestTenantCache(() => next()));

// Apply authentication middleware to all API routes
app.use("/api", authMiddleware);

// Inject client globally
app.locals.discordClient = client;

// Enregistrement du plugin d'intégration Discord dans le bus d'intégrations (INT-01).
IntegrationBus.registerPlugin(discordIntegrationPlugin);

// SEC-21 : niveau SERVER exigé par défaut. Le montage ouvert aux TO de tournoi n'est utilisé que là où chaque
// route déclare requireTournamentScope ou requireServerLevel (vérifié par tournamentScopeRoutes.test.ts).
const guildAdminGuard = requireGuildAdmin(client);
const tournamentLevelGuard = requireGuildAdmin(client, { tournamentLevel: true });
// Listes Discord : un TO de tournoi doit désigner un de ses tournois ; le niveau SERVER peut s'en dispenser.
// SEC-25 : les listes ne lisent que le serveur authentifié (req.adminCheck), jamais un guildId de query ou de corps.
const discordLists = discordListHandlers(client);
const discordListGuard = [
  tournamentLevelGuard,
  requireTournamentScope(tournamentFrom.query("tournamentId"), { optionalForServer: true }),
];
// SEC-16 : l'auto-setup Discord reste hors de portée du rôle TO (comme PUT /api/organizations/:orgId/integrations/DISCORD).
const serverSettingsGuard = [guildAdminGuard, requireGuildAction("MANAGE_SERVER_SETTINGS")];

// Health check (no auth required — skipped in middleware)
const schedulerRecovery = new SchedulerRecovery(
  () => SchedulerService.init(client),
  (error) => logger.error("[Scheduler] Restoration failed; retrying", error),
);
app.use(createHealthRouter(() => client.isReady(), async () => {
  if (!schedulerRecovery.isReady()) return false;
  const { error } = await supabase.from("tournaments").select("id").limit(1)
    .abortSignal(AbortSignal.timeout(3000));
  return !error;
}));

// Webhook endpoint for Supabase Database Webhooks (requires Authorization Bearer + x-webhook-secret)
app.use("/api", createWebhookRouter(client));

// Endpoint: Fetch Roles for the connected Discord Guild
app.get("/api/discord/roles", ...discordListGuard, discordLists.roles);

// Endpoint: Ordonne au client Discord de créer/supprimer des salons/rôles!
app.post("/api/discord/publish-phase", guildAdminGuard, async (_req, res) => {
  try {
    res.status(202).json({ message: "Phase publish triggered." });
  } catch (error) {
    res.status(500).json({ error: "Failed to publish phase on Discord." });
  }
});


// Endpoint: décision d'accès au back-office pour le web (SEC-11 / SEC-13), partagée avec requireGuildAdmin.
app.get("/api/discord/permissions", guildPermissionsHandler(client));

// Endpoint: Fetch Channels for Check-in configurations
app.get("/api/discord/channels", ...discordListGuard, discordLists.channels);

// Endpoint: Fetch Guild Members for Manual Input Combobox
app.get("/api/discord/members", ...discordListGuard, discordLists.members);

// Endpoint: Auto-setup for Checkin requirements
app.post("/api/discord/auto-setup", ...serverSettingsGuard, autoSetupHandler(client));

// Lifecycle routes: authenticate the guild before loading or changing a tournament.
app.post(
  '/api/discord/sync-schedule',
  tournamentLevelGuard,
  requireTournamentScope(tournamentFrom.body("tournament_id")),
  syncSchedule,
);
app.post('/api/tournaments/archive-and-init', guildAdminGuard, archiveAndInit);

// Mutation routes: protected by authMiddleware + requireGuildAdmin (live Discord perm check)
// archive-and-init (monté plus haut) reste au niveau SERVER : il archive tous les autres tournois du serveur.
app.use('/api/phases', tournamentLevelGuard, phaseRouter);
app.use('/api/matches', tournamentLevelGuard, matchRouter);
app.use('/api/tournaments', tournamentLevelGuard, tournamentRouter);
app.use('/api/teams', tournamentLevelGuard, teamRouter);
// Routes RFC 0001 : organisations (création Web sans Discord + gestion) et actions joueurs Web (INT-02, SEC-30).
app.use('/api/organizations', organizationRouter);
app.use('/api/player', playerRouter);

// 3. Connect DB and Start Systems
let server: http.Server;

const bootstrap = async () => {
  // Global error handlers
  process.on("unhandledRejection", (reason) => {
    logger.error("[Process] Unhandled Rejection:", reason);
  });
  process.on("uncaughtException", (err) => {
    logger.error("[Process] Uncaught Exception:", err);
    process.exit(1);
  });

  try {
    // Droits back-office : guild_admins suit les membres, leurs rôles et leurs permissions (DISC-08).
    // SEC-05 : chaque changement connu invalide aussi le cache d'accès, sans attendre son expiration.
    client.on('guildMemberRemove', async (member) => {
      invalidateMemberAccess(member.guild.id, member.user.id);
      await GuildRegistryService.removeMember(member.guild.id, member.user.id);
    });

    client.on('guildMemberUpdate', async (oldMember, newMember) => {
      invalidateMemberAccess(newMember.guild.id, newMember.id);
      const oldRoleIds = new Set(oldMember.roles.cache.keys());
      const newRoleIds = new Set(newMember.roles.cache.keys());
      const rolesChanged =
        oldRoleIds.size !== newRoleIds.size ||
        [...newRoleIds].some(id => !oldRoleIds.has(id));
      if (!rolesChanged && !oldMember.partial) return;

      const roles = await readAdminRoles(newMember.guild.id);
      if (!roles.ok) return;
      await GuildRegistryService.syncMemberAdmin(newMember.guild, newMember, roles);
    });

    // Un rôle peut gagner ou perdre Administrateur / Gérer le serveur sans qu'aucun membre ne change de rôle.
    client.on('roleUpdate', (oldRole, newRole) => {
      if (oldRole.permissions.bitfield === newRole.permissions.bitfield) return;
      refreshGuildAccess(client, newRole.guild.id);
    });

    // SEC-23 : un rôle supprimé (rôle TO du serveur ou d'un tournoi) ne donne plus accès, sans attendre le TTL.
    client.on('roleDelete', (role) => {
      refreshGuildAccess(client, role.guild.id);
    });

    // Cycle de vie des serveurs : enregistrement dans organizations et organization_integrations (DISC-07).
    client.on("guildCreate", async (guild) => {
      try {
        if (await GuildRegistryService.registerGuild(guild)) {
          refreshGuildAccess(client, guild.id);
        }
      } catch (error: unknown) {
        logger.error(`[GuildRegistry] Enregistrement guildCreate de ${guild.id} échoué:`, error);
      }
    });
    client.on("guildUpdate", async (oldGuild, newGuild) => {
      if (oldGuild.ownerId !== newGuild.ownerId) invalidateGuildAccess(newGuild.id);
      await GuildRegistryService.registerGuild(newGuild);
    });
    client.on("guildDelete", async (guild) => {
      cancelGuildAccessRefresh(guild.id, { forgetCooldown: true });
      invalidateGuildAccess(guild.id);
      await GuildRegistryService.markGuildLeft(guild.id);
    });

    // Rattrapage au démarrage : serveurs rejoints ou modifiés pendant que le bot était hors ligne.
    // Attendre ClientReady : avant, le cache ne contient que des serveurs indisponibles (sans nom ni membres).
    client.once(Events.ClientReady, async (readyClient) => {
      for (const guild of readyClient.guilds.cache.values()) {
        try {
          if (await GuildRegistryService.registerGuild(guild)) {
            refreshGuildAccess(client, guild.id);
          }
        } catch (error: unknown) {
          logger.error(`[GuildRegistry] Rattrapage au démarrage de ${guild.id} échoué:`, error);
        }
      }
    });

    // Connect Discord Bot
    await client.login(DISCORD_TOKEN);
    logger.info(`[Bot] Logged in as ${client.user?.tag}`);


    // Start Tournament Scheduler
    void schedulerRecovery.start();

    // Initialize Webhook Roles Service
    // This service handles team updates via Supabase Database Webhooks
    // No initialization needed - it just handles incoming webhook requests
    logger.info("[Bot] Using WebhookRolesService (webhook-based)");
    logger.info("[Bot] Webhook endpoint: /api/webhook/team-update");
    logger.info("[Bot] Make sure to configure Supabase Database Webhooks to send events to this endpoint");

    // Handle Discord interactions
    client.on("interactionCreate", async (interaction) => {
      try { await RegistrationService.handleInteraction(interaction); } catch(e) { logger.error('Registration Error', e); }

      // -- STRING SELECT MENUS --
      if (interaction.isStringSelectMenu() && interaction.customId === 'select_match_to_score') {
        try {
          await ScoreService.handleSelectMenu(interaction);
        } catch (e: unknown) {
          logger.error("SelectMenu Error", e);
        }
        return;
      }

      // -- MODALS --
      if (interaction.isModalSubmit()) {
        try {
          await ScoreService.handleModalSubmit(interaction);
        } catch (e: unknown) {
          logger.error("Modal Error", e);
        }
        return;
      }

      // -- BUTTONS --
      if (interaction.isButton()) {
        if (interaction.customId.startsWith("btn_score_")) {
          try {
            await ScoreService.handleButton(interaction);
          } catch (e) {
            logger.error("Button Score Error", e);
          }
          return;
        }

        if (interaction.customId === "btn_checkin") {
          try {
            const guildId = interaction.guildId;
            const captainId = interaction.user.id;
            const org = guildId ? await resolveOrganization(guildId) : null;

            const { data: currentTournament } = org?.discordEnabled
              ? await supabase
                  .from("tournaments")
                  .select("id, status, checkin_start_at, checkin_end_at, participation_mode, team_size, checkin_mode, automation_settings")
                  .eq("organization_id", org.id)
                  .order("created_at", { ascending: false })
                  .limit(1)
                  .single()
              : { data: null };

            const lang = await getGuildLanguage(guildId, currentTournament?.id);

            if (!currentTournament) {
              return interaction.reply({
                content: tBot(lang, "checkin.noTournament"),
                ephemeral: true,
              });
            }

            // ARC-01 / AUTO-03 : règle unifiée d'ouverture de la fenêtre de check-in (parité Discord & Web).
            const windowCheck = isCheckinWindowOpen(currentTournament);
            if (!windowCheck.open) {
              if (windowCheck.reason === "DISABLED") {
                return interaction.reply({
                  content: tBot(lang, "checkin.disabled"),
                  ephemeral: true,
                });
              }
              if (windowCheck.reason === "MANUAL_ONLY") {
                return interaction.reply({
                  content: tBot(lang, "checkin.manualOnly"),
                  ephemeral: true,
                });
              }
              return interaction.reply({
                content: tBot(lang, "checkin.closedContent"),
                ephemeral: true,
              });
            }

            const { data: team } = await supabase
              .from("teams")
              .select("id, name, is_checked_in")
              .eq("tournament_id", currentTournament.id)
              .eq("captain_discord_id", captainId)
              .single();

            if (!team) {
              return interaction.reply({
                content: tBot(lang, "checkin.notCaptain"),
                ephemeral: true,
              });
            }

            if (team.is_checked_in) {
              return interaction.reply({
                content: tBot(lang, "checkin.alreadyCheckedIn", { teamName: team.name }),
                ephemeral: true,
              });
            }

            // CHK-06 (#20) : en mode TEAM avec taille minimale définie, bloquer le check-in si l'effectif est incomplet.
            let rosterCheck;
            try {
              rosterCheck = await verifyTeamRosterForCheckin(currentTournament, team.id);
            } catch (memberCountErr) {
              logger.error("Failed to count team members during check-in:", memberCountErr);
              return interaction.reply({
                content: tBot(lang, "checkin.dbError"),
                ephemeral: true,
              });
            }
            if (!rosterCheck.ok) {
              return interaction.reply({
                content: tBot(lang, "checkin.rosterTooSmall", {
                  current: rosterCheck.current,
                  required: rosterCheck.required,
                }),
                ephemeral: true,
              });
            }

            const { error: updateError } = await supabase
              .from("teams")
              .update({ is_checked_in: true })
              .eq("id", team.id);

            if (updateError) {
              logger.error("Failed to check in team:", updateError);
              return interaction.reply({
                content: tBot(lang, "checkin.dbError"),
                ephemeral: true,
              });
            }

            await interaction.reply({
              content: tBot(lang, "checkin.success", { teamName: team.name }),
              ephemeral: true,
            });

            // DISC-11 : présence appliquée directement (sans dépendre du webhook Supabase), après la réponse (DISC-01).
            const presence = await applyPresence(client, {
              id: team.id,
              tournament_id: currentTournament.id,
              name: team.name,
              captain_discord_id: captainId,
            });
            if (hasPresenceFailure(presence)) {
              await interaction.followUp({
                content: tBot(lang, "checkin.presenceIncomplete"),
                ephemeral: true,
              });
            }
            if (org) {
              await IntegrationBus.emit("onCheckinCompleted", {
                organizationId: org.id,
                tournamentId: currentTournament.id,
                teamId: team.id,
                discordClient: client,
                data: { source: "DISCORD" },
              });
            }
            return;
          } catch (err: unknown) {
            logger.error("Check-in interaction error", err);
          }
        }
        return;
      }

      if (!interaction.isChatInputCommand() && !interaction.isAutocomplete())
        return;

      const command = commands.get(interaction.commandName);
      if (!command) return;

      if (interaction.isAutocomplete()) {
        try {
          if (typeof command.autocomplete === "function") {
            await command.autocomplete(interaction);
          }
        } catch (error) {
          logger.error(error);
        }
        return;
      }

      if (!interaction.isChatInputCommand()) return;

      try {
        await command.execute(interaction);
      } catch (error) {
        logger.error(error);
        const lang = await getGuildLanguage(interaction.guildId);
        await interaction.reply({
          content: tBot(lang, "common.commandError"),
          ephemeral: true,
        });
      }
    });

    // Start Express Web API
    server = app.listen(PORT, () => {
      logger.info(`[API] Express listening on port ${PORT}`);
    });

    // Graceful shutdown
    const shutdown = async (signal: string) => {
      logger.info(`[Process] Received ${signal}, shutting down gracefully...`);
      schedulerRecovery.stop();
      SchedulerService.cancelAllJobs();

      if (server) {
        server.close(() => {
          logger.info("[API] HTTP server closed");
        });
      }

      client.destroy();
      logger.info("[Discord] Client destroyed");
      process.exit(0);
    };

    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));

  } catch (err) {
    logger.error(err);
    process.exit(1);
  }
};

bootstrap();
