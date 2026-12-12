import { z } from "zod";
import type { DiscordOption } from "@/components/admin/DiscordOptionSelect";

/**
 * Lecture des réponses JSON du bot côté back-office : le corps reçu est `unknown`, validé ici une seule fois
 * plutôt que casté (`res.json() as X`) puis vérifié champ par champ dans les composants.
 */

const DiscordOptionSchema = z.object({ id: z.string().min(1), name: z.string() });

/** Salons ou rôles Discord : les entrées mal formées sont ignorées, un corps qui n'est pas une liste donne `[]`. */
export function readDiscordOptions(body: unknown): DiscordOption[] {
  if (!Array.isArray(body)) return [];
  return body.flatMap((entry) => {
    const parsed = DiscordOptionSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

const OrganizationSettingsSchema = z.object({
  language: z.string().nullish(),
  invite_url: z.string().nullish(),
  public_contact_url: z.string().nullish(),
  discordEnabled: z.boolean().nullish(),
  discordGuildId: z.string().nullish(),
  discordConfig: z.record(z.string(), z.unknown()).nullish(),
});

export type OrganizationSettingsResponse = z.infer<typeof OrganizationSettingsSchema>;

/** Paramètres d'une organisation (`GET /api/organizations/:id`) ; `null` si le corps n'a pas la forme attendue. */
export function readOrganizationSettings(body: unknown): OrganizationSettingsResponse | null {
  const parsed = OrganizationSettingsSchema.safeParse(body);
  return parsed.success ? parsed.data : null;
}

const AdvanceResponseSchema = z.object({
  advancedCount: z.number().int().nonnegative().optional().catch(undefined),
  nextRoundGenerated: z.boolean().optional().catch(undefined),
  nextRound: z.number().int().positive().optional().catch(undefined),
});

export type AdvanceResponse = z.infer<typeof AdvanceResponseSchema>;

/** Résultat de `POST /api/phases/:id/advance` ; un corps illisible équivaut à « rien à avancer ». */
export function readAdvanceResponse(body: unknown): AdvanceResponse {
  const parsed = AdvanceResponseSchema.safeParse(body);
  return parsed.success ? parsed.data : {};
}
