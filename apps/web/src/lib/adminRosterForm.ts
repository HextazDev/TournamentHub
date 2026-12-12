import type { TeamMemberRow } from "@/types/tournament";

/**
 * Formulaire de roster du back-office (ajout / édition manuelle d'une équipe par le staff) :
 * 6 lignes fixes, la première est le capitaine.
 */
export const ADMIN_ROSTER_SLOTS = 6;
/** À partir de cette ligne (0-based), le joueur est un remplaçant optionnel. */
export const ADMIN_ROSTER_OPTIONAL_FROM = 4;

export interface AdminRosterRow {
  /** Ligne `team_members` existante (édition). */
  id?: string;
  user_id?: string | null;
  ingame_name: string;
  friend_code: string;
  is_captain: boolean;
}

export interface AdminRosterMemberPayload {
  user_id: string | null;
  ingame_name: string;
  friend_code: string;
  is_captain: boolean;
}

export function emptyAdminRoster(): AdminRosterRow[] {
  return Array.from({ length: ADMIN_ROSTER_SLOTS }, (_, index) => ({
    ingame_name: "",
    friend_code: "",
    is_captain: index === 0,
  }));
}

/** Pré-remplit le formulaire d'édition : capitaine d'abord, complété par des lignes vides. */
export function adminRosterFromMembers(
  members: ReadonlyArray<Pick<TeamMemberRow, "id" | "ingame_name" | "friend_code" | "is_captain"> & { user_id?: string | null }>,
): AdminRosterRow[] {
  const ordered = [...members].sort((a, b) => Number(Boolean(b.is_captain)) - Number(Boolean(a.is_captain)));
  return emptyAdminRoster().map((empty, index) => {
    const member = ordered[index];
    if (!member) return empty;
    return {
      id: member.id,
      user_id: member.user_id ?? null,
      ingame_name: member.ingame_name || "",
      friend_code: member.friend_code || "",
      // La première ligne est toujours le capitaine, quel que soit l'état stocké.
      is_captain: index === 0,
    };
  });
}

/**
 * Membres envoyés au bot : le capitaine et les lignes remplies, valeurs rognées.
 * Le compte Discord choisi (`captainUserId`) n'est rattaché qu'au capitaine.
 */
export function adminRosterPayload(rows: readonly AdminRosterRow[], captainUserId: string | null): AdminRosterMemberPayload[] {
  return rows
    .filter((row) => row.is_captain || row.ingame_name.trim() || row.friend_code.trim())
    .map((row) => ({
      user_id: row.is_captain ? captainUserId : null,
      ingame_name: row.ingame_name.trim(),
      friend_code: row.friend_code.trim(),
      is_captain: row.is_captain,
    }));
}
