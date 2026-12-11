import { z } from "zod";

/**
 * Contrats des retours de RPC et lectures consommés par `apps/bot` (#157).
 * Validés une seule fois à la frontière Supabase : une dérive de signature SQL échoue bruyamment
 * au lieu d'être masquée par des casts ou des replis `?? 0`.
 */

export const SeededPhaseTeamRowSchema = z.object({
  team_id: z.string().min(1),
  seed: z.number().int().nullable(),
});
export type SeededPhaseTeamRow = z.infer<typeof SeededPhaseTeamRowSchema>;
export const SeededPhaseTeamRowsSchema = z.array(SeededPhaseTeamRowSchema);

/** Ligne renvoyée par `regenerate_round_robin_groups` (RR-01). */
export const RegeneratedGroupRowSchema = z.object({
  group_id: z.string().min(1),
  group_name: z.string().min(1),
  group_index: z.number().int().positive(),
});
export type RegeneratedGroupRow = z.infer<typeof RegeneratedGroupRowSchema>;
export const RegeneratedGroupRowsSchema = z.array(RegeneratedGroupRowSchema);

/** Équipe unique renvoyée par `create_team_with_members` (REG-06). */
export const CreatedTeamRowSchema = z.object({
  id: z.string().min(1),
  tournament_id: z.string().min(1),
  name: z.string().min(1),
  captain_discord_id: z.string().min(1),
});
export type CreatedTeamRow = z.infer<typeof CreatedTeamRowSchema>;
export const CreateTeamWithMembersResultSchema = z
  .tuple([CreatedTeamRowSchema])
  .transform(([team]) => team);

/** Bilan unique renvoyé par `purge_absent_teams` (AUTO-03 / LCH-04). */
export const PurgeAbsentTeamsRowSchema = z.object({
  purged_count: z.number().int().nonnegative(),
  skipped_placed_count: z.number().int().nonnegative(),
});
export type PurgeAbsentTeamsRow = z.infer<typeof PurgeAbsentTeamsRowSchema>;
export const PurgeAbsentTeamsResultSchema = z
  .tuple([PurgeAbsentTeamsRowSchema])
  .transform(([row]) => row);

/** Erreur SQL levée par `create_team_with_members` quand les inscriptions sont fermées (REG-06 / AUTO-02). */
export const REGISTRATION_CLOSED_SQL_MESSAGE = "REGISTRATION_CLOSED";
