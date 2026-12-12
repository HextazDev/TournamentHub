"use client";

import type { ChangeEvent } from "react";
import { useTranslation } from "@/i18n/LanguageContext";
import { DiscordOptionSelect, type DiscordOption } from "@/components/admin/DiscordOptionSelect";
import type { ServerSettingsField, ServerSettingsValues } from "./serverSettingsTypes";

type FieldChangeHandler = (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => void;

const SELECT_CLASS =
  "w-full bg-slate-900 border border-slate-600 rounded-lg p-3 text-white focus:border-blue-500 focus:outline-none";
const INPUT_CLASS = "w-full bg-slate-900 border border-slate-600 rounded-lg p-3 text-white";

/** Rôle ou salon : liste quand le bot a pu lire le serveur, sinon saisie libre de l'ID. */
function DiscordIdField({
  field,
  label,
  value,
  options,
  kind,
  emptyLabel,
  onChange,
  className = "flex flex-col gap-2",
}: {
  field: ServerSettingsField;
  label: string;
  value: string;
  options: readonly DiscordOption[];
  kind: "role" | "channel";
  emptyLabel: string;
  onChange: FieldChangeHandler;
  className?: string;
}) {
  const { t } = useTranslation();
  const isChannel = kind === "channel";

  return (
    <div className={className}>
      <label htmlFor={field} className="text-sm font-medium text-slate-400">{label}</label>
      {options.length > 0 ? (
        <DiscordOptionSelect
          id={field}
          name={field}
          value={value}
          onChange={onChange}
          className={SELECT_CLASS}
          options={options}
          prefix={isChannel ? "#" : ""}
          emptyLabel={emptyLabel}
          {...(isChannel
            ? {
                savedValue: value,
                inaccessibleOptionLabel: t("adminSettings.channelInaccessibleOption"),
                inaccessibleNotice: t("adminSettings.channelInaccessibleNotice"),
              }
            : {})}
        />
      ) : (
        <input
          id={field}
          type="text"
          name={field}
          value={value}
          onChange={onChange}
          placeholder={isChannel ? t("adminSettings.channelIdPlaceholder") : t("adminSettings.roleIdPlaceholder")}
          className={INPUT_CLASS}
        />
      )}
    </div>
  );
}

/** Rôles et salons Discord par défaut du serveur. */
export function ServerDiscordFields({
  settings,
  roles,
  channels,
  onChange,
}: {
  settings: ServerSettingsValues;
  roles: readonly DiscordOption[];
  channels: readonly DiscordOption[];
  onChange: FieldChangeHandler;
}) {
  const { t } = useTranslation();

  return (
    <>
      <div className="space-y-6">
        <h2 className="text-xl font-semibold text-slate-200 border-b border-slate-700 pb-2">{t("adminSettings.rolesSection")}</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <DiscordIdField
            field="captain_role_id"
            label={t("adminSettings.captainRole")}
            value={settings.captain_role_id}
            options={roles}
            kind="role"
            emptyLabel={t("adminSettings.selectRole")}
            onChange={onChange}
          />
          <DiscordIdField
            field="to_role_id"
            label={t("adminSettings.toRole")}
            value={settings.to_role_id}
            options={roles}
            kind="role"
            emptyLabel={t("adminSettings.selectRole")}
            onChange={onChange}
          />
        </div>
      </div>

      <div className="space-y-6 pt-4">
        <h2 className="text-xl font-semibold text-slate-200 border-b border-slate-700 pb-2">{t("adminSettings.channelsSection")}</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <DiscordIdField
            field="checkin_channel_id"
            label={t("adminSettings.checkinChannel")}
            value={settings.checkin_channel_id}
            options={channels}
            kind="channel"
            emptyLabel={t("adminSettings.selectChannel")}
            onChange={onChange}
          />
          <DiscordIdField
            field="announcement_channel_id"
            label={t("adminSettings.announcementChannel")}
            value={settings.announcement_channel_id}
            options={channels}
            kind="channel"
            emptyLabel={t("adminSettings.selectChannel")}
            onChange={onChange}
          />
          <DiscordIdField
            field="registration_channel_id"
            label={t("adminSettings.registrationChannel")}
            value={settings.registration_channel_id}
            options={channels}
            kind="channel"
            emptyLabel={t("adminSettings.selectRegistrationChannel")}
            onChange={onChange}
            className="flex flex-col gap-2 md:col-span-2"
          />
        </div>
      </div>
    </>
  );
}
