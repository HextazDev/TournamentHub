"use client";

import { useForm } from "react-hook-form";
import { botApiFetch } from '@/utils/api';
import { CheckinTimeManager } from "./CheckinTimeManager";

import dayjs from "dayjs";
import { Save, CalendarDays, RefreshCw, MessageSquare, Shield, AlertTriangle, Gamepad2 } from "lucide-react";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "@/i18n/LanguageContext";
import { getErrorMessage, readApiError } from "@/utils/errors";
import { discordListQuery } from "@/lib/accessRules";
import { formatGameType, formatPlatform, isKnownGameType } from "@/lib/gameType";
import {
  GAME_TYPE_MAX_LENGTH,
  isDiscordSnowflake,
  KNOWN_GAME_TYPES,
  MATCH_FORMAT_SUMMARY_MAX_LENGTH,
  readTournamentDiscordConfig,
  TEAM_SIZE_MAX,
  TEAM_SIZE_MIN,
  TOURNAMENT_PLATFORMS,
  type Tournament,
} from "@hub/shared";

const CUSTOM_GAME_OPTION = "__CUSTOM__";

interface DiscordOption {
  id: string;
  name: string;
}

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
  const { t, locale } = useTranslation();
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
  const initialIsKnownGame = isKnownGameType(tournament.game_type);
  const initialGamePreset = initialIsKnownGame
    ? (tournament.game_type?.trim().toUpperCase() || "GENERIC")
    : CUSTOM_GAME_OPTION;
  const initialCustomGame = initialIsKnownGame ? "" : (tournament.game_type ?? "");

  const { register, handleSubmit, watch } = useForm({
    defaultValues: {
      game_preset: initialGamePreset,
      custom_game_type: initialCustomGame,
      participation_mode: tournament.participation_mode === "FFA" ? "FFA" : "TEAM",
      team_size: typeof tournament.team_size === "number" ? String(tournament.team_size) : "",
      platform: tournament.platform || "CROSSPLAY",
      match_format_summary: tournament.match_format_summary || "",
      checkin_mode: tournament.checkin_mode || "ENABLED",
      start_at: tournament.start_at ? dayjs(tournament.start_at).format('YYYY-MM-DDTHH:mm') : "",
      checkin_start_at: tournament.checkin_start_at ? dayjs(tournament.checkin_start_at).format('YYYY-MM-DDTHH:mm') : "",
      checkin_end_at: tournament.checkin_end_at ? dayjs(tournament.checkin_end_at).format('YYYY-MM-DDTHH:mm') : "",
      discord_registration_channel_id: discordCfg.registration_channel_id || "",
      discord_announcement_channel_id: discordCfg.announcement_channel_id || "",
      discord_checkin_channel_id: discordCfg.checkin_channel_id || "",
      discord_captain_role_id: discordCfg.captain_role_id || "",
      discord_to_role_id: discordCfg.to_role_id || "",
      language: tournament.language || "fr",
    }
  });

  const checkinMode = watch("checkin_mode");
  const isCheckinDisabled = checkinMode === "DISABLED";
  const selectedGamePreset = watch("game_preset");
  const selectedParticipationMode = watch("participation_mode");

  const onSubmit = async (data: {
    game_preset: string;
    custom_game_type: string;
    participation_mode: string;
    team_size: string;
    platform: string;
    match_format_summary: string;
    checkin_mode: string;
    start_at: string;
    checkin_start_at: string;
    checkin_end_at: string;
    discord_registration_channel_id: string;
    discord_announcement_channel_id: string;
    discord_checkin_channel_id: string;
    discord_captain_role_id: string;
    discord_to_role_id: string;
    language: string;
  }) => {
    setMessage(null);

    const resolvedGameType =
      data.game_preset === CUSTOM_GAME_OPTION ? data.custom_game_type.trim() : data.game_preset;
    if (data.game_preset === CUSTOM_GAME_OPTION) {
      if (resolvedGameType.length === 0) {
        setMessage({ type: "error", text: t("adminTournaments.customGameRequired") });
        return;
      }
      if (resolvedGameType.length > GAME_TYPE_MAX_LENGTH) {
        setMessage({ type: "error", text: t("adminTournaments.customGameTooLong") });
        return;
      }
    }

    let resolvedTeamSize: number | null = null;
    if (data.participation_mode === "TEAM" && data.team_size.trim().length > 0) {
      const parsedSize = Number(data.team_size.trim());
      if (!Number.isInteger(parsedSize) || parsedSize < TEAM_SIZE_MIN || parsedSize > TEAM_SIZE_MAX) {
        setMessage({ type: "error", text: t("adminTournaments.teamSizeInvalid") });
        return;
      }
      resolvedTeamSize = parsedSize;
    }

    const trimmedFormatSummary = data.match_format_summary.trim();
    if (trimmedFormatSummary.length > MATCH_FORMAT_SUMMARY_MAX_LENGTH) {
      setMessage({ type: "error", text: t("adminTournaments.matchFormatTooLong") });
      return;
    }

    setIsSaving(true);

    try {
      const res = await botApiFetch(`/api/tournaments/${tournament.id}/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          guildId,
          game_type: resolvedGameType,
          participation_mode: data.participation_mode === "FFA" ? "FFA" : "TEAM",
          team_size: data.participation_mode === "FFA" ? null : resolvedTeamSize,
          platform: data.platform,
          match_format_summary: trimmedFormatSummary.length > 0 ? trimmedFormatSummary : null,
          checkin_mode: data.checkin_mode,
          start_at: data.start_at ? new Date(data.start_at).toISOString() : null,
          checkin_start_at: isCheckinDisabled || !data.checkin_start_at ? null : new Date(data.checkin_start_at).toISOString(),
          checkin_end_at: isCheckinDisabled || !data.checkin_end_at ? null : new Date(data.checkin_end_at).toISOString(),
          discord_registration_channel_id: data.discord_registration_channel_id || null,
          discord_announcement_channel_id: data.discord_announcement_channel_id || null,
          discord_checkin_channel_id: isCheckinDisabled ? null : (data.discord_checkin_channel_id || null),
          // Sans droit sur les rôles, ils ne sont pas envoyés : le bot conserve les valeurs enregistrées.
          ...(canManageRoles
            ? { discord_captain_role_id: data.discord_captain_role_id || null, discord_to_role_id: data.discord_to_role_id || null }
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

      <CheckinTimeManager tournament={{ ...tournament, checkin_mode: checkinMode }} guildId={guildId} />

      <form onSubmit={handleSubmit(onSubmit)} className="bg-slate-800 rounded-xl p-8 border border-slate-700 space-y-6 shadow-xl">
        <div className="space-y-4 pb-6 border-b border-slate-700/80">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <Gamepad2 className="w-5 h-5 text-blue-400" />
              {t("adminSettingsPage.competitiveSection")}
            </h2>
            <p className="text-xs text-slate-400 mt-1">{t("adminSettingsPage.competitiveSectionDesc")}</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <label htmlFor="settings-game" className="block text-sm font-semibold text-slate-300">
                {t("adminTournaments.gameLabel")}
              </label>
              <select
                id="settings-game"
                {...register("game_preset")}
                className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none"
              >
                {KNOWN_GAME_TYPES.map((code) => (
                  <option key={code} value={code}>
                    {formatGameType(code, locale)}
                  </option>
                ))}
                <option value={CUSTOM_GAME_OPTION}>{t("adminTournaments.customGameOption")}</option>
              </select>
            </div>

            <div className="space-y-2">
              <label htmlFor="settings-platform" className="block text-sm font-semibold text-slate-300">
                {t("adminTournaments.platformLabel")}
              </label>
              <select
                id="settings-platform"
                {...register("platform")}
                className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none"
              >
                {TOURNAMENT_PLATFORMS.map((plat) => (
                  <option key={plat} value={plat}>
                    {formatPlatform(plat, locale)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {selectedGamePreset === CUSTOM_GAME_OPTION && (
            <div className="space-y-2">
              <label htmlFor="settings-custom-game" className="block text-sm font-semibold text-slate-300">
                {t("adminTournaments.customGameOption")}
              </label>
              <input
                id="settings-custom-game"
                type="text"
                maxLength={GAME_TYPE_MAX_LENGTH}
                {...register("custom_game_type")}
                placeholder={t("adminTournaments.customGamePlaceholder")}
                className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none"
              />
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <label htmlFor="settings-participation-mode" className="block text-sm font-semibold text-slate-300">
                {t("adminTournaments.participationModeLabel")}
              </label>
              <select
                id="settings-participation-mode"
                {...register("participation_mode")}
                className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none"
              >
                <option value="TEAM">{t("adminTournaments.participationModeTeam")}</option>
                <option value="FFA">{t("adminTournaments.participationModeFfa")}</option>
              </select>
            </div>

            {selectedParticipationMode === "TEAM" && (
              <div className="space-y-2">
                <label htmlFor="settings-team-size" className="block text-sm font-semibold text-slate-300">
                  {t("adminTournaments.teamSizeLabel")}
                </label>
                <input
                  id="settings-team-size"
                  type="number"
                  min={TEAM_SIZE_MIN}
                  max={TEAM_SIZE_MAX}
                  step={1}
                  {...register("team_size")}
                  placeholder={t("adminTournaments.teamSizePlaceholder")}
                  className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none"
                />
                <p className="text-xs text-slate-400">{t("adminTournaments.teamSizeHelp")}</p>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <label htmlFor="settings-match-format" className="block text-sm font-semibold text-slate-300">
              {t("adminTournaments.matchFormatLabel")}
            </label>
            <input
              id="settings-match-format"
              type="text"
              maxLength={MATCH_FORMAT_SUMMARY_MAX_LENGTH}
              {...register("match_format_summary")}
              placeholder={t("adminTournaments.matchFormatPlaceholder")}
              className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none"
            />
          </div>
        </div>

        <h2 className="text-xl font-bold text-white mb-4">{t("adminSettingsPage.datesSection")}</h2>

        <div className="space-y-6">
          <div className="space-y-2">
            <label className="block text-sm font-semibold text-slate-300">{t("adminSettingsPage.checkinModeLabel")}</label>
            <select
              {...register("checkin_mode")}
              className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none"
            >
              <option value="ENABLED">{t("adminSettingsPage.checkinModeEnabled")}</option>
              <option value="DISABLED">{t("adminSettingsPage.checkinModeDisabled")}</option>
            </select>
            <p className="text-xs text-slate-400">{t("adminSettingsPage.checkinModeDescription")}</p>
          </div>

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
