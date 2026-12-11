import { z } from "zod";

export interface Match {
  id: string;
  phase_id: string;
  team1_id?: string | null;
  team2_id?: string | null;
  team1_score: number;
  team2_score: number;
  status: string;
  round_number?: number;
  match_number?: number;
  group_id?: string | null;
  next_match_winner_id?: string | null;
  next_match_loser_id?: string | null;
  created_at: string;
  updated_at: string;
}

/** Déclaration de score Web par le capitaine d'une équipe participante ou un membre du staff (SEC-30 / INT-02). */
export const WebReportScoreSchema = z.object({
  team1_score: z.number().int().min(0).max(99),
  team2_score: z.number().int().min(0).max(99),
});
export type WebReportScoreInput = z.infer<typeof WebReportScoreSchema>;

export const ReportScoreSchema = z.object({
  match_id: z.string().uuid(),
  team1_score: z.number().min(0),
  team2_score: z.number().min(0),
  reported_by_team_id: z.string().optional(),
});

/** Bornes d'un score saisi (alignées sur `isValidScore` côté Discord et la contrainte SQL `>= 0`). */
const MATCH_SCORE_MAX = 99;
const MatchScoreSchema = z.number().int().min(0).max(MATCH_SCORE_MAX);

/** Statuts qu'un TO peut imposer via un score forcé : résultat ordinaire ou forfait (SCR-10). */
export const FORCE_SCORE_STATUSES = ["COMPLETED", "FF"] as const;

/** Corps de `PUT /api/matches/:id/force-score` (back-office). Les clés inconnues (`guildId`) sont retirées. */
export const ForceScoreSchema = z.object({
  team1_score: MatchScoreSchema,
  team2_score: MatchScoreSchema,
  status: z.enum(FORCE_SCORE_STATUSES),
});
export type ForceScoreInput = z.infer<typeof ForceScoreSchema>;
