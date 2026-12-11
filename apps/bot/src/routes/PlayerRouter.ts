import type { Client } from "discord.js";
import { Router, type Request, type Response } from "express";
import { WebRegisterTeamSchema, WebReportScoreSchema, WebUpdateRosterSchema } from "@hub/shared";
import { sendServerError } from "../utils/serverError";
import { checkInTeam } from "../services/PlayerCheckinService";
import { contestScore, reportScore } from "../services/PlayerMatchService";
import { registerTeam, unregisterTeam, updateRoster } from "../services/PlayerRegistrationService";
import type { PlayerCaller } from "../services/PlayerCaller";

// Routes joueur Web (capitaines / staff) : identité de l'appelant + validation Zod + appel du service + réponse HTTP.
// La logique métier vit dans PlayerRegistrationService, PlayerCheckinService et PlayerMatchService.

export const playerRouter = Router();

/**
 * Identité de l'appelant. CLN-05 : la confiance en `x-discord-user-id` ne tient QUE parce que
 * `authMiddleware` exige le Bearer BOT_API_SECRET sur tout `/api` et que ce header est injecté
 * côté serveur par le proxy Next.js — jamais par le client. Ne jamais monter ces routes sans ce middleware.
 */
function getCallerId(req: Request): string | null {
  const fromHeader = req.headers["x-discord-user-id"];
  if (typeof fromHeader === "string" && fromHeader.length > 0) return fromHeader;
  return req.adminCheck?.discordId ?? null;
}

/** Appelant authentifié, ou réponse 401 envoyée et `null`. */
function requireCaller(req: Request, res: Response): PlayerCaller | null {
  const callerId = getCallerId(req);
  if (!callerId) {
    res.status(401).json({ error: "User identity required", code: "NOT_LOGGED_IN" });
    return null;
  }
  return { callerId, discordClient: req.app?.locals?.discordClient as Client | undefined };
}

// POST /api/player/tournaments/:tournamentId/register — Inscription autonome d'une équipe sur le Web (INT-02)
playerRouter.post("/tournaments/:tournamentId/register", async (req, res) => {
  try {
    const caller = requireCaller(req, res);
    if (!caller) return;
    const parsed = WebRegisterTeamSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" });
    }
    return res.status(201).json(await registerTeam(caller, req.params.tournamentId, parsed.data));
  } catch (error: unknown) {
    return sendServerError(res, error, "PlayerRouter.registerTeam");
  }
});

// PUT /api/player/tournaments/:tournamentId/register — Édition atomique du roster par le capitaine avant lancement (REG-12 / SEC-30)
playerRouter.put("/tournaments/:tournamentId/register", async (req, res) => {
  try {
    const caller = requireCaller(req, res);
    if (!caller) return;
    const parsed = WebUpdateRosterSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" });
    }
    return res.status(200).json(await updateRoster(caller, req.params.tournamentId, parsed.data));
  } catch (error: unknown) {
    return sendServerError(res, error, "PlayerRouter.updateRoster");
  }
});

// DELETE /api/player/tournaments/:tournamentId/register — Désinscription par le capitaine (INT-02)
playerRouter.delete("/tournaments/:tournamentId/register", async (req, res) => {
  try {
    const caller = requireCaller(req, res);
    if (!caller) return;
    return res.status(200).json(await unregisterTeam(caller, req.params.tournamentId));
  } catch (error: unknown) {
    return sendServerError(res, error, "PlayerRouter.unregisterTeam");
  }
});

// POST /api/player/tournaments/:tournamentId/checkin — Check-in autonome par le capitaine sur le Web (SEC-30 / INT-02)
playerRouter.post("/tournaments/:tournamentId/checkin", async (req, res) => {
  try {
    const caller = requireCaller(req, res);
    if (!caller) return;
    return res.status(200).json(await checkInTeam(caller, req.params.tournamentId));
  } catch (error: unknown) {
    return sendServerError(res, error, "PlayerRouter.checkin");
  }
});

// POST /api/player/matches/:matchId/report-score — Saisie de score Web par un capitaine ou un arbitre (SEC-30 / INT-02)
playerRouter.post("/matches/:matchId/report-score", async (req, res) => {
  try {
    const caller = requireCaller(req, res);
    if (!caller) return;
    const parsed = WebReportScoreSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" });
    }
    return res.status(200).json(await reportScore(caller, req.params.matchId, parsed.data));
  } catch (error: unknown) {
    return sendServerError(res, error, "PlayerRouter.reportScore");
  }
});

// POST /api/player/matches/:matchId/contest-score — Le capitaine adverse conteste le score déclaré (SCR-12)
playerRouter.post("/matches/:matchId/contest-score", async (req, res) => {
  try {
    const caller = requireCaller(req, res);
    if (!caller) return;
    return res.status(200).json(await contestScore(caller, req.params.matchId));
  } catch (error: unknown) {
    return sendServerError(res, error, "PlayerRouter.contestScore");
  }
});
