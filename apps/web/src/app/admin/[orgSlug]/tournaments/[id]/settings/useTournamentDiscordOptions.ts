"use client";

import { useEffect, useState } from "react";
import { isDiscordSnowflake } from "@hub/shared";
import { discordListQuery } from "@/lib/accessRules";
import { readDiscordOptions } from "@/lib/botResponses";
import type { DiscordOption } from "@/components/admin/DiscordOptionSelect";

export type DiscordOptionsError = "channels" | "roles" | "network";

interface DiscordOptionsState {
  /** Clé (serveur + tournoi) de la dernière lecture terminée : tant qu'elle diffère, la lecture est en cours. */
  loadedFor: string | null;
  channels: DiscordOption[];
  roles: DiscordOption[];
  error: DiscordOptionsError | null;
}

/** Lit les salons et rôles du serveur Discord lié à un tournoi, sans écrire d'état de façon synchrone dans l'effet. */
export function useTournamentDiscordOptions({
  discordGuildId,
  tournamentId,
  enabled,
  initialChannels,
  initialRoles,
}: {
  discordGuildId: string | null;
  tournamentId: string;
  enabled: boolean;
  initialChannels: DiscordOption[];
  initialRoles: DiscordOption[];
}) {
  const target = enabled && discordGuildId && isDiscordSnowflake(discordGuildId) ? discordGuildId : null;
  const requestKey = target ? `${target}:${tournamentId}` : null;

  const [state, setState] = useState<DiscordOptionsState>({
    loadedFor: null,
    channels: initialChannels,
    roles: initialRoles,
    error: null,
  });

  useEffect(() => {
    if (!target || !requestKey) return;
    let cancelled = false;

    const load = async () => {
      const query = discordListQuery(target, tournamentId);
      try {
        const [channelsRes, rolesRes] = await Promise.all([
          fetch(`/api/bot/discord/channels?${query}`),
          fetch(`/api/bot/discord/roles?${query}`),
        ]);
        const next: Omit<DiscordOptionsState, "loadedFor"> = { channels: [], roles: [], error: null };
        if (channelsRes.ok) {
          next.channels = readDiscordOptions(await channelsRes.json());
        } else {
          console.error("Failed to fetch Discord channels:", await channelsRes.text());
          next.error = "channels";
        }
        if (rolesRes.ok) {
          next.roles = readDiscordOptions(await rolesRes.json());
        } else {
          console.error("Failed to fetch Discord roles:", await rolesRes.text());
          next.error = "roles";
        }
        if (!cancelled) {
          setState((prev) => ({
            loadedFor: requestKey,
            channels: channelsRes.ok ? next.channels : prev.channels,
            roles: rolesRes.ok ? next.roles : prev.roles,
            error: next.error,
          }));
        }
      } catch (e) {
        console.error("Failed to fetch Discord data", e);
        if (!cancelled) setState((prev) => ({ ...prev, loadedFor: requestKey, error: "network" }));
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [target, requestKey, tournamentId]);

  return {
    channels: state.channels,
    roles: state.roles,
    error: state.error,
    isLoading: requestKey !== null && state.loadedFor !== requestKey,
  };
}
