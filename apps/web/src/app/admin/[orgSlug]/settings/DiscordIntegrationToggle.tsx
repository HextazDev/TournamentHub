"use client";

import { useTranslation } from "@/i18n/LanguageContext";

/** Active (choix du serveur Discord à lier) ou désactive l'intégration Discord de l'organisation (RFC 0001). */
export function DiscordIntegrationToggle({
  discordEnabled,
  toggling,
  linkedGuildId,
  manageableGuilds,
  onLinkedGuildChange,
  onEnable,
  onRequestDisable,
}: {
  discordEnabled: boolean;
  toggling: boolean;
  linkedGuildId: string;
  manageableGuilds: readonly { id: string; name: string }[];
  onLinkedGuildChange: (guildId: string) => void;
  onEnable: () => void;
  onRequestDisable: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="space-y-4 pb-4 border-b border-slate-700">
      <h2 className="text-xl font-semibold text-slate-200">{t("organizations.integrationsTitle")}</h2>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900/70 p-4 rounded-xl border border-slate-700">
        <div>
          <h3 className="text-sm font-bold text-white">{t("organizations.discordIntegrationTitle")}</h3>
          <p className="text-xs text-slate-400 mt-1">{t("organizations.discordIntegrationDesc")}</p>
        </div>
        {discordEnabled ? (
          <button
            type="button"
            disabled={toggling}
            onClick={onRequestDisable}
            className="px-4 py-2 rounded-lg text-xs font-bold transition-colors bg-emerald-600/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-600/30"
          >
            {t("organizations.disableDiscord")}
          </button>
        ) : (
          <div className="flex flex-col sm:flex-row gap-2">
            <select
              aria-label={t("organizations.chooseGuild")}
              value={linkedGuildId}
              onChange={(e) => onLinkedGuildChange(e.target.value)}
              className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
            >
              <option value="">{t("organizations.chooseGuild")}</option>
              {manageableGuilds.map((guild) => (
                <option key={guild.id} value={guild.id}>{guild.name}</option>
              ))}
            </select>
            <button
              type="button"
              disabled={toggling || !linkedGuildId}
              onClick={onEnable}
              className="px-4 py-2 rounded-lg text-xs font-bold transition-colors bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white"
            >
              {t("organizations.connectDiscord")}
            </button>
          </div>
        )}
      </div>
      {!discordEnabled && manageableGuilds.length === 0 && (
        <p className="text-xs text-slate-400">{t("organizations.noManageableGuild")}</p>
      )}
    </div>
  );
}
