import { resolveOrganization } from "./tenant";

/** DISC-19 (#142) : bloque toute mention implicite (@everyone, @here, rôles, utilisateurs) sur les annonces Discord. */
export const NO_DISCORD_MENTIONS = { parse: [] as [] };

/** Limites API Discord (évite les rejets HTTP 400 / 50035 sur les embeds et rappels). */
export const DISCORD_EMBED_DESCRIPTION_MAX_LENGTH = 4096;
export const DISCORD_EMBED_TITLE_MAX_LENGTH = 256;
export const DISCORD_MESSAGE_MAX_LENGTH = 2000;
export const DISCORD_ALLOWED_MENTIONS_USERS_MAX = 100;

/** Construit l'URL publique du tournoi pour la variable `{url}` des templates (vide si `FRONTEND_URL` absent). */
export async function resolveTournamentPublicUrl(
  organizationId: string | null | undefined,
  tournamentId: string,
): Promise<string> {
  const baseUrl = process.env.FRONTEND_URL?.trim().replace(/\/+$/, "");
  if (!baseUrl || !organizationId) return "";
  try {
    const org = await resolveOrganization(organizationId);
    if (!org?.slug) return "";
    return `${baseUrl}/${org.slug}/tournaments/${tournamentId}`;
  } catch {
    return "";
  }
}
