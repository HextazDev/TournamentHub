import { resolveOrganization } from "./tenant";

/** DISC-19 (#142) : bloque toute mention implicite (@everyone, @here, rôles, utilisateurs) sur les annonces Discord. */
export const NO_DISCORD_MENTIONS = { parse: [] as [] };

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
