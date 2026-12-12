"use client";

import type { UseFormRegister } from "react-hook-form";
import { MessageSquare, Shield } from "lucide-react";
import type { NormalizedTournamentDiscordConfig } from "@hub/shared";
import { useTranslation } from "@/i18n/LanguageContext";
import { DiscordOptionSelect, type DiscordOption } from "@/components/admin/DiscordOptionSelect";
import type { SettingsFormValues } from "./settingsForm";

type ChannelField = "discord_registration_channel_id" | "discord_announcement_channel_id" | "discord_checkin_channel_id";
type SavedChannelKey = "registration_channel_id" | "announcement_channel_id" | "checkin_channel_id";

const CHANNEL_SELECT_CLASS =
  "w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all outline-none";
const ROLE_SELECT_CLASS =
  "w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-purple-500 focus:border-transparent transition-all outline-none disabled:opacity-60 disabled:cursor-not-allowed";

/** Salons et rôles Discord du tournoi ; un salon enregistré devenu inaccessible reste signalé. */
export function TournamentDiscordFields({
  register,
  savedConfig,
  channels,
  roles,
  isLoading,
  canManageRoles,
}: {
  register: UseFormRegister<SettingsFormValues>;
  savedConfig: Pick<NormalizedTournamentDiscordConfig, SavedChannelKey>;
  channels: readonly DiscordOption[];
  roles: readonly DiscordOption[];
  isLoading: boolean;
  canManageRoles: boolean;
}) {
  const { t } = useTranslation();

  const channelFields: { field: ChannelField; saved: SavedChannelKey; label: string }[] = [
    { field: "discord_registration_channel_id", saved: "registration_channel_id", label: t("adminSettingsPage.regChannel") },
    { field: "discord_announcement_channel_id", saved: "announcement_channel_id", label: t("adminSettingsPage.annChannel") },
    { field: "discord_checkin_channel_id", saved: "checkin_channel_id", label: t("adminSettingsPage.checkinChannelLabel") },
  ];
  const roleFields: { field: "discord_captain_role_id" | "discord_to_role_id"; label: string }[] = [
    { field: "discord_captain_role_id", label: t("adminSettingsPage.captainRoleLabel") },
    { field: "discord_to_role_id", label: t("adminSettingsPage.toRoleLabel") },
  ];

  return (
    <>
      <h2 className="text-xl font-bold text-white mb-4 mt-8 flex items-center gap-2">
        <MessageSquare className="w-5 h-5 text-indigo-400" />
        {t("adminSettingsPage.channelsSection")}
      </h2>

      {isLoading ? (
        <div className="text-slate-400 text-sm animate-pulse">{t("adminSettingsPage.loadingDiscord")}</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {channelFields.map(({ field, saved, label }) => (
            <div key={field} className="space-y-3">
              <label className="block text-sm font-semibold text-slate-300">{label}</label>
              <DiscordOptionSelect
                {...register(field)}
                className={CHANNEL_SELECT_CLASS}
                options={channels}
                prefix="#"
                emptyLabel={t("adminSettingsPage.noChannel")}
                savedValue={savedConfig[saved] ?? ""}
                inaccessibleOptionLabel={t("adminSettingsPage.channelInaccessibleOption")}
                inaccessibleNotice={t("adminSettingsPage.channelInaccessibleNotice")}
              />
            </div>
          ))}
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

      {!isLoading && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {roleFields.map(({ field, label }) => (
            <div key={field} className="space-y-3">
              <label className="block text-sm font-semibold text-slate-300">{label}</label>
              <DiscordOptionSelect
                {...register(field)}
                disabled={!canManageRoles}
                className={ROLE_SELECT_CLASS}
                options={roles}
                prefix="@"
                emptyLabel={t("adminSettingsPage.noRole")}
              />
            </div>
          ))}
        </div>
      )}
    </>
  );
}
