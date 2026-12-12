import {
  getRequiredTeamSize,
  PLAYER_IDENTIFIER_MAX_LENGTH,
  type ParticipationMode,
  type PlayerIdType,
} from "@hub/shared";
import type { TranslationKey, TranslationParams } from "@/i18n/types";
import { resolvePlayerIdPlaceholder } from "@/lib/webRosterForm";

/** Règles de saisie communes aux formulaires joueur (inscription, édition du roster). */
export interface PlayerFormConfig {
  isTeamMode: boolean;
  /** Taille minimale du roster au check-in, `null` sans minimum (FFA ou taille libre). */
  requiredTeamSize: number | null;
  showPlayerIdField: boolean;
  playerIdRequired: boolean;
  /** Code ami Switch : format `SW-0000-0000-0000` imposé côté navigateur. */
  playerIdPattern: string | undefined;
  playerIdMaxLength: number;
  playerIdPlaceholder: string;
}

const SWITCH_FRIEND_CODE_LENGTH = 17;

export function buildPlayerFormConfig(
  options: {
    participationMode: ParticipationMode;
    teamSize: number | null;
    playerIdType: PlayerIdType;
    playerIdLabel: string | null;
    playerIdRequired: boolean;
  },
  t: (key: TranslationKey, params?: TranslationParams) => string,
): PlayerFormConfig {
  const isSwitchFriendCode = options.playerIdType === "SWITCH_FC";
  return {
    isTeamMode: options.participationMode !== "FFA",
    requiredTeamSize: getRequiredTeamSize({ participation_mode: options.participationMode, team_size: options.teamSize }),
    showPlayerIdField: options.playerIdType !== "NONE",
    playerIdRequired: options.playerIdRequired,
    playerIdPattern: isSwitchFriendCode ? "[Ss][Ww]-\\d{4}-\\d{4}-\\d{4}" : undefined,
    playerIdMaxLength: isSwitchFriendCode ? SWITCH_FRIEND_CODE_LENGTH : PLAYER_IDENTIFIER_MAX_LENGTH,
    playerIdPlaceholder: resolvePlayerIdPlaceholder(options.playerIdType, options.playerIdLabel, options.playerIdRequired, t),
  };
}
