import { z } from "zod";
import {
  DISCORD_TEMPLATE_MAX_LENGTH,
  readTournamentAutomationSettings,
  readTournamentDiscordConfig,
  TournamentAutomationSettingsSchema,
  type DiscordModulesConfig,
  type DiscordRegistrationModalMode,
  type Tournament,
  type TournamentAutomationSettings,
} from "@hub/shared";
import { toDateTimeLocalValue } from "@/lib/dateFormat";
import {
  competitiveMetadataBaseShape,
  defaultCompetitiveMetadataValues,
  validateCompetitiveMetadata,
  type CompetitiveMetadataFormValues,
} from "@/lib/competitiveMetadataForm";
import type { DiscordTemplatesFormState } from "@/components/admin/DiscordModularSettings";
import { findOversizedTemplateKeys } from "@/lib/discordModularForm";
import type { TranslationKey, TranslationParams } from "@/i18n/types";

type Translate = (key: TranslationKey, params?: TranslationParams) => string;

export type SettingsFormValues = CompetitiveMetadataFormValues & {
  automation_settings: TournamentAutomationSettings;
  start_at: string;
  checkin_start_at: string;
  checkin_end_at: string;
  discord_registration_channel_id: string;
  discord_announcement_channel_id: string;
  discord_checkin_channel_id: string;
  discord_captain_role_id: string;
  discord_to_role_id: string;
  discord_modules: DiscordModulesConfig;
  discord_templates: DiscordTemplatesFormState;
  discord_registration_modal_mode: DiscordRegistrationModalMode;
  language: string;
};

/** Schéma du formulaire ; les modèles de messages ne sont bornés que si l'intégration Discord est active. */
export function buildSettingsSchema(discordEnabled: boolean, t: Translate) {
  return z
    .object({
      ...competitiveMetadataBaseShape,
      automation_settings: TournamentAutomationSettingsSchema,
      start_at: z.string(),
      checkin_start_at: z.string(),
      checkin_end_at: z.string(),
      discord_registration_channel_id: z.string(),
      discord_announcement_channel_id: z.string(),
      discord_checkin_channel_id: z.string(),
      discord_captain_role_id: z.string(),
      discord_to_role_id: z.string(),
      discord_modules: z.object({
        announce_registration_open: z.boolean(),
        announce_team_registered: z.boolean(),
        announce_checkin: z.boolean(),
        announce_match_results: z.boolean(),
        announce_tournament_end: z.boolean(),
        auto_create_channels: z.boolean(),
        assign_captain_role: z.boolean(),
        rename_captain_nickname: z.boolean(),
      }),
      discord_templates: z.object({
        registration_open: z.string(),
        team_registered: z.string(),
        checkin: z.string(),
        match_result: z.string(),
        tournament_end: z.string(),
      }),
      discord_registration_modal_mode: z.enum(["INDIVIDUAL_FIELDS", "MULTILINE_ROSTER"]),
      language: z.string(),
    })
    .superRefine((data, ctx) => {
      validateCompetitiveMetadata(data, ctx, t);
      if (discordEnabled && findOversizedTemplateKeys(data.discord_templates).length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["discord_templates"],
          message: t("adminSettingsPage.templateTooLongError", { max: DISCORD_TEMPLATE_MAX_LENGTH }),
        });
      }
    });
}

export function settingsDefaultValues(tournament: Tournament): SettingsFormValues {
  const discordCfg = readTournamentDiscordConfig(tournament.discord_config);
  return {
    ...defaultCompetitiveMetadataValues(tournament),
    automation_settings: readTournamentAutomationSettings(tournament),
    start_at: toDateTimeLocalValue(tournament.start_at),
    checkin_start_at: toDateTimeLocalValue(tournament.checkin_start_at),
    checkin_end_at: toDateTimeLocalValue(tournament.checkin_end_at),
    discord_registration_channel_id: discordCfg.registration_channel_id || "",
    discord_announcement_channel_id: discordCfg.announcement_channel_id || "",
    discord_checkin_channel_id: discordCfg.checkin_channel_id || "",
    discord_captain_role_id: discordCfg.captain_role_id || "",
    discord_to_role_id: discordCfg.to_role_id || "",
    discord_modules: { ...discordCfg.modules },
    discord_templates: {
      registration_open: discordCfg.templates.registration_open ?? "",
      team_registered: discordCfg.templates.team_registered ?? "",
      checkin: discordCfg.templates.checkin ?? "",
      match_result: discordCfg.templates.match_result ?? "",
      tournament_end: discordCfg.templates.tournament_end ?? "",
    },
    discord_registration_modal_mode: discordCfg.registration_modal_mode,
    language: tournament.language || "fr",
  };
}
