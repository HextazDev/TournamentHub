"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "@/i18n/LanguageContext";
import { readApiError } from "@/utils/errors";
import {
  DEFAULT_DISCORD_MODULES,
  isDiscordSnowflake,
  readDiscordModulesConfig,
  type DiscordModulesConfig,
} from "@hub/shared";
import type { DiscordOption } from "@/components/admin/DiscordOptionSelect";
import { readDiscordOptions, readOrganizationSettings } from "@/lib/botResponses";
import { EMPTY_SERVER_SETTINGS, type ServerSettingsValues } from "./serverSettingsTypes";

const readStr = (val: unknown) => (typeof val === "string" ? val : "");

/** Charge les paramètres de l'organisation, puis les rôles et salons du serveur Discord lié. */
export function useOrganizationSettings(guildId: string) {
  const { t } = useTranslation();

  // Statut de la dernière lecture terminée : tant que `loadedFor` diffère du serveur affiché, la lecture est en cours.
  // Il n'est écrit qu'après un `await`, jamais de façon synchrone dans l'effet.
  const [loadState, setLoadState] = useState<{ loadedFor: string | null; apiError: string; loadFailed: boolean }>({
    loadedFor: null,
    apiError: "",
    loadFailed: false,
  });
  const [settings, setSettings] = useState<ServerSettingsValues>(EMPTY_SERVER_SETTINGS);
  const [defaultModules, setDefaultModules] = useState<DiscordModulesConfig>({ ...DEFAULT_DISCORD_MODULES });
  const [discordRoles, setDiscordRoles] = useState<DiscordOption[]>([]);
  const [discordChannels, setDiscordChannels] = useState<DiscordOption[]>([]);
  const [discordEnabled, setDiscordEnabled] = useState(true);
  const [linkedGuildId, setLinkedGuildId] = useState("");

  useEffect(() => {
    let cancelled = false;
    const finish = (apiError: string, loadFailed: boolean) => {
      if (!cancelled) setLoadState({ loadedFor: guildId, apiError, loadFailed });
    };

    async function loadData() {
      let orgBody: unknown;
      try {
        const orgRes = await fetch(`/api/bot/organizations/${guildId}`);
        if (!orgRes.ok) {
          finish((await readApiError(orgRes)) ?? t("adminSettings.botError"), true);
          return;
        }
        orgBody = await orgRes.json();
      } catch (orgErr) {
        console.error(orgErr);
        finish(t("adminSettings.botError"), true);
        return;
      }
      if (cancelled) return;

      const orgData = readOrganizationSettings(orgBody);
      if (!orgData) {
        console.error("[ServerSettingsClient] Réponse des paramètres d'organisation illisible.");
        finish(t("adminSettings.botError"), true);
        return;
      }

      const activeDiscord = Boolean(orgData.discordEnabled);
      setDiscordEnabled(activeDiscord);
      const targetDiscordGuildId = orgData.discordGuildId || (isDiscordSnowflake(guildId) ? guildId : null);
      setLinkedGuildId(orgData.discordGuildId ?? "");
      const cfg = orgData.discordConfig ?? {};
      setSettings({
        captain_role_id: readStr(cfg.captain_role_id),
        to_role_id: readStr(cfg.to_role_id),
        checkin_channel_id: readStr(cfg.checkin_channel_id),
        announcement_channel_id: readStr(cfg.announcement_channel_id),
        registration_channel_id: readStr(cfg.registration_channel_id),
        language: orgData.language || "fr",
        invite_url: orgData.invite_url || orgData.public_contact_url || "",
      });
      setDefaultModules(readDiscordModulesConfig(cfg.modules));

      let apiError = "";
      if (activeDiscord && targetDiscordGuildId && isDiscordSnowflake(targetDiscordGuildId)) {
        try {
          const rolesRes = await fetch(`/api/bot/discord/roles?guildId=${targetDiscordGuildId}`);
          if (rolesRes.ok) {
            const roles = readDiscordOptions(await rolesRes.json());
            if (!cancelled) setDiscordRoles(roles);
          }
        } catch {
          apiError = t("adminSettings.botError");
        }

        try {
          const channelsRes = await fetch(`/api/bot/discord/channels?guildId=${targetDiscordGuildId}`);
          if (channelsRes.ok) {
            const channels = readDiscordOptions(await channelsRes.json());
            if (!cancelled) setDiscordChannels(channels);
          }
        } catch (channelsErr: unknown) {
          console.error("[ServerSettingsClient] Lecture des salons Discord impossible:", channelsErr);
          apiError = t("adminSettings.botError");
        }
      }
      finish(apiError, false);
    }
    loadData();
    return () => {
      cancelled = true;
    };
  // Ne dépend que du serveur : la session NextAuth est relue à chaque retour sur l'onglet, et la relancer
  // ici rechargeait la base par-dessus les modifications non enregistrées.
  }, [guildId, t]);

  const isCurrent = loadState.loadedFor === guildId;

  return {
    loading: !isCurrent,
    apiError: isCurrent ? loadState.apiError : "",
    loadFailed: isCurrent && loadState.loadFailed,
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
  };
}
