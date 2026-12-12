"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "@/lib/supabase";
import type {
  RealtimeChannel,
  RealtimePostgresChangesFilter,
  RealtimePostgresChangesPayload,
} from "@supabase/supabase-js";
import type { MatchRow, MatchWithTeams } from "@/types/tournament";

interface UseRealtimeMatchesOptions {
  initialMatches: MatchWithTeams[];
  phaseId?: string | undefined;
  tournamentId?: string | undefined;
  enabled?: boolean;
}

export function useRealtimeMatches({
  initialMatches,
  phaseId,
  tournamentId,
  enabled = true,
}: UseRealtimeMatchesOptions) {
  const [matches, setMatches] = useState<MatchWithTeams[]>(initialMatches);
  const [syncedInitialMatches, setSyncedInitialMatches] = useState<MatchWithTeams[]>(initialMatches);
  const [recentlyUpdatedMatchId, setRecentlyUpdatedMatchId] = useState<string | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const channelRef = useRef<RealtimeChannel | null>(null);

  // Revalidation serveur (router.refresh) : nouvelles props ➜ état réaligné pendant le rendu, sans effet.
  if (syncedInitialMatches !== initialMatches) {
    setSyncedInitialMatches(initialMatches);
    setMatches(initialMatches);
  }

  const handleMatchChange = useCallback(async (payload: RealtimePostgresChangesPayload<MatchRow>) => {
    if (payload.eventType === "DELETE") {
      const deletedId = payload.old.id;
      setMatches((prev) => prev.filter((m) => m.id !== deletedId));
      return;
    }

    const newMatch = payload.new;
    // Jointures (équipes, phase) relues pour un match inséré ou mis à jour qui a au moins une équipe.
    let matchData: MatchWithTeams = newMatch;
    if (newMatch.team1_id || newMatch.team2_id) {
      const { data: populated } = await supabase
        .from("matches")
        .select("*, team1:team1_id(*), team2:team2_id(*), phase:phase_id(name, phase_order)")
        .eq("id", newMatch.id)
        .single();

      if (populated) {
        matchData = populated;
      }
    }

    setMatches((prev) => {
      const index = prev.findIndex((m) => m.id === matchData.id);
      const existing = prev[index];
      if (existing) {
        const updated = [...prev];
        updated[index] = { ...existing, ...matchData };
        return updated;
      }
      return [matchData, ...prev];
    });

    // Surbrillance temporaire du match mis à jour.
    setRecentlyUpdatedMatchId(matchData.id);
    setTimeout(() => {
      setRecentlyUpdatedMatchId((current) => (current === matchData.id ? null : current));
    }, 3000);
  }, []);

  useEffect(() => {
    if (!enabled) return;

    const channelName = `realtime-matches:${phaseId || tournamentId || "global"}:${Date.now()}`;
    const config: RealtimePostgresChangesFilter<"*"> = phaseId
      ? { event: "*", schema: "public", table: "matches", filter: `phase_id=eq.${phaseId}` }
      : { event: "*", schema: "public", table: "matches" };

    const channel = supabase
      .channel(channelName)
      .on<MatchRow>("postgres_changes", config, handleMatchChange)
      .subscribe((status) => {
        setIsConnected(status === "SUBSCRIBED");
      });

    channelRef.current = channel;

    return () => {
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
    };
  }, [phaseId, tournamentId, enabled, handleMatchChange]);

  return {
    matches,
    recentlyUpdatedMatchId,
    isConnected,
  };
}
