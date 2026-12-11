import { z } from "zod";
import { MAX_PHASE_SEEDS, type PhaseType } from "../domain/constants";
import { GroupPointValueSchema } from "../domain/standings";

/**
 * Réglages d'une phase (`phases.settings`, jsonb). Les clés connues sont typées ;
 * les autres sont conservées telles quelles (`GroupPointsSettingsSchema` est en passthrough).
 */
export interface PhaseSettings {
  swiss_rounds_count?: number | null;
  bracket_reset?: boolean;
  third_place_match?: boolean;
  points_win?: number;
  points_draw?: number;
  points_loss?: number;
  points_forfeit?: number;
  [key: string]: unknown;
}

export interface Phase {
  id: string;
  tournament_id: string;
  name: string;
  phase_order: number;
  format: PhaseType;
  max_groups?: number | null;
  allow_asymmetric_groups?: boolean;
  bracket_size?: number;
  settings?: PhaseSettings | null;
  discord_channel_id?: string | null;
  created_at: string;
  updated_at: string;
}

// ─── Placement d'une phase (PUT /api/phases/:id/seeding) ─────────────────────

const PhaseSeedSchema = z.object({
  team_id: z.string().uuid(),
  // Seed négatif = départ en bracket perdant (double élimination) ; 0 n'est pas un emplacement.
  seed: z.number().int().min(-MAX_PHASE_SEEDS).max(MAX_PHASE_SEEDS).refine((seed) => seed !== 0, "Seed invalide"),
});

/**
 * Corps de `PUT /api/phases/:id/seeding` (PH-02). Tableau vide ➜ la phase est vidée.
 * Une équipe n'occupe qu'un emplacement et un emplacement (|seed|, `3` et `-3` compris) n'a qu'une équipe.
 * Les clés inconnues (`guildId`) sont retirées.
 */
export const PhaseSeedingSchema = z.object({
  participants: z
    .array(PhaseSeedSchema)
    .max(MAX_PHASE_SEEDS)
    .refine((list) => new Set(list.map((p) => p.team_id)).size === list.length, "Équipe placée plusieurs fois")
    .refine((list) => new Set(list.map((p) => Math.abs(p.seed))).size === list.length, "Emplacement attribué plusieurs fois"),
});
export type PhaseSeedingInput = z.infer<typeof PhaseSeedingSchema>;

/**
 * Validation à l'écriture de `phase.settings` : les clés de points présentes doivent être valides,
 * les autres clés (bracket_reset, swiss_rounds_count…) sont conservées telles quelles.
 */
export const GroupPointsSettingsSchema = z
  .object({
    points_win: GroupPointValueSchema.optional(),
    points_draw: GroupPointValueSchema.optional(),
    points_loss: GroupPointValueSchema.optional(),
    points_forfeit: GroupPointValueSchema.optional(),
  })
  .passthrough();
