import {
  WEB_TEAM_MEMBERS_MAX,
  type CheckinMode,
  type ParticipationMode,
  type PlayerIdType,
} from "@hub/shared";
import type { TranslationKey } from "@/i18n/types";

export interface CaptainTeamMember {
  id: string;
  ingame_name: string;
  friend_code: string;
  is_captain: boolean;
}

export interface CaptainTeamInfo {
  id: string;
  name: string;
  is_checked_in: boolean;
  members: CaptainTeamMember[];
}

export interface MemberDraft {
  id: string;
  /** UUID persisté en base (uniquement pour les coéquipiers existants, afin de préserver leur user_id Discord côté bot). */
  persistedId?: string;
  ingame_name: string;
  friend_code: string;
}

export interface RosterUpdateMemberPayload {
  id?: string;
  ingame_name: string;
  friend_code: string;
}

export interface RosterUpdatePayload {
  captain_ingame_name: string;
  captain_friend_code: string;
  members: RosterUpdateMemberPayload[];
}

export interface PendingInvalidationState {
  current: number;
  required: number;
  payload: RosterUpdatePayload;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const PLAYER_ID_PLACEHOLDER_KEYS: Readonly<Record<Exclude<PlayerIdType, "NONE" | "CUSTOM">, TranslationKey>> = {
  SWITCH_FC: "playerActions.playerIdPlaceholder_SWITCH_FC",
  RIOT_ID: "playerActions.playerIdPlaceholder_RIOT_ID",
  EPIC_ID: "playerActions.playerIdPlaceholder_EPIC_ID",
  STEAM_ID: "playerActions.playerIdPlaceholder_STEAM_ID",
  PSN: "playerActions.playerIdPlaceholder_PSN",
  XBOX_GT: "playerActions.playerIdPlaceholder_XBOX_GT",
};

/** Pré-remplit les champs coéquipiers initiaux selon `participation_mode` et `team_size` (0 en FFA). */
export function buildInitialTeammates(
  participationMode: ParticipationMode,
  teamSize: number | null,
  prefix: string,
): MemberDraft[] {
  if (participationMode === "FFA") return [];
  const requiredTeammates = typeof teamSize === "number" && teamSize > 1 ? Math.min(teamSize - 1, WEB_TEAM_MEMBERS_MAX) : 0;
  return Array.from({ length: requiredTeammates }, (_, idx) => ({
    id: `${prefix}-${idx}`,
    ingame_name: "",
    friend_code: "",
  }));
}

/** Prépare les valeurs initiales du formulaire d'édition de roster à partir de l'équipe existante. */
export function buildEditDraftFromTeam(captainTeam: CaptainTeamInfo): {
  captainName: string;
  captainId: string;
  members: MemberDraft[];
} {
  const captainRow = captainTeam.members.find((m) => m.is_captain) ?? captainTeam.members[0];
  const teammateRows = captainTeam.members.filter((m) => m !== captainRow);
  return {
    captainName: captainRow?.ingame_name ?? captainTeam.name,
    captainId: captainRow?.friend_code ?? "",
    members: teammateRows.map((m) => ({
      id: m.id,
      ...(UUID_REGEX.test(m.id) ? { persistedId: m.id } : {}),
      ingame_name: m.ingame_name,
      friend_code: m.friend_code,
    })),
  };
}

/**
 * Normalise les lignes coéquipiers avant envoi vers POST / PUT `/api/player/tournaments/:id/register`.
 * En mode FFA renvoie toujours `[]`. En mode `NONE` force `friend_code = ""`.
 */
export function normalizeTeammates(
  drafts: readonly MemberDraft[],
  options: { isTeamMode: boolean; showPlayerIdField: boolean; includePersistedId?: boolean },
): RosterUpdateMemberPayload[] {
  if (!options.isTeamMode) return [];
  const result: RosterUpdateMemberPayload[] = [];
  for (const draft of drafts) {
    const ingameName = draft.ingame_name.trim();
    const friendCode = options.showPlayerIdField ? draft.friend_code.trim() : "";
    if (ingameName.length === 0 && friendCode.length === 0) continue;
    result.push({
      ...(options.includePersistedId && draft.persistedId ? { id: draft.persistedId } : {}),
      ingame_name: ingameName,
      friend_code: friendCode,
    });
  }
  return result;
}

/** Compte en direct le nombre de joueurs renseignés (capitaine + coéquipiers non vides). */
export function countFilledMembers(captainName: string, drafts: readonly MemberDraft[]): number {
  return (captainName.trim().length > 0 ? 1 : 0) + drafts.filter((m) => m.ingame_name.trim().length > 0).length;
}

/**
 * AUD-CLN-01 : effectif réel du roster, strictement aligné sur `RosterCheckinService.verifyTeamRosterForCheckin`
 * (zéro rustine `Math.max(..., 1)` susceptible de diverger du backend si `team_members` est vide).
 */
export function getCurrentRosterCount(captainTeam: CaptainTeamInfo | null): number {
  return captainTeam ? captainTeam.members.length : 0;
}

/** Indique si la réduction du roster exige une confirmation explicite d'invalidation du check-in (REG-12 / CHK-06). */
export function shouldConfirmCheckinInvalidation(params: {
  isCheckedIn: boolean;
  checkinMode: CheckinMode;
  requiredTeamSize: number | null;
  nextTotal: number;
}): boolean {
  return (
    params.isCheckedIn &&
    params.checkinMode !== "DISABLED" &&
    params.requiredTeamSize !== null &&
    params.nextTotal < params.requiredTeamSize
  );
}

/** Résout le placeholder traduit de l'identifiant joueur (avec suffixe optionnel si non obligatoire). */
export function resolvePlayerIdPlaceholder(
  playerIdType: PlayerIdType,
  playerIdLabel: string | null,
  playerIdRequired: boolean,
  translate: (key: TranslationKey, vars?: Record<string, string | number>) => string,
): string {
  if (playerIdType === "NONE") return "";
  const base =
    playerIdType === "CUSTOM"
      ? translate("playerActions.playerIdPlaceholder_CUSTOM", { label: playerIdLabel || "" })
      : translate(PLAYER_ID_PLACEHOLDER_KEYS[playerIdType]);
  return playerIdRequired ? base : `${base} ${translate("playerActions.playerIdOptionalSuffix")}`;
}
