import type { Request } from "express";

/**
 * Identité Discord de l'appelant, lue au même endroit pour tous les routeurs.
 * CLN-05 : la confiance en `x-discord-user-id` ne tient QUE parce que `authMiddleware` exige le Bearer
 * BOT_API_SECRET sur tout `/api` et que ce header est injecté côté serveur par le proxy Next.js, jamais par
 * le client. Ne jamais monter de route qui l'utilise sans ce middleware.
 * Un header vide ou répété (tableau) n'est pas une identité : `null`.
 */
export function getCallerDiscordId(req: Request): string | null {
  const fromHeader = req.headers["x-discord-user-id"];
  if (typeof fromHeader === "string" && fromHeader.length > 0) return fromHeader;
  return req.adminCheck?.discordId || null;
}
