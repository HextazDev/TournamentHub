"use client";

import { useEffect, useRef, useCallback } from "react";
import { supabase } from "@/lib/supabase";
import type {
  RealtimeChannel,
  RealtimePostgresChangesFilter,
  RealtimePostgresChangesPayload,
} from "@supabase/supabase-js";

type ChangeEvent = "INSERT" | "UPDATE" | "DELETE" | "*";
export type TableChangePayload = RealtimePostgresChangesPayload<Record<string, unknown>>;

interface UseSupabaseSubscriptionOptions {
  table: string;
  filter?: string;
  event?: ChangeEvent;
  schema?: string;
  onChange: (payload: TableChangePayload) => void;
  enabled?: boolean;
}

export function useSupabaseSubscription({
  table,
  filter,
  event = "*",
  schema = "public",
  onChange,
  enabled = true,
}: UseSupabaseSubscriptionOptions) {
  const channelRef = useRef<RealtimeChannel | null>(null);
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const stableCallback = useCallback((payload: TableChangePayload) => {
    onChangeRef.current(payload);
  }, []);

  useEffect(() => {
    if (!enabled) return;

    const channelName = `${schema}:${table}:${filter || "all"}:${Date.now()}`;
    const config: RealtimePostgresChangesFilter<ChangeEvent> = filter
      ? { event, schema, table, filter }
      : { event, schema, table };

    const channel = supabase.channel(channelName).on("postgres_changes", config, stableCallback).subscribe();
    channelRef.current = channel;

    return () => {
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
    };
  }, [table, filter, event, schema, enabled, stableCallback]);
}
