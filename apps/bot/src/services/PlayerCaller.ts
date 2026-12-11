import type { Client } from "discord.js";

/** Appelant authentifié d'une route joueur Web et client Discord éventuel (`app.locals.discordClient`). */
export interface PlayerCaller {
  callerId: string;
  discordClient: Client | undefined;
}
