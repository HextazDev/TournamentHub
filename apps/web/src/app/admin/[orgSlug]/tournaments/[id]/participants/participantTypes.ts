import type { TeamMemberRow } from "@/types/tournament";

/** Membre du serveur Discord proposé comme capitaine (GET /api/discord/members). */
export interface DiscordGuildMember {
  id: string;
  displayName: string;
  username?: string;
}

/** Équipe gérée par le staff, avec son roster complet. */
export interface AdminTeam {
  id: string;
  name: string;
  captain_discord_id: string;
  is_checked_in: boolean | null;
  team_members: TeamMemberRow[];
  presence_warning?: boolean;
}
