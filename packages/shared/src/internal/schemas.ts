import { z } from "zod";
import { DiscordSnowflakeSchema } from "../domain/discord";

export const NullableSnowflake = z
  .union([DiscordSnowflakeSchema, z.literal(""), z.null()])
  .transform((value) => value || null);

export const NullableDateInput = z
  .union([z.string(), z.null()])
  .transform((value) => (typeof value === "string" && value.trim().length > 0 ? value.trim() : null))
  .refine((value) => value === null || !Number.isNaN(Date.parse(value)), "Date invalide (format ISO attendu)");

export const NullablePlayerIdLabelInput = z
  .union([z.string(), z.null()])
  .transform((value) => (typeof value === "string" && value.trim().length > 0 ? value.trim() : null));
