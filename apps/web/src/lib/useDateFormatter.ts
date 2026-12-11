"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { Locale } from "@/i18n/types";
import { formatDate, type DateInput } from "@/lib/dateFormat";

const subscribeNoop = () => () => {};

/**
 * `false` pendant le rendu serveur et le rendu d'hydratation, `true` ensuite.
 * Basé sur `useSyncExternalStore` : aucun `setState` dans un `useEffect`.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );
}

/**
 * Formateur de dates sûr pour l'hydratation (I18N-08) : UTC explicite tant que
 * le rendu doit correspondre au HTML serveur, puis fuseau local du navigateur.
 */
export function useDateFormatter(locale: Locale) {
  const hydrated = useHydrated();
  return useCallback(
    (value: DateInput, options: Intl.DateTimeFormatOptions, showTimeZone = false): string | null =>
      formatDate(
        value,
        locale,
        // Sans hydratation, l'heure UTC est toujours suivie de « UTC » pour ne pas être prise pour une heure locale.
        showTimeZone || (!hydrated && hasTimeComponent(options)) ? { ...options, timeZoneName: "short" } : options,
        hydrated ? undefined : "UTC",
      ),
    [hydrated, locale],
  );
}

function hasTimeComponent(options: Intl.DateTimeFormatOptions): boolean {
  return Boolean(options.timeStyle || options.hour || options.minute);
}
