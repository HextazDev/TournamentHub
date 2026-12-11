import { z } from "zod";
import {
  mergeTournamentAutomationSettings,
  TournamentAutomationSettingsPatchSchema,
  type TournamentAutomationSettings,
} from "../domain/automation";
import {
  CheckinModeSchema,
  GameTypeSchema,
  LocaleSchema,
  MatchFormatSummarySchema,
  ParticipationModeSchema,
  TeamSizeSchema,
  TournamentPlatformSchema,
  type CheckinMode,
  type GameType,
  type Locale,
  type ParticipationMode,
  type TournamentPlatform,
  type TournamentStatus,
} from "../domain/constants";
import {
  DiscordModulesConfigSchema,
  DiscordRegistrationModalModeSchema,
  DiscordTemplatesConfigSchema,
  type TournamentDiscordConfig,
} from "../domain/discord";
import {
  normalizeTournamentPlayerIdFields,
  PlayerIdLabelSchema,
  PlayerIdTypeSchema,
  type PlayerIdType,
} from "../domain/playerId";
import { NullableSnowflake } from "../internal/schemas";

const NullableDateInput = z
  .union([z.string(), z.null()])
  .transform((value) => (typeof value === "string" && value.trim().length > 0 ? value.trim() : null))
  .refine((value) => value === null || !Number.isNaN(Date.parse(value)), "Date invalide (format ISO attendu)");

const NullablePlayerIdLabelInput = z
  .union([z.string(), z.null()])
  .transform((value) => (typeof value === "string" && value.trim().length > 0 ? value.trim() : null));

export interface Tournament {
  id: string;
  organization_id: string;
  name: string;
  description?: string | null;
  is_public: boolean;
  status: TournamentStatus;
  game_type: GameType;
  participation_mode?: ParticipationMode;
  team_size?: number | null;
  platform?: TournamentPlatform;
  match_format_summary?: string | null;
  player_id_type?: PlayerIdType;
  player_id_label?: string | null;
  player_id_required?: boolean;
  language: Locale;
  checkin_mode?: CheckinMode;
  automation_settings?: TournamentAutomationSettings | null;
  start_at?: string | null;
  start_date?: string | null;
  is_registration_open?: boolean | null;
  checkin_message_id?: string | null;
  tie_breaker_method?: string | null;
  checkin_start_at?: string | null;
  checkin_end_at?: string | null;
  discord_config?: TournamentDiscordConfig | null;
  created_at: string;
  updated_at: string;
}

// Common Zod Schemas
export const CreateTournamentSchema = z
  .object({
    name: z.string().trim().min(2, "Le nom du tournoi doit comporter au moins 2 caractères").max(100),
    organization_id: z.string().min(1).optional(),
    description: z.string().optional().nullable(),
    game_type: GameTypeSchema.default("GENERIC"),
    participation_mode: ParticipationModeSchema.default("TEAM"),
    team_size: TeamSizeSchema.nullable().optional(),
    platform: TournamentPlatformSchema.default("CROSSPLAY"),
    match_format_summary: MatchFormatSummarySchema.nullable().optional(),
    player_id_type: PlayerIdTypeSchema.default("NONE"),
    player_id_label: NullablePlayerIdLabelInput.optional(),
    player_id_required: z.boolean().default(false),
    language: LocaleSchema.optional(),
    checkin_mode: CheckinModeSchema.default("ENABLED"),
    automation_settings: TournamentAutomationSettingsPatchSchema.optional(),
    start_at: NullableDateInput.optional(),
    checkin_start_at: NullableDateInput.optional(),
    checkin_end_at: NullableDateInput.optional(),
    discord_registration_channel_id: NullableSnowflake.optional(),
    discord_announcement_channel_id: NullableSnowflake.optional(),
    discord_checkin_channel_id: NullableSnowflake.optional(),
    discord_captain_role_id: NullableSnowflake.optional(),
    discord_to_role_id: NullableSnowflake.optional(),
  })
  .superRefine((data, ctx) => {
    if (data.player_id_type === "CUSTOM") {
      if (!data.player_id_label) {
        ctx.addIssue({
          code: "custom",
          path: ["player_id_label"],
          message: "Le libellé de l'identifiant personnalisé est obligatoire",
        });
      } else {
        const parsedLabel = PlayerIdLabelSchema.safeParse(data.player_id_label);
        if (!parsedLabel.success) {
          ctx.addIssue({
            code: "custom",
            path: ["player_id_label"],
            message: parsedLabel.error.issues[0]?.message ?? "Libellé d'identifiant invalide",
          });
        }
      }
    }
  })
  .transform((data) => {
    const mergedAutomation = mergeTournamentAutomationSettings(
      {},
      data.automation_settings,
      data.checkin_mode,
    );
    return {
      ...data,
      team_size: data.participation_mode === "FFA" ? null : (data.team_size ?? null),
      match_format_summary: data.match_format_summary ?? null,
      ...normalizeTournamentPlayerIdFields({
        player_id_type: data.player_id_type,
        player_id_label: data.player_id_label,
        player_id_required: data.player_id_required,
      }),
      ...mergedAutomation,
    };
  });
export type CreateTournamentInput = z.infer<typeof CreateTournamentSchema>;

/** Corps validé à la frontière de PUT /api/tournaments/:id/settings (AUD-DAT-01) : seuls les champs fournis sont modifiés. */
export const UpdateTournamentSettingsSchema = z
  .object({
    game_type: GameTypeSchema.optional(),
    participation_mode: ParticipationModeSchema.optional(),
    team_size: TeamSizeSchema.nullable().optional(),
    platform: TournamentPlatformSchema.optional(),
    match_format_summary: MatchFormatSummarySchema.nullable().optional(),
    player_id_type: PlayerIdTypeSchema.optional(),
    player_id_label: NullablePlayerIdLabelInput.optional(),
    player_id_required: z.boolean().optional(),
    checkin_mode: CheckinModeSchema.optional(),
    automation_settings: TournamentAutomationSettingsPatchSchema.optional(),
    start_at: NullableDateInput.optional(),
    checkin_start_at: NullableDateInput.optional(),
    checkin_end_at: NullableDateInput.optional(),
    discord_registration_channel_id: NullableSnowflake.optional(),
    discord_announcement_channel_id: NullableSnowflake.optional(),
    discord_checkin_channel_id: NullableSnowflake.optional(),
    discord_captain_role_id: NullableSnowflake.optional(),
    discord_to_role_id: NullableSnowflake.optional(),
    discord_modules: DiscordModulesConfigSchema.optional(),
    discord_templates: DiscordTemplatesConfigSchema.optional(),
    discord_registration_modal_mode: DiscordRegistrationModalModeSchema.optional(),
    language: LocaleSchema.optional(),
  })
  .superRefine((data, ctx) => {
    if (typeof data.player_id_label === "string") {
      const parsedLabel = PlayerIdLabelSchema.safeParse(data.player_id_label);
      if (!parsedLabel.success) {
        ctx.addIssue({
          code: "custom",
          path: ["player_id_label"],
          message: parsedLabel.error.issues[0]?.message ?? "Libellé d'identifiant invalide",
        });
      }
    }
  });
export type UpdateTournamentSettingsInput = z.infer<typeof UpdateTournamentSettingsSchema>;

/** Sort des équipes non check-in au lancement : décision explicite du TO (LCH-01), jamais implicite. */
export const LaunchTournamentSchema = z.object({
  uncheckedTeams: z.enum(["keep", "remove"]).optional(),
});
export type LaunchTournamentInput = z.infer<typeof LaunchTournamentSchema>;

/** Corps de `POST /api/tournaments/:id/registrations` (ouverture / fermeture des inscriptions, AUTO-02). */
export const TournamentRegistrationActionSchema = z.object({
  action: z.enum(["open", "close"]),
});
export type TournamentRegistrationActionInput = z.infer<typeof TournamentRegistrationActionSchema>;
