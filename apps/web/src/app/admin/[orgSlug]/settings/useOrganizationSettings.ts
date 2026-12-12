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
import { EMPTY_SERVER_SETTINGS, type ServerSettingsValues } from "./serverSettingsTypes";

interface OrganizationSettingsResponse {
  language?: string;
  invite_url?: string;
  public_contact_url?: string;
  discordEnabled?: boolean;
  discordGuildId?: string | null;
  discordConfig?: Record<string, unknown>;
}

const readStr = (val: unknown) => (typeof val === "string" ? val : "");

/** Charge les paramètres de l'organisation, puis les rôles et salons du serveur Discord lié. */
export function useOrganizationSettings(guildId: string) {
  const { t } = useTranslation();

  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [settings, setSettings] = useState<ServerSettingsValues>(EMPTY_SERVER_SETTINGS);
  const [defaultModules, setDefaultModules] = useState<DiscordModulesConfig>({ ...DEFAULT_DISCORD_MODULES });
  const [discordRoles, setDiscordRoles] = useState<DiscordOption[]>([]);
  const [discordChannels, setDiscordChannels] = useState<DiscordOption[]>([]);
  const [discordEnabled, setDiscordEnabled] = useState(true);
  const [linkedGuildId, setLinkedGuildId] = useState("");

  useEffect(() => {
    async function loadData() {
      setLoading(true);
      setApiError("");
      setLoadFailed(false);
      try {
        let orgData: OrganizationSettingsResponse;
        try {
          const orgRes = await fetch(`/api/bot/organizations/${guildId}`);
          if (!orgRes.ok) {
            setApiError((await readApiError(orgRes)) ?? t("adminSettings.botError"));
            setLoadFailed(true);
            setLoading(false);
            return;
          }
          orgData = (await orgRes.json()) as OrganizationSettingsResponse;
        } catch (orgErr) {
          console.error(orgErr);
          setApiError(t("adminSettings.botError"));
          setLoadFailed(true);
          setLoading(false);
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

        if (activeDiscord && targetDiscordGuildId && isDiscordSnowflake(targetDiscordGuildId)) {
          try {
            const rolesRes = await fetch(`/api/bot/discord/roles?guildId=${targetDiscordGuildId}`);
            if (rolesRes.ok) {
              setDiscordRoles((await rolesRes.json()) as DiscordOption[]);
            }
          } catch {
            setApiError(t("adminSettings.botError"));
          }

          try {
            const channelsRes = await fetch(`/api/bot/discord/channels?guildId=${targetDiscordGuildId}`);
            if (channelsRes.ok) {
              setDiscordChannels((await channelsRes.json()) as DiscordOption[]);
            }
          } catch (channelsErr: unknown) {
            console.error("[ServerSettingsClient] Lecture des salons Discord impossible:", channelsErr);
            setApiError(t("adminSettings.botError"));
          }
        }
      } catch (err) {
        console.error(err);
        setApiError(t("adminSettings.botError"));
        setLoadFailed(true);
      }
      setLoading(false);
    }
    loadData();
  // Ne dépend que du serveur : la session NextAuth est relue à chaque retour sur l'onglet, et la relancer
  // ici rechargeait la base par-dessus les modifications non enregistrées.
  }, [guildId, t]);

  return {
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
  };
}
