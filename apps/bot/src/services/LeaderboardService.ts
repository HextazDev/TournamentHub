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

// Mutex map: prevents concurrent calculations for the same group (LB-01)
const groupLocks: Map<string, Promise<StandingsOutcome>> = new Map();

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
  public static async calculateGroupStandings(groupId: string): Promise<StandingsOutcome> {
    // Wait for an in-progress calculation for this group, if one exists, then re-run
    // to pick up the changes that occurred during the lock.
    const existingLock = groupLocks.get(groupId);
    if (existingLock) await existingLock;

    const lockPromise = this.runSafely(`group ${groupId}`, () => this.doCalculateGroupStandings(groupId));
    groupLocks.set(groupId, lockPromise);

    try {
      return await lockPromise;
    } finally {
      // LB-01 : ne libérer que notre propre verrou (un appel arrivé entre-temps a pu poser le sien).
      if (groupLocks.get(groupId) === lockPromise) groupLocks.delete(groupId);
    }
  }

  /**
   * Recalculates stats for all teams in a specific SWISS phase and updates the phase_teams table.
   * Le barème vient de `phase.settings`, BYE compris (SWS-05).
   */
  public static async calculateSwissStandings(phaseId: string): Promise<StandingsOutcome> {
    return this.runSafely(`Swiss phase ${phaseId}`, () => this.doCalculateSwissStandings(phaseId));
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
    if (!group) {
      logger.warn(`[LeaderboardService] Group ${groupId} not found: no standings to update.`);
      return;
    }

    const points = await this.loadPhasePoints(group.phase_id);
    if (!points) return;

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
    if (!points) return;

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
   * Barème de la phase ; `null` si la phase n'existe pas. Une lecture en erreur lève (LB-10) ;
   * un JSON malformé retombe sur le défaut (LB-02).
   */
  private static async loadPhasePoints(phaseId: string): Promise<GroupPoints | null> {
    const { data: phase, error } = await supabase
      .from("phases")
      .select("settings")
      .eq("id", phaseId)
      .maybeSingle();
    if (error) throw error;
    if (!phase) {
      logger.warn(`[LeaderboardService] Phase ${phaseId} not found: no standings to update.`);
      return null;
    }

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
