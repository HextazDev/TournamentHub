import type { PhaseCompletionMatch, PhaseType, StandingsMatch } from "@hub/shared";

/**
 * Modèles de lecture du web : lignes Supabase telles que les pages les chargent (colonnes nullables
 * comprises), enrichies des jointures (`team1`, `team2`, `phase`, `teams`, `team_members`).
 * Ils s'appuient sur les contrats partagés (`StandingsMatch`, `PhaseCompletionMatch`) pour rester
 * compatibles avec les calculs de `@hub/shared` (classement, avancement de phase).
 */

/** Équipe jointe à une autre ligne (`team1:team1_id(*)`, `teams(id, name)`…). */
export interface TeamRef {
  id?: string;
  name: string;
  logo_url?: string | null;
}

/** Phase jointe à un match (`phase:phase_id(name, phase_order, format)`). */
export interface MatchPhaseRef {
  name: string;
  phase_order: number;
  format?: PhaseType;
}

/** Ligne `matches`. */
export interface MatchRow extends StandingsMatch, PhaseCompletionMatch {
  id: string;
  phase_id: string;
  group_id: string | null;
  round_number: number | null;
  match_number: number | null;
  next_match_winner_id?: string | null;
  next_match_loser_id?: string | null;
  reported_by_team_id?: string | null;
  created_at: string | null;
  updated_at: string | null;
}

/** Match enrichi de ses équipes (et éventuellement de sa phase). */
export interface MatchWithTeams extends MatchRow {
  team1?: TeamRef | null;
  team2?: TeamRef | null;
  phase?: MatchPhaseRef | null;
}

/** Ligne `phase_teams` (classement persisté d'une équipe dans une phase) jointe à son équipe. */
export interface PhaseTeamRow {
  phase_id: string;
  team_id: string;
  group_id: string | null;
  group_name?: string | null;
  seed: number | null;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  forfeits: number;
  score_for: number;
  score_against: number;
  differential: number;
  points: number;
  teams: TeamRef | null;
}

/** Ligne `groups` (poule d'une phase). */
export interface GroupRow {
  id: string;
  name: string;
  phase_id?: string;
}

/** Ligne `team_members`. */
export interface TeamMemberRow {
  id: string;
  team_id?: string;
  ingame_name: string;
  friend_code: string;
  is_captain: boolean | null;
  user_id?: string | null;
  created_at: string | null;
}

/** Ligne `teams` avec son roster. */
export interface TeamWithMembers {
  id: string;
  name: string;
  tournament_id?: string;
  captain_discord_id?: string;
  is_checked_in: boolean | null;
  created_at?: string | null;
  team_members: TeamMemberRow[];
}

/** Phase telle que listée par les écrans de structure, placement et matchs. */
export interface PhaseSummary {
  id: string;
  name: string;
  phase_order: number;
  format: PhaseType;
  max_groups?: number | null;
  bracket_size?: number | null;
  allow_asymmetric_groups?: boolean | null;
  settings?: Record<string, unknown> | null;
}
