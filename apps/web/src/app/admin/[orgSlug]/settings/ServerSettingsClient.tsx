"use client";

import { useState } from "react";
import { botApiFetch } from '@/utils/api';
import { Save, Loader2, RefreshCw } from "lucide-react";
import { useTranslation } from "@/i18n/LanguageContext";
import { getErrorMessage, readApiError } from "@/utils/errors";
import { PublicContactUrlSchema, type DiscordModuleKey } from "@hub/shared";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { DiscordModuleCheckboxes } from "@/components/admin/DiscordModularSettings";
import { DiscordIntegrationToggle } from "./DiscordIntegrationToggle";
import { ServerDiscordFields } from "./ServerDiscordFields";
import { useOrganizationSettings } from "./useOrganizationSettings";

/** Formulaire des paramètres du serveur : rendu uniquement si canPerform(..., "MANAGE_SERVER_SETTINGS") (SEC-16). */
export function ServerSettingsClient({
  guildId,
  manageableGuilds,
}: {
  guildId: string;
  manageableGuilds: readonly { id: string; name: string }[];
}) {
  const { t } = useTranslation();

  const {
    loading,
    apiError,
    loadFailed,
    settings,
    setSettings,
    defaultModules,
    setDefaultModules,
    discordRoles,
    discordChannels,
    discordEnabled,
    setDiscordEnabled,
    linkedGuildId,
    setLinkedGuildId,
  } = useOrganizationSettings(guildId);

  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState({ type: "", text: "" });
  const [togglingDiscord, setTogglingDiscord] = useState(false);
  const [showDisableModal, setShowDisableModal] = useState(false);
  const [cleanupDiscord, setCleanupDiscord] = useState(false);

  const updateDiscordIntegration = async (body: Record<string, unknown>, nextState: boolean) => {
    setTogglingDiscord(true);
    setMessage({ type: "", text: "" });
    try {
      const res = await botApiFetch(`/api/organizations/${guildId}/integrations/DISCORD`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        throw new Error((await readApiError(res)) ?? t("common.unknown"));
      }
      setDiscordEnabled(nextState);
      setMessage({ type: "success", text: t("adminSettings.savedSuccess") });
    } catch (err: unknown) {
      setMessage({ type: "error", text: t("adminSettings.saveError", { message: getErrorMessage(err) ?? t("common.unknown") }) });
    } finally {
      setTogglingDiscord(false);
    }
  };

  const handleEnableDiscord = () => updateDiscordIntegration({ enabled: true, external_id: linkedGuildId }, true);

  const handleDisableDiscord = async () => {
    await updateDiscordIntegration({ enabled: false, cleanupExternalResources: cleanupDiscord }, false);
    setShowDisableModal(false);
    setCleanupDiscord(false);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setSettings((prev) => ({
      ...prev,
      [e.target.name]: e.target.value,
    }));
  };

  const handleDefaultModuleChange = (key: DiscordModuleKey, checked: boolean) => {
    setDefaultModules((prev) => ({ ...prev, [key]: checked }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loadFailed) return;
    setMessage({ type: "", text: "" });
    if (settings.invite_url.trim() && !PublicContactUrlSchema.safeParse(settings.invite_url).success) {
      setMessage({ type: "error", text: t("adminSettings.contactInvalid") });
      return;
    }
    setSaving(true);

    try {
      const [orgRes, intRes] = await Promise.all([
        botApiFetch(`/api/organizations/${guildId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            language: settings.language,
            invite_url: settings.invite_url.trim() || null,
          }),
        }),
        // Une organisation sans Discord n'a aucune configuration d'intégration à écrire.
        discordEnabled
          ? botApiFetch(`/api/organizations/${guildId}/integrations/DISCORD`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                config: {
                  captain_role_id: settings.captain_role_id || null,
                  to_role_id: settings.to_role_id || null,
                  checkin_channel_id: settings.checkin_channel_id || null,
                  announcement_channel_id: settings.announcement_channel_id || null,
                  registration_channel_id: settings.registration_channel_id || null,
                  modules: defaultModules,
                },
              }),
            })
          : null,
      ]);

      if (!orgRes.ok) {
        throw new Error((await readApiError(orgRes)) ?? t("common.unknown"));
      }
      if (intRes && !intRes.ok) {
        throw new Error((await readApiError(intRes)) ?? t("common.unknown"));
      }

      setMessage({ type: "success", text: t("adminSettings.savedSuccess") });
    } catch (err: unknown) {
      console.error(err);
      setMessage({ type: "error", text: t("adminSettings.saveError", { message: getErrorMessage(err) ?? t("common.unknown") }) });
    }
    setSaving(false);
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center h-64 text-slate-400">
        <Loader2 className="w-8 h-8 animate-spin" />
        <span className="ml-4">{t("adminSettings.loading")}</span>
      </div>
    );
  }

  return (
    <div className="p-6 md:p-8 w-full max-w-[1600px] mx-auto space-y-8">
      <div>
        <h1 className="text-3xl font-bold text-white mb-2">
          {t("adminSettings.orgTitle")}
        </h1>
        <p className="text-slate-400">
          {t("adminSettings.orgSubtitle")}
        </p>

        {apiError && (
          <div className="mt-4 bg-yellow-900/30 border border-yellow-700/50 p-4 rounded-xl text-yellow-400 text-sm flex items-center">
            <RefreshCw className="w-4 h-4 mr-2" />
            {apiError}
          </div>
        )}
      </div>

      <form onSubmit={handleSave} className="bg-slate-800 p-8 rounded-2xl border border-slate-700 shadow-xl space-y-6">
        <DiscordIntegrationToggle
          discordEnabled={discordEnabled}
          toggling={togglingDiscord}
          linkedGuildId={linkedGuildId}
          manageableGuilds={manageableGuilds}
          onLinkedGuildChange={setLinkedGuildId}
          onEnable={handleEnableDiscord}
          onRequestDisable={() => setShowDisableModal(true)}
        />

        {/* RÔLES ET SALONS DISCORD */}
        {discordEnabled ? (
          <>
            <ServerDiscordFields
              settings={settings}
              roles={discordRoles}
              channels={discordChannels}
              onChange={handleChange}
            />

            <div className="space-y-4 pt-4">
              <div className="border-b border-slate-700 pb-2">
                <h2 className="text-xl font-semibold text-slate-200">{t("adminSettingsPage.orgDiscordModulesTitle")}</h2>
                <p className="text-xs text-slate-400 mt-1">{t("adminSettingsPage.orgDiscordModulesDesc")}</p>
              </div>
              <DiscordModuleCheckboxes
                idPrefix="org_default"
                modules={defaultModules}
                onChange={handleDefaultModuleChange}
              />
            </div>
          </>
        ) : (
          <div className="bg-slate-900/50 border border-slate-700/60 p-4 rounded-xl text-slate-400 text-sm">
            {t("adminSettings.discordSectionNotice")}
          </div>
        )}

        {/* INVITATION PUBLIQUE OU CONTACT */}
        <div className="space-y-4 pt-4">
          <h2 className="text-xl font-semibold text-slate-200 border-b border-slate-700 pb-2">
            {discordEnabled ? t("adminSettings.inviteSection") : t("adminSettings.contactLabel")}
          </h2>
          <div className="flex flex-col gap-2 max-w-xl">
            <label htmlFor="invite_url" className="text-sm font-medium text-slate-400">
              {discordEnabled ? t("adminSettings.inviteLabel") : t("adminSettings.contactLabel")}
            </label>
            <input
              id="invite_url"
              type="url"
              name="invite_url"
              value={settings.invite_url}
              onChange={handleChange}
              placeholder={discordEnabled ? t("adminSettings.invitePlaceholder") : "https://..."}
              className="w-full bg-slate-900 border border-slate-600 rounded-lg p-3 text-white focus:border-blue-500 focus:outline-none"
            />
            <p className="text-xs text-slate-400">
              {discordEnabled ? t("adminSettings.inviteDesc") : t("adminSettings.contactDesc")}
            </p>
          </div>
        </div>

        {/* BOT LANGUAGE */}
        <div className="space-y-4 pt-4">
          <h2 className="text-xl font-semibold text-slate-200 border-b border-slate-700 pb-2">{t("adminSettings.botLanguage")}</h2>
          <p className="text-xs text-slate-400">{t("adminSettings.botLanguageDesc")}</p>
          <div className="max-w-xs">
            <select
              id="server_language"
              name="language"
              aria-label={t("adminSettings.botLanguage")}
              value={settings.language}
              onChange={handleChange}
              className="w-full bg-slate-900 border border-slate-600 rounded-lg p-3 text-white focus:border-blue-500 focus:outline-none"
            >
              <option value="fr">🇫🇷 Français</option>
              <option value="en">🇬🇧 English</option>
            </select>
          </div>
        </div>

        {/* MESSAGES & VALIDATION */}
        {message.text && (
          <div className={`p-4 rounded-lg flex items-center ${
            message.type === 'success' ? 'bg-green-900/30 text-green-400 border border-green-800' : 'bg-red-900/30 text-red-500 border border-red-800'
          }`}>
            {message.text}
          </div>
        )}

        <div className="pt-6 flex justify-end">
          <button
            type="submit"
            disabled={saving || loadFailed}
            className="bg-blue-600 hover:bg-blue-500 text-white px-8 py-3 rounded-lg font-bold flex items-center gap-2 transition-colors disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
            {saving ? t("adminSettings.saving") : t("adminSettings.save")}
          </button>
        </div>
      </form>
      <ConfirmModal
        isOpen={showDisableModal}
        onClose={() => setShowDisableModal(false)}
        onConfirm={handleDisableDiscord}
        title={t("organizations.disableDiscord")}
        description={
          <span className="space-y-3 block">
            <span className="block">{t("organizations.disableDiscordConfirm")}</span>
            <label className="flex items-center gap-2 text-sm text-slate-200">
              <input type="checkbox" checked={cleanupDiscord} onChange={(e) => setCleanupDiscord(e.target.checked)} />
              {t("organizations.cleanupDiscordChannels")}
            </label>
          </span>
        }
        confirmText={t("organizations.disableDiscord")}
        variant="warning"
        isLoading={togglingDiscord}
      />
    </div>
  );
}
