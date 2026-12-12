import {
  STANDINGS_MATCH_STATUSES,
  STANDINGS_RECALC_FAILED,
  STANDINGS_UPDATED,
  computeStandings,
  resolveGroupPoints,
  type GroupPoints,
  type StandingsMatch,
  type StandingsOutcome,
} from "@hub/shared";
import { supabase } from "../lib/supabase";
import { toJson } from "../lib/json";
import { logger } from "../utils/logger";

// LB-01 / LB-10 : file de recalculs par clé (`group:<id>`, `phase:<id>`). Chaque recalcul attend la fin du
// précédent avant de lire : un calcul lent ne peut plus écrire après un calcul plus récent.
const standingsQueues: Map<string, Promise<StandingsOutcome>> = new Map();

interface PhaseTeamRow {
  team_id: string;
  phase_id: string;
}

const STANDINGS_MATCH_COLUMNS = "team1_id, team2_id, team1_score, team2_score, status";

/**
 * LB-10 (#191) : recalcul fail-closed. Toute lecture en erreur interrompt le calcul AVANT écriture (l'ancien
 * classement est conservé, jamais remis à zéro) et l'écriture passe par la RPC `update_phase_standings`
 * (tout ou rien). Les méthodes publiques ne lèvent pas : elles renvoient `STANDINGS_RECALC_FAILED`, l'erreur
 * complète étant journalisée, pour que chaque point d'entrée avertisse l'utilisateur sans masquer le score enregistré.
 */
export class LeaderboardService {
  /**
   * Recalculates stats for all teams in a specific group and updates the phase_teams table.
   * Uses a per-group mutex to prevent concurrent calculations from overwriting each other.
   */
  /**
   * Recalculates stats for all teams in a specific group and updates the phase_teams table.
   * Les recalculs d'un même groupe sont exécutés l'un après l'autre (LB-01).
   */
  public static async calculateGroupStandings(groupId: string): Promise<StandingsOutcome> {
    return this.enqueue(`group:${groupId}`, () => this.runSafely(`group ${groupId}`, () => this.doCalculateGroupStandings(groupId)));
  }

  /**
   * Recalculates stats for all teams in a specific SWISS phase and updates the phase_teams table.
   * Le barème vient de `phase.settings`, BYE compris (SWS-05). Recalculs d'une même phase sérialisés (LB-10).
   */
  public static async calculateSwissStandings(phaseId: string): Promise<StandingsOutcome> {
    return this.enqueue(`phase:${phaseId}`, () => this.runSafely(`Swiss phase ${phaseId}`, () => this.doCalculateSwissStandings(phaseId)));
  }

  /** `run` ne rejette jamais (`runSafely`) : un recalcul en échec ne casse pas la file. */
  private static async enqueue(key: string, run: () => Promise<StandingsOutcome>): Promise<StandingsOutcome> {
    const previous = standingsQueues.get(key);
    const current = previous ? previous.then(run) : run();
    standingsQueues.set(key, current);
    try {
      return await current;
    } finally {
      // Ne libérer la clé que si aucun recalcul n'a été mis en file derrière nous.
      if (standingsQueues.get(key) === current) standingsQueues.delete(key);
    }
  }

  private static async runSafely(scope: string, calculate: () => Promise<void>): Promise<StandingsOutcome> {
    try {
      await calculate();
      return STANDINGS_UPDATED;
    } catch (error: unknown) {
      logger.error(`[LeaderboardService] Standings recalculation failed for ${scope}; previous standings kept:`, error);
      return STANDINGS_RECALC_FAILED;
    }
  }

  private static async doCalculateGroupStandings(groupId: string): Promise<void> {
    const { data: group, error: groupError } = await supabase
      .from("groups")
      .select("phase_id")
      .eq("id", groupId)
      .maybeSingle();
    if (groupError) throw groupError;
    if (!group) throw new Error(`Group ${groupId} not found: standings not recalculated`);

    const points = await this.loadPhasePoints(group.phase_id);

    const { data: groupTeams, error: teamsError } = await supabase
      .from("phase_teams")
      .select("team_id, phase_id")
      .eq("group_id", groupId);
    if (teamsError) throw teamsError;
    if (groupTeams.length === 0) return;

    // COMPLETED, FF (forfait exclusif, LB-05) et BYE : même calcul que le web (LB-06)
    const { data: matches, error: matchesError } = await supabase
      .from("matches")
      .select(STANDINGS_MATCH_COLUMNS)
      .eq("group_id", groupId)
      .in("status", [...STANDINGS_MATCH_STATUSES]);
    if (matchesError) throw matchesError;

    await this.persistStandings(group.phase_id, groupTeams, matches, points);
    logger.info(`[LeaderboardService] Successfully updated standings for group ${groupId}`);
  }

  private static async doCalculateSwissStandings(phaseId: string): Promise<void> {
    const points = await this.loadPhasePoints(phaseId);

    const { data: phaseTeams, error: teamsError } = await supabase
      .from("phase_teams")
      .select("team_id, phase_id")
      .eq("phase_id", phaseId);
    if (teamsError) throw teamsError;
    if (phaseTeams.length === 0) return;

    const { data: matches, error: matchesError } = await supabase
      .from("matches")
      .select(STANDINGS_MATCH_COLUMNS)
      .eq("phase_id", phaseId)
      .in("status", [...STANDINGS_MATCH_STATUSES]);
    if (matchesError) throw matchesError;

    await this.persistStandings(phaseId, phaseTeams, matches, points);
    logger.info(`[LeaderboardService] Successfully updated Swiss standings for phase ${phaseId}`);
  }

  /**
   * Barème de la phase. Une phase introuvable ou une lecture en erreur lève (LB-10) ;
   * un JSON malformé retombe sur le défaut (LB-02).
   */
  private static async loadPhasePoints(phaseId: string): Promise<GroupPoints> {
    const { data: phase, error } = await supabase
      .from("phases")
      .select("settings")
      .eq("id", phaseId)
      .maybeSingle();
    if (error) throw error;
    if (!phase) throw new Error(`Phase ${phaseId} not found: standings not recalculated`);

    let rawSettings: unknown = phase.settings;
    if (typeof rawSettings === "string") {
      try {
        rawSettings = JSON.parse(rawSettings);
      } catch (parseError) {
        logger.error(`[LeaderboardService] Malformed settings JSON for phase ${phaseId}, using defaults.`, parseError);
        rawSettings = null;
      }
    }
    return resolveGroupPoints(rawSettings);
  }

  /** LB-10 : écriture tout ou rien via la RPC `update_phase_standings` (cloisonnée aux équipes de la phase). */
  private static async persistStandings(
    phaseId: string,
    phaseTeams: readonly PhaseTeamRow[],
    matches: readonly StandingsMatch[],
    points: GroupPoints,
  ): Promise<void> {
    const standings = computeStandings(phaseTeams.map((t) => t.team_id), matches, points);
    const rows = phaseTeams.flatMap((t) => {
      const stats = standings.get(t.team_id);
      return stats ? [{ team_id: t.team_id, ...stats }] : [];
    });

    const { error } = await supabase.rpc("update_phase_standings", {
      p_phase_id: phaseId,
      p_standings: toJson(rows),
    });
    if (error) throw error;
  }
}
