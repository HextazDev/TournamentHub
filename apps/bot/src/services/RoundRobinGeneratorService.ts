import {
  RegeneratedGroupRowsSchema,
  SeededPhaseTeamRowsSchema,
  STANDINGS_RECALC_FAILED,
  type SeededPhaseTeamRow,
} from "@hub/shared";
import { supabase } from "../lib/supabase";
import { DomainError } from "../utils/serverError";
import { logger } from "../utils/logger";
import { parseRpcResult } from "../utils/rpcResult";
import { LeaderboardService } from "./LeaderboardService";

export type RoundRobinGroupSpec = {
  index: number;
  name: string;
  team_ids: string[];
};

export type RoundRobinMatchSpec = {
  group_index: number;
  team1_id: string;
  team2_id: string | null;
  round_number: number;
  match_number: number;
  status: "PENDING" | "COMPLETED";
  team1_score: number;
  team2_score: number;
};

/**
 * Plan pur (sans I/O) : répartition serpentin (RR-03) et calendrier Berger avec slots BYE (RR-02).
 */
export function buildRoundRobinPlan(
  teams: readonly SeededPhaseTeamRow[],
  groupCount: number,
): { groups: RoundRobinGroupSpec[]; matches: RoundRobinMatchSpec[] } {
  const groups: RoundRobinGroupSpec[] = Array.from({ length: groupCount }, (_, idx) => ({
    index: idx + 1,
    name: `Groupe ${idx + 1}`,
    team_ids: [],
  }));

  // Snake seeding distribution (RR-03)
  let currentGroup = 0;
  let direction = 1;
  for (const team of teams) {
    groups[currentGroup]?.team_ids.push(team.team_id);
    currentGroup += direction;
    if (currentGroup >= groupCount) {
      currentGroup = groupCount - 1;
      direction = -1;
    } else if (currentGroup < 0) {
      currentGroup = 0;
      direction = 1;
    }
  }

  const matches: RoundRobinMatchSpec[] = [];
  let matchCounter = 1;

  for (const group of groups) {
    const teamIds: string[] = [...group.team_ids];
    if (teamIds.length < 2) continue;

    if (teamIds.length % 2 !== 0) {
      teamIds.push("BYE");
    }

    const totalRounds = teamIds.length - 1;
    const matchesPerRound = teamIds.length / 2;

    for (let r = 1; r <= totalRounds; r++) {
      for (let i = 0; i < matchesPerRound; i++) {
        let t1 = teamIds[i];
        let t2 = teamIds[teamIds.length - 1 - i];
        if (!t1 || !t2) continue;

        // Alternance domicile / extérieur de Berger : le match du pivot alterne à chaque ronde
        if (r % 2 === 0 && i === 0) {
          [t1, t2] = [t2, t1];
        }

        if (t1 === "BYE" && t2 === "BYE") continue;

        const isByeMatch = t1 === "BYE" || t2 === "BYE";
        const realTeam1 = t1 === "BYE" ? t2 : t1;
        const realTeam2 = isByeMatch ? null : t2;

        matches.push({
          group_index: group.index,
          team1_id: realTeam1,
          team2_id: realTeam2,
          round_number: r,
          match_number: matchCounter++,
          // BYE matches are COMPLETED so the leaderboard counts them as wins (RR-02)
          status: isByeMatch ? "COMPLETED" : "PENDING",
          team1_score: isByeMatch ? 1 : 0,
          team2_score: 0,
        });
      }
      // Rotate: keep first fixed, move last to index 1
      const lastTeam = teamIds.pop();
      if (lastTeam !== undefined) {
        teamIds.splice(1, 0, lastTeam);
      }
    }
  }

  return { groups, matches };
}

export class RoundRobinGeneratorService {
  static async generateGroups(phaseId: string, groupCount: number = 1) {
    if (!Number.isInteger(groupCount) || groupCount < 1) {
      throw new DomainError(400, "Group count must be a positive integer.");
    }

    const { data: seededRows, error: seedError } = await supabase
      .from("phase_teams")
      .select("team_id, seed")
      .eq("phase_id", phaseId)
      .order("seed", { ascending: true });

    if (seedError) throw seedError;
    const teams = parseRpcResult(SeededPhaseTeamRowsSchema, seededRows ?? [], "phase_teams");

    // RR-01 : valider toutes les préconditions AVANT toute mutation en base
    if (teams.length < groupCount) {
      throw new DomainError(
        400,
        `Cannot create ${groupCount} groups with only ${teams.length} teams. Reduce the number of groups or add more teams.`,
      );
    }

    const { groups, matches } = buildRoundRobinPlan(teams, groupCount);

    const { data: createdGroups, error: rpcError } = await supabase.rpc("regenerate_round_robin_groups", {
      p_phase_id: phaseId,
      p_groups: groups,
      p_matches: matches,
    });

    if (rpcError) {
      if (rpcError.code === "P0001" || rpcError.code === "22023") {
        throw new DomainError(400, rpcError.message);
      }
      logger.error(`[RoundRobinGeneratorService] Échec RPC regenerate_round_robin_groups pour phase ${phaseId}:`, rpcError);
      throw rpcError;
    }

    const teamCountByIndex = new Map<number, number>(groups.map((g) => [g.index, g.team_ids.length]));
    const regenerated = parseRpcResult(RegeneratedGroupRowsSchema, createdGroups, "regenerate_round_robin_groups");

    // Recalculate standings for all groups (handles BYE wins)
    for (const g of regenerated) {
      if ((teamCountByIndex.get(g.group_index) ?? 0) >= 2) {
        // LB-10 (#191) : erreur complète déjà journalisée par LeaderboardService ; les groupes restent créés.
        if ((await LeaderboardService.calculateGroupStandings(g.group_id)) === STANDINGS_RECALC_FAILED) {
          logger.warn(`[RoundRobinGeneratorService] Groupe ${g.group_id} créé mais classement non recalculé.`);
        }
      }
    }
  }
}
