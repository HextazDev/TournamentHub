import type { DiscordClientLike } from "../services/MemberAccessService";

/** Client de repli quand le bot n'est pas connecté : tout serveur est introuvable (accès refusé, fail-closed). */
export const UNAVAILABLE_DISCORD_CLIENT: DiscordClientLike = {
  guilds: {
    fetch: () => Promise.reject(new Error("Unknown Guild")),
  },
};
