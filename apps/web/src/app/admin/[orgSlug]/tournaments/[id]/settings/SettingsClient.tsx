"use client";

import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { botApiFetch } from '@/utils/api';
import { CheckinTimeManager } from "./CheckinTimeManager";
import { CompetitiveMetadataFields } from "@/components/admin/CompetitiveMetadataFields";

import dayjs from "dayjs";
import { Save, CalendarDays, RefreshCw, MessageSquare, Shield, AlertTriangle, Gamepad2 } from "lucide-react";
import { useState, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "@/i18n/LanguageContext";
import { getErrorMessage, readApiError } from "@/utils/errors";
import { discordListQuery } from "@/lib/accessRules";
import {
  competitiveMetadataBaseShape,
  defaultCompetitiveMetadataValues,
  toCompetitiveMetadataPayload,
  validateCompetitiveMetadata,
  type CompetitiveMetadataFormValues,
} from "@/lib/competitiveMetadataForm";
import {
  DISCORD_TEMPLATE_MAX_LENGTH,
  isDiscordSnowflake,
  readTournamentAutomationSettings,
  readTournamentDiscordConfig,
  resolveEffectiveDiscordModalMode,
  toLegacyCheckinMode,
  TournamentAutomationSettingsSchema,
  type DiscordModuleKey,
  type DiscordModulesConfig,
  type DiscordRegistrationModalMode,
  type DiscordTemplateKey,
  type Tournament,
  type TournamentAutomationSettings,
} from "@hub/shared";
import { AutomationSettingsSection } from "@/components/admin/AutomationSettingsSection";
import {
  DiscordModularSettings,
  type DiscordTemplatesFormState,
} from "@/components/admin/DiscordModularSettings";
import { findOversizedTemplateKeys } from "@/lib/discordModularForm";

interface DiscordOption {
  id: string;
  name: string;
}

type SettingsFormValues = CompetitiveMetadataFormValues & {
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

interface SettingsClientProps {
  tournament: Tournament;
  guildId: string;
  discordGuildId?: string;
  discordEnabled?: boolean;
  /** SEC-22 : faux pour un TO de tournoi, qui ne peut pas changer les rôles TO / Capitaine de son tournoi. */
  canManageRoles: boolean;
  initialChannels?: DiscordOption[];
  initialRoles?: DiscordOption[];
}

export function SettingsClient({
  tournament,
  guildId,
  discordGuildId,
  discordEnabled = true,
  canManageRoles,
  initialChannels = [],
  initialRoles = [],
}: SettingsClientProps) {
  const router = useRouter();
  const { t } = useTranslation();
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<{type: 'success' | 'error', text: string} | null>(null);

  const [channels, setChannels] = useState<DiscordOption[]>(initialChannels);
  const [roles, setRoles] = useState<DiscordOption[]>(initialRoles);
  const [isLoadingDiscord, setIsLoadingDiscord] = useState(discordEnabled);
  const [discordError, setDiscordError] = useState<string | null>(null);

  useEffect(() => {
    const fetchDiscordData = async () => {
      const targetGuildId = discordGuildId || (isDiscordSnowflake(guildId) ? guildId : null);
      if (!discordEnabled || !targetGuildId || !isDiscordSnowflake(targetGuildId)) {
        setIsLoadingDiscord(false);
        return;
      }
      try {
        const [channelsRes, rolesRes] = await Promise.all([
          fetch(`/api/bot/discord/channels?${discordListQuery(targetGuildId, tournament.id)}`),
          fetch(`/api/bot/discord/roles?${discordListQuery(targetGuildId, tournament.id)}`)
        ]);

        if (channelsRes.ok) {
          const channelsData = await channelsRes.json();
          setChannels(channelsData);
        } else {
          const errText = await channelsRes.text();
          console.error("Failed to fetch Discord channels:", errText);
          setDiscordError(t("adminSettingsPage.loadChannelsError"));
        }

        if (rolesRes.ok) {
          const rolesData = await rolesRes.json();
          setRoles(rolesData);
        } else {
          const errText = await rolesRes.text();
          console.error("Failed to fetch Discord roles:", errText);
          setDiscordError(t("adminSettingsPage.loadRolesError"));
        }
      } catch (e) {
        console.error("Failed to fetch Discord data", e);
        setDiscordError(t("adminSettingsPage.discordDataError"));
      } finally {
        setIsLoadingDiscord(false);
      }
    };

    fetchDiscordData();
  // Ne dépend que du serveur : la session NextAuth est relue à chaque retour sur l'onglet, et la relancer
  // ici rechargeait la base par-dessus les modifications non enregistrées.
  }, [guildId, discordGuildId, discordEnabled, tournament.id, t]);

  const discordCfg = readTournamentDiscordConfig(tournament.discord_config);
  const initialAutomation = readTournamentAutomationSettings(tournament);

  const settingsSchema = useMemo(
    () =>
      z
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
        }),
    [discordEnabled, t],
  );

  const {
    register,
    handleSubmit,
    control,
    setValue,
    formState: { errors },
  } = useForm<SettingsFormValues>({
    resolver: zodResolver(settingsSchema),
    defaultValues: {
      ...defaultCompetitiveMetadataValues(tournament),
      automation_settings: initialAutomation,
      start_at: tournament.start_at ? dayjs(tournament.start_at).format('YYYY-MM-DDTHH:mm') : "",
      checkin_start_at: tournament.checkin_start_at ? dayjs(tournament.checkin_start_at).format('YYYY-MM-DDTHH:mm') : "",
      checkin_end_at: tournament.checkin_end_at ? dayjs(tournament.checkin_end_at).format('YYYY-MM-DDTHH:mm') : "",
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
    },
  });

  const automationSettings = useWatch({ control, name: "automation_settings" });
  const isCheckinDisabled = automationSettings.checkin_mode === "DISABLED";
  const isCheckinManual = automationSettings.checkin_mode === "REQUIRED_MANUAL";
  const selectedGamePreset = useWatch({ control, name: "game_preset" });
  const selectedParticipationMode = useWatch({ control, name: "participation_mode" });
  const selectedTeamSizeRaw = useWatch({ control, name: "team_size" });
  const selectedPlayerIdType = useWatch({ control, name: "player_id_type" });
  const discordModules = useWatch({ control, name: "discord_modules" });
  const discordModalMode = useWatch({ control, name: "discord_registration_modal_mode" });
  const discordTemplates = useWatch({ control, name: "discord_templates" });

  const handleModuleChange = (key: DiscordModuleKey, checked: boolean) => {
    setValue(`discord_modules.${key}`, checked, { shouldDirty: true });
  };

  const handleTemplateChange = (key: DiscordTemplateKey, value: string) => {
    setValue(`discord_templates.${key}`, value, { shouldDirty: true, shouldValidate: true });
  };

  const handleModalModeChange = (mode: DiscordRegistrationModalMode) => {
    setValue("discord_registration_modal_mode", mode, { shouldDirty: true });
  };

  const parsedTeamSize =
    selectedParticipationMode === "FFA" || !selectedTeamSizeRaw?.trim()
      ? null
      : Number.isInteger(Number(selectedTeamSizeRaw)) && Number(selectedTeamSizeRaw) >= 1
        ? Number(selectedTeamSizeRaw)
        : null;

  const onSubmit = async (data: SettingsFormValues) => {
    setMessage(null);
    setIsSaving(true);

    try {
      const competitivePayload = toCompetitiveMetadataPayload(data);
      const effectiveModalMode = resolveEffectiveDiscordModalMode(data.discord_registration_modal_mode, {
        participation_mode: competitivePayload.participation_mode,
        team_size: competitivePayload.team_size,
      });
      const legacyCheckinMode = toLegacyCheckinMode(data.automation_settings.checkin_mode);
      const hideCheckinDates = data.automation_settings.checkin_mode !== "REQUIRED_AUTO";

      const res = await botApiFetch(`/api/tournaments/${tournament.id}/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          guildId,
          ...competitivePayload,
          checkin_mode: legacyCheckinMode,
          automation_settings: data.automation_settings,
          start_at: data.start_at ? new Date(data.start_at).toISOString() : null,
          checkin_start_at: hideCheckinDates || !data.checkin_start_at ? null : new Date(data.checkin_start_at).toISOString(),
          checkin_end_at: hideCheckinDates || !data.checkin_end_at ? null : new Date(data.checkin_end_at).toISOString(),
          discord_registration_channel_id: data.discord_registration_channel_id || null,
          discord_announcement_channel_id: data.discord_announcement_channel_id || null,
          discord_checkin_channel_id: legacyCheckinMode === "DISABLED" ? null : (data.discord_checkin_channel_id || null),
          // Sans droit sur les rôles, ils ne sont pas envoyés : le bot conserve les valeurs enregistrées.
          ...(canManageRoles
            ? { discord_captain_role_id: data.discord_captain_role_id || null, discord_to_role_id: data.discord_to_role_id || null }
            : {}),
          ...(discordEnabled
            ? {
                discord_modules: data.discord_modules,
                discord_templates: {
                  registration_open: data.discord_templates.registration_open.trim() || null,
                  team_registered: data.discord_templates.team_registered.trim() || null,
                  checkin: data.discord_templates.checkin.trim() || null,
                  match_result: data.discord_templates.match_result.trim() || null,
                  tournament_end: data.discord_templates.tournament_end.trim() || null,
                },
                discord_registration_modal_mode: effectiveModalMode,
              }
            : {}),
          language: data.language || "fr",
        }),
      });

      if (!res.ok) {
        throw new Error((await readApiError(res)) ?? t("common.unknown"));
      }

      setMessage({ type: 'success', text: t("adminSettings.savedSuccess") });
      router.refresh();
    } catch (err: unknown) {
      setMessage({ type: 'error', text: t("adminSettings.saveError", { message: getErrorMessage(err) ?? t("common.unknown") }) });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="p-6 md:p-8 space-y-6 max-w-4xl">
      <div className="flex justify-between items-center bg-slate-800 p-6 rounded-xl border border-slate-700 shadow-xl">
        <div>
          <h1 className="text-3xl font-bold text-white mb-2 flex items-center gap-3">
            <CalendarDays className="w-8 h-8 text-blue-400" />
            {t("adminSettingsPage.title")}
          </h1>
          <p className="text-slate-400">{t("adminSettingsPage.subtitle")}</p>
        </div>
      </div>

      {message && (
        <div className={`p-4 rounded-lg font-medium border ${message.type === 'success' ? 'bg-green-500/20 text-green-400 border-green-500/50' : 'bg-red-500/20 text-red-400 border-red-500/50'}`}>
          {message.text}
        </div>
      )}

      {discordError && (
        <div className="p-4 rounded-lg font-medium border bg-amber-500/20 text-amber-400 border-amber-500/50">
          ⚠️ {discordError}
        </div>
      )}

      <CheckinTimeManager
        tournament={{
          ...tournament,
          checkin_mode: toLegacyCheckinMode(automationSettings.checkin_mode),
          automation_settings: automationSettings,
        }}
        guildId={guildId}
      />

      <form onSubmit={handleSubmit(onSubmit)} className="bg-slate-800 rounded-xl p-8 border border-slate-700 space-y-6 shadow-xl">
        <div className="space-y-4 pb-6 border-b border-slate-700/80">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <Gamepad2 className="w-5 h-5 text-blue-400" />
              {t("adminSettingsPage.competitiveSection")}
            </h2>
            <p className="text-xs text-slate-400 mt-1">{t("adminSettingsPage.competitiveSectionDesc")}</p>
          </div>

          <CompetitiveMetadataFields
            idPrefix="settings"
            register={register}
            errors={errors}
            selectedGamePreset={selectedGamePreset}
            selectedParticipationMode={selectedParticipationMode}
            selectedPlayerIdType={selectedPlayerIdType}
            variant="page"
          />
        </div>

        <AutomationSettingsSection
          value={automationSettings}
          onChange={(next) => setValue("automation_settings", next, { shouldDirty: true })}
        />

        <h2 className="text-xl font-bold text-white mb-4">{t("adminSettingsPage.datesSection")}</h2>

        <div className="space-y-6">
          <div className="space-y-3">
            <label className="block text-sm font-semibold text-slate-300">{t("adminSettingsPage.startDate")}</label>
            <input
              type="datetime-local"
              {...register("start_at")}
              className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none"
            />
          </div>

          {isCheckinDisabled ? (
            <div className="bg-purple-950/20 border border-purple-900/40 rounded-xl p-4 text-xs text-purple-300">
              {t("adminSettingsPage.checkinDatesNotRequired")}
            </div>
          ) : isCheckinManual ? (
            <div className="bg-amber-950/20 border border-amber-900/40 rounded-xl p-4 text-xs text-amber-300">
              {t("adminSettingsPage.checkinDatesManualNotRequired")}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-3">
                <label className="block text-sm font-semibold text-slate-300">{t("adminSettingsPage.checkinStart")}</label>
                <input
                  type="datetime-local"
                  {...register("checkin_start_at")}
                  className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none"
                />
              </div>

              <div className="space-y-3">
                <label className="block text-sm font-semibold text-slate-300">{t("adminSettingsPage.checkinEnd")}</label>
                <input
                  type="datetime-local"
                  {...register("checkin_end_at")}
                  className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none"
                />
              </div>
            </div>
          )}
        </div>

        {discordEnabled && (
          <>
            <h2 className="text-xl font-bold text-white mb-4 mt-8 flex items-center gap-2">
              <MessageSquare className="w-5 h-5 text-indigo-400" />
              {t("adminSettingsPage.channelsSection")}
            </h2>

            {isLoadingDiscord ? (
              <div className="text-slate-400 text-sm animate-pulse">{t("adminSettingsPage.loadingDiscord")}</div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

                <div className="space-y-3">
                  <label className="block text-sm font-semibold text-slate-300">{t("adminSettingsPage.regChannel")}</label>
                  <select
                    {...register("discord_registration_channel_id")}
                    className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all outline-none"
                  >
                    <option value="">{t("adminSettingsPage.noChannel")}</option>
                    {discordCfg.registration_channel_id &&
                      !channels.some((ch) => ch.id === discordCfg.registration_channel_id) && (
                        <option value={discordCfg.registration_channel_id} disabled className="text-amber-400 bg-slate-800">
                          {t("adminSettingsPage.channelInaccessibleOption")} (#{discordCfg.registration_channel_id})
                        </option>
                      )}
                    {channels.map((ch) => (
                      <option key={ch.id} value={ch.id}>#{ch.name}</option>
                    ))}
                  </select>
                  {discordCfg.registration_channel_id &&
                    !channels.some((ch) => ch.id === discordCfg.registration_channel_id) && (
                      <p className="text-xs text-amber-300 flex items-center gap-1.5 mt-1">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        {t("adminSettingsPage.channelInaccessibleNotice")}
                      </p>
                    )}
                </div>

                <div className="space-y-3">
                  <label className="block text-sm font-semibold text-slate-300">{t("adminSettingsPage.annChannel")}</label>
                  <select
                    {...register("discord_announcement_channel_id")}
                    className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all outline-none"
                  >
                    <option value="">{t("adminSettingsPage.noChannel")}</option>
                    {discordCfg.announcement_channel_id &&
                      !channels.some((ch) => ch.id === discordCfg.announcement_channel_id) && (
                        <option value={discordCfg.announcement_channel_id} disabled className="text-amber-400 bg-slate-800">
                          {t("adminSettingsPage.channelInaccessibleOption")} (#{discordCfg.announcement_channel_id})
                        </option>
                      )}
                    {channels.map((ch) => (
                      <option key={ch.id} value={ch.id}>#{ch.name}</option>
                    ))}
                  </select>
                  {discordCfg.announcement_channel_id &&
                    !channels.some((ch) => ch.id === discordCfg.announcement_channel_id) && (
                      <p className="text-xs text-amber-300 flex items-center gap-1.5 mt-1">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        {t("adminSettingsPage.channelInaccessibleNotice")}
                      </p>
                    )}
                </div>

                <div className="space-y-3">
                  <label className="block text-sm font-semibold text-slate-300">{t("adminSettingsPage.checkinChannelLabel")}</label>
                  <select
                    {...register("discord_checkin_channel_id")}
                    className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all outline-none"
                  >
                    <option value="">{t("adminSettingsPage.noChannel")}</option>
                    {discordCfg.checkin_channel_id &&
                      !channels.some((ch) => ch.id === discordCfg.checkin_channel_id) && (
                        <option value={discordCfg.checkin_channel_id} disabled className="text-amber-400 bg-slate-800">
                          {t("adminSettingsPage.channelInaccessibleOption")} (#{discordCfg.checkin_channel_id})
                        </option>
                      )}
                    {channels.map((ch) => (
                      <option key={ch.id} value={ch.id}>#{ch.name}</option>
                    ))}
                  </select>
                  {discordCfg.checkin_channel_id &&
                    !channels.some((ch) => ch.id === discordCfg.checkin_channel_id) && (
                      <p className="text-xs text-amber-300 flex items-center gap-1.5 mt-1">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        {t("adminSettingsPage.channelInaccessibleNotice")}
                      </p>
                    )}
                </div>
              </div>
            )}

            <h2 className="text-xl font-bold text-white mb-4 mt-8 flex items-center gap-2">
              <Shield className="w-5 h-5 text-purple-400" />
              {t("adminSettingsPage.rolesSection")}
            </h2>

            {!canManageRoles && (
              <p className="text-sm text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg p-3 mb-4">
                {t("adminSettingsPage.rolesReserved")}
              </p>
            )}

            {!isLoadingDiscord && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-3">
                  <label className="block text-sm font-semibold text-slate-300">{t("adminSettingsPage.captainRoleLabel")}</label>
                  <select
                    {...register("discord_captain_role_id")}
                    disabled={!canManageRoles}
                    className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-purple-500 focus:border-transparent transition-all outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    <option value="">{t("adminSettingsPage.noRole")}</option>
                    {roles.map((ro) => (
                      <option key={ro.id} value={ro.id}>@{ro.name}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-3">
                  <label className="block text-sm font-semibold text-slate-300">{t("adminSettingsPage.toRoleLabel")}</label>
                  <select
                    {...register("discord_to_role_id")}
                    disabled={!canManageRoles}
                    className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-purple-500 focus:border-transparent transition-all outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    <option value="">{t("adminSettingsPage.noRole")}</option>
                    {roles.map((ro) => (
                      <option key={ro.id} value={ro.id}>@{ro.name}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <DiscordModularSettings
              tournamentName={tournament.name}
              tournamentDescription={tournament.description}
              participationMode={selectedParticipationMode === "FFA" ? "FFA" : "TEAM"}
              teamSize={parsedTeamSize}
              modules={discordModules}
              onModuleChange={handleModuleChange}
              modalMode={discordModalMode}
              onModalModeChange={handleModalModeChange}
              templates={discordTemplates}
              onTemplateChange={handleTemplateChange}
            />
            {typeof errors.discord_templates?.message === "string" && (
              <p className="text-xs text-red-400 mt-2">{errors.discord_templates.message}</p>
            )}
          </>
        )}

        <h2 className="text-xl font-bold text-white mb-2 mt-8 flex items-center gap-2">
          <MessageSquare className="w-5 h-5 text-indigo-400" />
          {t("adminSettingsPage.tournamentLanguage")}
        </h2>
        <p className="text-xs text-slate-400 mb-4">{t("adminSettingsPage.tournamentLanguageDesc")}</p>

        <div className="max-w-xs mb-6">
          <select
            {...register("language")}
            className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all outline-none"
          >
            <option value="fr">🇫🇷 Français</option>
            <option value="en">🇬🇧 English</option>
          </select>
        </div>

        <div className="pt-6 mt-6 border-t border-slate-700/80 flex justify-end">
          <button
            type="submit"
            disabled={isSaving}
            className="flex items-center justify-center gap-2 px-8 py-3 bg-blue-600 hover:bg-blue-500 text-white rounded-lg font-bold transition-all disabled:opacity-50 shadow-lg shadow-blue-500/20"
          >
            {isSaving ? <RefreshCw className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
            {isSaving ? t("adminSettingsPage.savingButton") : t("adminSettingsPage.saveButton")}
          </button>
        </div>
      </form>
    </div>
  );
}
