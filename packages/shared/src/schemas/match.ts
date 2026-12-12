import { z } from "zod";
import { BRACKET_PROGRESSION_FAILED, STANDINGS_RECALC_FAILED } from "../domain/constants";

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

/**
 * SCR-07 (#179) : partie de la réponse d'une mutation de score (`force-score`, `report-score`) lue par le web.
 * `progressionWarning` n'est présent que si le score est enregistré mais que la progression du bracket a échoué.
 * LB-10 (#191) : `standingsWarning` n'est présent que si le score est enregistré mais que le recalcul du classement de poule a échoué.
 */
export const ScoreMutationResponseSchema = z.object({
  progressionWarning: z.literal(BRACKET_PROGRESSION_FAILED).optional(),
  standingsWarning: z.literal(STANDINGS_RECALC_FAILED).optional(),
});
export type ScoreMutationResponse = z.infer<typeof ScoreMutationResponseSchema>;

// Chaque avertissement est lu seul : une valeur inattendue sur l'un ne masque jamais l'autre.
const ProgressionWarningSchema = ScoreMutationResponseSchema.pick({ progressionWarning: true });
const StandingsWarningSchema = ScoreMutationResponseSchema.pick({ standingsWarning: true });

/** Vrai si la réponse (JSON brut) signale un échec de progression ; une réponse illisible n'en signale pas, le score étant déjà accepté. */
export function hasProgressionWarning(payload: unknown): boolean {
  const parsed = ProgressionWarningSchema.safeParse(payload);
  return parsed.success && parsed.data.progressionWarning === BRACKET_PROGRESSION_FAILED;
}

/** Vrai si la réponse (JSON brut) signale un échec du recalcul du classement (LB-10) ; une réponse illisible n'en signale pas. */
export function hasStandingsWarning(payload: unknown): boolean {
  const parsed = StandingsWarningSchema.safeParse(payload);
  return parsed.success && parsed.data.standingsWarning === STANDINGS_RECALC_FAILED;
}
