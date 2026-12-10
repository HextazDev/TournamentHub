import { z } from "zod";
import {
  GAME_TYPE_MAX_LENGTH,
  GameTypeSchema,
  MATCH_FORMAT_SUMMARY_MAX_LENGTH,
  MatchFormatSummarySchema,
  ParticipationModeSchema,
  PLAYER_ID_LABEL_MAX_LENGTH,
  PlayerIdLabelSchema,
  PlayerIdTypeSchema,
  resolveTournamentPlayerIdConfig,
  TeamSizeSchema,
  TournamentPlatformSchema,
  type ParticipationMode,
  type PlayerIdType,
  type Tournament,
  type TournamentPlatform,
} from "@hub/shared";
import { isKnownGameType } from "@/lib/gameType";
import type { TranslationKey } from "@/i18n/types";

export const CUSTOM_GAME_OPTION = "__CUSTOM__";

export interface CompetitiveMetadataFormValues {
  game_preset: string;
  custom_game_type: string;
  participation_mode: ParticipationMode;
  team_size: string;
  platform: TournamentPlatform;
  match_format_summary: string;
  player_id_type: PlayerIdType;
  player_id_label: string;
  player_id_required: boolean;
}

export interface CompetitiveMetadataPayload {
  game_type: string;
  participation_mode: ParticipationMode;
  team_size: number | null;
  platform: TournamentPlatform;
  match_format_summary: string | null;
  player_id_type: PlayerIdType;
  player_id_label: string | null;
  player_id_required: boolean;
}

type TranslateFn = (key: TranslationKey) => string;

/** Valeurs par défaut des champs compétitifs pour la création ou l'édition d'un tournoi. */
export function defaultCompetitiveMetadataValues(
  tournament?: Pick<
    Tournament,
    | "game_type"
    | "participation_mode"
    | "team_size"
    | "platform"
    | "match_format_summary"
    | "player_id_type"
    | "player_id_label"
    | "player_id_required"
  >,
): CompetitiveMetadataFormValues {
  const isKnown = isKnownGameType(tournament?.game_type);
  const gamePreset = isKnown
    ? tournament?.game_type?.trim().toUpperCase() || "GENERIC"
    : CUSTOM_GAME_OPTION;
  const customGame = isKnown ? "" : (tournament?.game_type ?? "");
  const participationMode: ParticipationMode = tournament?.participation_mode === "FFA" ? "FFA" : "TEAM";
  const platform: TournamentPlatform = TournamentPlatformSchema.safeParse(tournament?.platform).success
    ? (tournament?.platform as TournamentPlatform)
    : "CROSSPLAY";
  const playerIdCfg = resolveTournamentPlayerIdConfig(tournament ?? {});

  return {
    game_preset: gamePreset,
    custom_game_type: customGame,
    participation_mode: participationMode,
    team_size: typeof tournament?.team_size === "number" ? String(tournament.team_size) : "",
    platform,
    match_format_summary: tournament?.match_format_summary ?? "",
    player_id_type: playerIdCfg.type,
    player_id_label: playerIdCfg.label ?? "",
    player_id_required: playerIdCfg.required,
  };
}

/**
 * Règles de validation partagées entre la création (`TournamentsClient`) et les réglages (`SettingsClient`).
 * Délègue les invariantes métier (bornes, caractères de contrôle) aux schémas `@hub/shared` (zéro shotgun parsing).
 */
export function validateCompetitiveMetadata(
  data: CompetitiveMetadataFormValues,
  ctx: z.RefinementCtx,
  translate: TranslateFn,
): void {
  if (data.game_preset === CUSTOM_GAME_OPTION) {
    const trimmed = data.custom_game_type.trim();
    if (trimmed.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["custom_game_type"],
        message: translate("adminTournaments.customGameRequired"),
      });
    } else if (trimmed.length > GAME_TYPE_MAX_LENGTH) {
      ctx.addIssue({
        code: "custom",
        path: ["custom_game_type"],
        message: translate("adminTournaments.customGameTooLong"),
      });
    } else if (!GameTypeSchema.safeParse(trimmed).success) {
      ctx.addIssue({
        code: "custom",
        path: ["custom_game_type"],
        message: translate("adminTournaments.customGameInvalidChars"),
      });
    }
  }

  if (data.participation_mode === "TEAM" && data.team_size.trim().length > 0) {
    const parsedSize = Number(data.team_size.trim());
    if (!TeamSizeSchema.safeParse(parsedSize).success) {
      ctx.addIssue({
        code: "custom",
        path: ["team_size"],
        message: translate("adminTournaments.teamSizeInvalid"),
      });
    }
  }

  const trimmedSummary = data.match_format_summary.trim();
  if (trimmedSummary.length > 0) {
    if (trimmedSummary.length > MATCH_FORMAT_SUMMARY_MAX_LENGTH) {
      ctx.addIssue({
        code: "custom",
        path: ["match_format_summary"],
        message: translate("adminTournaments.matchFormatTooLong"),
      });
    } else if (!MatchFormatSummarySchema.safeParse(trimmedSummary).success) {
      ctx.addIssue({
        code: "custom",
        path: ["match_format_summary"],
        message: translate("adminTournaments.matchFormatInvalidChars"),
      });
    }
  }

  if (data.player_id_type === "CUSTOM") {
    const trimmedLabel = data.player_id_label.trim();
    if (trimmedLabel.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["player_id_label"],
        message: translate("adminTournaments.playerIdLabelRequired"),
      });
    } else if (trimmedLabel.length > PLAYER_ID_LABEL_MAX_LENGTH) {
      ctx.addIssue({
        code: "custom",
        path: ["player_id_label"],
        message: translate("adminTournaments.playerIdLabelTooLong"),
      });
    } else if (!PlayerIdLabelSchema.safeParse(trimmedLabel).success) {
      ctx.addIssue({
        code: "custom",
        path: ["player_id_label"],
        message: translate("adminTournaments.playerIdLabelInvalidChars"),
      });
    }
  }
}

export const competitiveMetadataBaseShape = {
  game_preset: z.string(),
  custom_game_type: z.string(),
  participation_mode: ParticipationModeSchema,
  team_size: z.string(),
  platform: TournamentPlatformSchema,
  match_format_summary: z.string(),
  player_id_type: PlayerIdTypeSchema,
  player_id_label: z.string(),
  player_id_required: z.boolean(),
};

/** Schéma Zod du formulaire de création de tournoi (aligné sur `CreateTournamentSchema` : nom 2..100 car.). */
export function buildCreateTournamentFormSchema(translate: TranslateFn) {
  return z
    .object({
      name: z
        .string()
        .trim()
        .min(2, translate("adminTournaments.nameMinError"))
        .max(100, translate("adminTournaments.nameMaxError")),
      description: z.string(),
      ...competitiveMetadataBaseShape,
    })
    .superRefine((data, ctx) => validateCompetitiveMetadata(data, ctx, translate));
}

export type CreateTournamentFormValues = CompetitiveMetadataFormValues & {
  name: string;
  description: string;
};

/** Convertit les valeurs de formulaire validées en payload API prêt pour `POST /api/tournaments` ou `PUT /:id/settings`. */
export function toCompetitiveMetadataPayload(data: CompetitiveMetadataFormValues): CompetitiveMetadataPayload {
  const resolvedGameType =
    data.game_preset === CUSTOM_GAME_OPTION ? data.custom_game_type.trim() : data.game_preset;
  const trimmedSize = data.team_size.trim();
  const resolvedTeamSize =
    data.participation_mode === "FFA" || trimmedSize.length === 0 ? null : Number(trimmedSize);
  const trimmedSummary = data.match_format_summary.trim();
  const trimmedPlayerIdLabel = data.player_id_label.trim();

  return {
    game_type: resolvedGameType,
    participation_mode: data.participation_mode,
    team_size: resolvedTeamSize,
    platform: data.platform,
    match_format_summary: trimmedSummary.length > 0 ? trimmedSummary : null,
    player_id_type: data.player_id_type,
    player_id_label: data.player_id_type === "CUSTOM" && trimmedPlayerIdLabel.length > 0 ? trimmedPlayerIdLabel : null,
    player_id_required: data.player_id_type === "NONE" ? false : data.player_id_required,
  };
}
