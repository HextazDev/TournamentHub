import { createHash, randomBytes } from "node:crypto";
import type { Client } from "discord.js";
import { Router, type Request } from "express";
import { supabase } from "../lib/supabase";
import { LifecycleService } from "../services/LifecycleService";
import { getAuthenticatedGuildId, resolveOrganization, verifyTournamentOrganization } from "../utils/tenant";
import {
  CreateTournamentSchema,
  LaunchTournamentSchema,
  TournamentRegistrationActionSchema,
  UpdateTournamentSettingsSchema,
  type IntegrationWarning,
} from "@hub/shared";
import { getCallerDiscordId } from "../utils/caller";
import { sendServerError } from "../utils/serverError";
import { requireServerLevel, requireTournamentScope, tournamentFrom } from "../middleware/auth";
import { IntegrationBus, type IntegrationEventName } from "../services/IntegrationBus";
import { createTournament, updateTournamentSettings, type TournamentActor } from "../services/TournamentSettingsService";
import { setRegistrationOpen, stopCheckin } from "../services/TournamentRegistrationAdminService";

// Routes de tournoi : garde (SEC-21) + contrôle tenant + validation Zod, puis appel du service (#182).
// La logique métier vit dans TournamentSettingsService, TournamentRegistrationAdminService et LifecycleService.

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

/** Membre Discord à l'origine de la requête et client du bot, transmis aux services. */
function actorOf(req: Request): TournamentActor {
  return {
    discordId: getCallerDiscordId(req),
    discordClient: req.app.locals.discordClient as Client | undefined,
  };
}

/** Premier problème Zod au format historique `champ: message`. */
function firstIssueMessage(issues: readonly { path: PropertyKey[]; message: string }[], fallback: string): string {
  const issue = issues[0];
  const field = issue?.path.map(String).join(".");
  const message = issue?.message ?? fallback;
  return field ? `${field}: ${message}` : message;
}

export const tournamentRouter = Router();

// SEC-21 : chaque route déclare sa garde (montage ouvert aux TO de tournoi) ; la création reste au niveau SERVER.
const tournamentScope = requireTournamentScope(tournamentFrom.param("id"));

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

    const parsed = CreateTournamentSchema.safeParse(rawBody);
    if (!parsed.success) {
      return res.status(400).json({ error: firstIssueMessage(parsed.error.issues, "Invalid tournament payload") });
    }

    const created = await createTournament(effectiveTenantId || authTenantId, parsed.data, actorOf(req));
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
      return res.status(400).json({ error: firstIssueMessage(parsed.error.issues, "Invalid settings payload") });
    }

    const updated = await updateTournamentSettings(tournamentId, authTenantId, parsed.data, {
      ...actorOf(req),
      access: req.adminCheck?.access,
    });
    res.json(updated);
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
    // `created_by` est NOT NULL : l'auteur (posé par tournamentScope) est exigé avant de supprimer l'ancien lien.
    const createdBy = req.adminCheck?.discordId;
    if (!authGuildId || !createdBy || !(await verifyTournamentOrganization(tournamentId, authGuildId))) {
      return res.status(403).json({ error: "Accès refusé : ce tournoi n'appartient pas à votre serveur." });
    }

    const token = randomBytes(32).toString("base64url");
    const { error: deleteError } = await supabase.from("tournament_invite_tokens").delete().eq("tournament_id", tournamentId);
    if (deleteError) throw deleteError;
    const { error } = await supabase.from("tournament_invite_tokens").insert({
      tournament_id: tournamentId,
      token_hash: createHash("sha256").update(token).digest("hex"),
      created_by: createdBy,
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

    await setRegistrationOpen(tournamentId, action);
    if (action === "close") {
      return res.json({ success: true, message: "Registrations closed.", integrationWarnings: [] });
    }

    // REG-08 : les inscriptions Web sont ouvertes ; l'annonce Discord n'est plus qu'un effet rejouable.
    const integrationWarnings = await emitForTenant("onRegistrationOpened", authGuildId, tournamentId, req);
    res.json({ success: true, message: "Registration action executed.", integrationWarnings });
  } catch (error: unknown) {
    sendServerError(res, error, `TournamentRouter.registrations ${req.params.id}`);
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

    res.json(await stopCheckin(tournamentId));
  } catch (error: unknown) {
    sendServerError(res, error, "TournamentRouter.stopCheckin");
  }
});
