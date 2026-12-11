import type { Client } from "discord.js";
import { Router, type Request, type Response } from "express";
import {
  AcceptInviteSchema,
  canPerform,
  CreateInviteSchema,
  CreateOrganizationSchema,
  DeleteOrganizationSchema,
  IntegrationProviderSchema,
  TransferOwnershipSchema,
  UpdateIntegrationSchema,
  UpdateOrganizationSchema,
  UpsertOrganizationMemberSchema,
  UpsertTournamentStaffSchema,
  type OrganizationAction,
} from "@hub/shared";
import { sendServerError } from "../utils/serverError";
import { resolveOrganization, verifyTournamentOrganization } from "../utils/tenant";
import { resolveMemberAccess } from "../services/MemberAccessService";
import { UNAVAILABLE_DISCORD_CLIENT } from "../utils/unavailableDiscordClient";
import { updateIntegration } from "../services/OrganizationIntegrationService";
import {
  acceptInvite,
  createInvite,
  createOrganization,
  deleteOrganization,
  getOrganizationDetails,
  listInvites,
  listTournamentStaff,
  removeMember,
  removeTournamentStaff,
  revokeInvite,
  transferOwnership,
  updateOrganization,
  upsertMember,
  upsertTournamentStaff,
} from "../services/OrganizationService";

// Routes d'organisation : identité + autorisation (`authorize`) + contrôle tenant + validation Zod, puis appel du service.
// La logique métier vit dans OrganizationService et OrganizationIntegrationService.

export const organizationRouter = Router();

/**
 * Identité de l'appelant. CLN-05 : la confiance en `x-discord-user-id` ne tient QUE parce que
 * `authMiddleware` exige le Bearer BOT_API_SECRET sur tout `/api` et que ce header est injecté
 * côté serveur par le proxy Next.js — jamais par le client. Ne jamais monter ces routes sans ce middleware.
 */
function getCallerId(req: Request): string | null {
  const fromCheck = req.adminCheck?.discordId;
  if (fromCheck) return fromCheck;
  const fromHeader = req.headers["x-discord-user-id"];
  return typeof fromHeader === "string" && fromHeader.length > 0 ? fromHeader : null;
}

const discordClientOf = (req: Request): Client | undefined => req.app?.locals?.discordClient as Client | undefined;

async function resolveCallerOrgAccess(req: Request, orgIdentifier: string) {
  const callerId = getCallerId(req);
  if (!callerId) return { ok: false as const, status: 401, code: "NOT_LOGGED_IN", error: "User identity required" };

  const org = await resolveOrganization(orgIdentifier);
  if (!org) return { ok: false as const, status: 404, code: "NO_RIGHTS", error: "Organization not found" };

  if (
    req.adminCheck &&
    (req.adminCheck.guildId === org.id ||
      req.adminCheck.guildId === org.slug ||
      req.adminCheck.guildId === org.discordGuildId)
  ) {
    return { ok: true as const, callerId, org, access: req.adminCheck.access };
  }

  const decision = await resolveMemberAccess(discordClientOf(req) ?? UNAVAILABLE_DISCORD_CLIENT, org.id, callerId);
  if (!decision.allowed) {
    return {
      ok: false as const,
      status: decision.code === "CHECK_FAILED" ? 503 : 403,
      code: decision.code,
      error: "Access denied",
    };
  }
  return { ok: true as const, callerId, org, access: decision.access };
}

/** Authentifie l'appelant et exige une action sur l'organisation ; répond lui-même en cas de refus. */
async function authorize(req: Request, res: Response, orgId: string, action: OrganizationAction, tournamentId?: string) {
  const auth = await resolveCallerOrgAccess(req, orgId);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error, code: auth.code });
    return null;
  }
  if (!canPerform(auth.access, action, tournamentId)) {
    const code = action === "MANAGE_TOURNAMENT_ROLES" ? "TOURNAMENT_ROLES_RESERVED" : "SERVER_SETTINGS_RESERVED";
    res.status(403).json({ error: "Action reserved to organization administrators", code });
    return null;
  }
  return auth;
}

// POST /api/organizations — Créer une organisation 100 % Web sans serveur Discord (SEC-27)
organizationRouter.post("/", async (req, res) => {
  try {
    const callerId = getCallerId(req);
    if (!callerId) {
      return res.status(401).json({ error: "User identity required", code: "NOT_LOGGED_IN" });
    }

    const parsed = CreateOrganizationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" });
    }
    return res.status(201).json(await createOrganization(callerId, parsed.data));
  } catch (error: unknown) {
    return sendServerError(res, error, "OrganizationRouter.create");
  }
});

// POST /api/organizations/invites/accept — Accepter une invitation à usage unique (RFC Q2.4)
organizationRouter.post("/invites/accept", async (req, res) => {
  try {
    const callerId = getCallerId(req);
    if (!callerId) {
      return res.status(401).json({ error: "User identity required", code: "NOT_LOGGED_IN" });
    }
    const parsed = AcceptInviteSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid invitation", code: "INVALID_INVITE" });
    }
    return res.status(200).json(await acceptInvite(callerId, parsed.data));
  } catch (error: unknown) {
    return sendServerError(res, error, "OrganizationRouter.acceptInvite");
  }
});

// GET /api/organizations/:orgId — Profil, membres et intégrations, réservés aux gestionnaires (SEC-04, SEC-19)
organizationRouter.get("/:orgId", async (req, res) => {
  try {
    const auth = await authorize(req, res, req.params.orgId, "MANAGE_ORG_SETTINGS");
    if (!auth) return undefined;
    return res.status(200).json(await getOrganizationDetails(auth));
  } catch (error: unknown) {
    return sendServerError(res, error, "OrganizationRouter.get");
  }
});

// PUT /api/organizations/:orgId — Modifier les paramètres de l'organisation
organizationRouter.put("/:orgId", async (req, res) => {
  try {
    const auth = await authorize(req, res, req.params.orgId, "MANAGE_ORG_SETTINGS");
    if (!auth) return undefined;

    const parsed = UpdateOrganizationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" });
    }
    return res.status(200).json(await updateOrganization(auth, parsed.data));
  } catch (error: unknown) {
    return sendServerError(res, error, "OrganizationRouter.update");
  }
});

// DELETE /api/organizations/:orgId — Suppression définitive, réservée au propriétaire (RFC Q2)
organizationRouter.delete("/:orgId", async (req, res) => {
  try {
    const auth = await authorize(req, res, req.params.orgId, "DELETE_ORGANIZATION");
    if (!auth) return undefined;

    const parsed = DeleteOrganizationSchema.safeParse(req.body);
    if (!parsed.success || parsed.data.confirm_slug !== auth.org.slug) {
      return res.status(400).json({ error: "Confirmation incorrecte.", code: "CONFIRMATION_MISMATCH" });
    }
    return res.status(200).json(await deleteOrganization(auth, discordClientOf(req)));
  } catch (error: unknown) {
    return sendServerError(res, error, "OrganizationRouter.delete");
  }
});

// POST /api/organizations/:orgId/transfer — Transfert de propriété atomique (RFC Q2.4)
organizationRouter.post("/:orgId/transfer", async (req, res) => {
  try {
    const auth = await authorize(req, res, req.params.orgId, "TRANSFER_OWNERSHIP");
    if (!auth) return undefined;

    const parsed = TransferOwnershipSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" });
    }
    return res.status(200).json(await transferOwnership(auth, parsed.data));
  } catch (error: unknown) {
    return sendServerError(res, error, "OrganizationRouter.transfer");
  }
});

// PUT /api/organizations/:orgId/members — Ajouter ou modifier un membre natif (SEC-27)
organizationRouter.put("/:orgId/members", async (req, res) => {
  try {
    const auth = await authorize(req, res, req.params.orgId, "MANAGE_ORG_MEMBERS");
    if (!auth) return undefined;

    const parsed = UpsertOrganizationMemberSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" });
    }
    return res.status(200).json(await upsertMember(auth, parsed.data));
  } catch (error: unknown) {
    return sendServerError(res, error, "OrganizationRouter.upsertMember");
  }
});

// DELETE /api/organizations/:orgId/members/:userId — Retirer un membre natif (SEC-27)
organizationRouter.delete("/:orgId/members/:userId", async (req, res) => {
  try {
    const auth = await authorize(req, res, req.params.orgId, "MANAGE_ORG_MEMBERS");
    if (!auth) return undefined;
    return res.status(200).json(await removeMember(auth, req.params.userId));
  } catch (error: unknown) {
    return sendServerError(res, error, "OrganizationRouter.deleteMember");
  }
});

// POST /api/organizations/:orgId/invites — Créer une invitation ; le jeton n'est renvoyé qu'ici (RFC 5.2)
organizationRouter.post("/:orgId/invites", async (req, res) => {
  try {
    const auth = await authorize(req, res, req.params.orgId, "MANAGE_ORG_MEMBERS");
    if (!auth) return undefined;

    const parsed = CreateInviteSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" });
    }
    return res.status(201).json(await createInvite(auth, parsed.data));
  } catch (error: unknown) {
    return sendServerError(res, error, "OrganizationRouter.createInvite");
  }
});

// GET /api/organizations/:orgId/invites — Invitations en attente, sans jeton ni hash
organizationRouter.get("/:orgId/invites", async (req, res) => {
  try {
    const auth = await authorize(req, res, req.params.orgId, "MANAGE_ORG_MEMBERS");
    if (!auth) return undefined;
    return res.status(200).json(await listInvites(auth));
  } catch (error: unknown) {
    return sendServerError(res, error, "OrganizationRouter.listInvites");
  }
});

// DELETE /api/organizations/:orgId/invites/:inviteId — Révoquer une invitation
organizationRouter.delete("/:orgId/invites/:inviteId", async (req, res) => {
  try {
    const auth = await authorize(req, res, req.params.orgId, "MANAGE_ORG_MEMBERS");
    if (!auth) return undefined;
    return res.status(200).json(await revokeInvite(auth, req.params.inviteId));
  } catch (error: unknown) {
    return sendServerError(res, error, "OrganizationRouter.revokeInvite");
  }
});

// GET /api/organizations/:orgId/tournaments/:tournamentId/staff — Staff d'un tournoi
organizationRouter.get("/:orgId/tournaments/:tournamentId/staff", async (req, res) => {
  try {
    const { tournamentId } = req.params;
    const auth = await authorize(req, res, req.params.orgId, "MANAGE_TOURNAMENT_ROLES", tournamentId);
    if (!auth) return undefined;
    if (!(await verifyTournamentOrganization(tournamentId, auth.org.id))) {
      return res.status(403).json({ error: "Ce tournoi n'appartient pas à cette organisation." });
    }
    return res.status(200).json(await listTournamentStaff(tournamentId));
  } catch (error: unknown) {
    return sendServerError(res, error, "OrganizationRouter.listTournamentStaff");
  }
});

// PUT /api/organizations/:orgId/tournaments/:tournamentId/staff — Attribuer un rôle staff de tournoi
organizationRouter.put("/:orgId/tournaments/:tournamentId/staff", async (req, res) => {
  try {
    const { tournamentId } = req.params;
    const auth = await authorize(req, res, req.params.orgId, "MANAGE_TOURNAMENT_ROLES", tournamentId);
    if (!auth) return undefined;
    if (!(await verifyTournamentOrganization(tournamentId, auth.org.id))) {
      return res.status(403).json({ error: "Ce tournoi n'appartient pas à cette organisation." });
    }

    const parsed = UpsertTournamentStaffSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" });
    }
    return res.status(200).json(await upsertTournamentStaff(auth, tournamentId, parsed.data));
  } catch (error: unknown) {
    return sendServerError(res, error, "OrganizationRouter.upsertTournamentStaff");
  }
});

// DELETE /api/organizations/:orgId/tournaments/:tournamentId/staff/:userId — Retirer un rôle staff
organizationRouter.delete("/:orgId/tournaments/:tournamentId/staff/:userId", async (req, res) => {
  try {
    const { tournamentId, userId } = req.params;
    const auth = await authorize(req, res, req.params.orgId, "MANAGE_TOURNAMENT_ROLES", tournamentId);
    if (!auth) return undefined;
    if (!(await verifyTournamentOrganization(tournamentId, auth.org.id))) {
      return res.status(403).json({ error: "Ce tournoi n'appartient pas à cette organisation." });
    }
    return res.status(200).json(await removeTournamentStaff(auth, tournamentId, userId));
  } catch (error: unknown) {
    return sendServerError(res, error, "OrganizationRouter.deleteTournamentStaff");
  }
});

// PUT /api/organizations/:orgId/integrations/:provider — Activer/configurer/désactiver une intégration (SEC-26/28/29)
organizationRouter.put("/:orgId/integrations/:provider", async (req, res) => {
  try {
    const auth = await authorize(req, res, req.params.orgId, "MANAGE_INTEGRATIONS");
    if (!auth) return undefined;

    const providerParse = IntegrationProviderSchema.safeParse(req.params.provider);
    if (!providerParse.success) {
      return res.status(400).json({ error: "Unknown integration provider" });
    }
    const provider = providerParse.data;

    const parsed = UpdateIntegrationSchema.safeParse({ ...req.body, provider });
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" });
    }
    return res.status(200).json(await updateIntegration(auth, provider, parsed.data, discordClientOf(req)));
  } catch (error: unknown) {
    return sendServerError(res, error, "OrganizationRouter.updateIntegration");
  }
});
