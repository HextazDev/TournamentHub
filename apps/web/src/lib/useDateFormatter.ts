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
      // Avant l'hydratation, une date UTC est toujours suivie de « UTC » : ni l'heure
      // ni le jour (décalé près de minuit) ne doivent être pris pour l'heure locale.
      hydrated
        ? formatDate(value, locale, options, undefined, showTimeZone)
        : formatDate(value, locale, options, "UTC", true),
    [hydrated, locale],
  );
}
