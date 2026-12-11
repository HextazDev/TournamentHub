import { z } from "zod";
import { DISCORD_SNOWFLAKE_REGEX } from "./helpers";

export const NullableSnowflake = z
  .union([z.string().regex(DISCORD_SNOWFLAKE_REGEX, "Identifiant Discord invalide"), z.literal(""), z.null()])
  .transform((value) => value || null);
