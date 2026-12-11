"use client";

import type { ReactNode } from "react";
import type { Locale } from "@/i18n/types";
import { parseDate, type DateInput } from "@/lib/dateFormat";
import { useDateFormatter } from "@/lib/useDateFormatter";

interface LocalizedDateProps {
  value: DateInput;
  locale: Locale;
  options?: Intl.DateTimeFormatOptions;
  /** Ajoute l'abréviation du fuseau (ex. « CET ») après l'heure. */
  showTimeZone?: boolean;
  /** Rendu si la date est absente ou invalide. */
  fallback?: ReactNode;
  className?: string;
}

/**
 * Date affichée dans le fuseau du navigateur et la locale active (I18N-08).
 * Utilisable depuis un Server Component : le HTML serveur est en UTC explicite,
 * puis le client bascule sur le fuseau local juste après l'hydratation.
 */
export function LocalizedDate({
  value,
  locale,
  options = { dateStyle: "medium" },
  showTimeZone = false,
  fallback = null,
  className,
}: LocalizedDateProps) {
  const format = useDateFormatter(locale);
  const date = parseDate(value);
  const label = format(date, options, showTimeZone);
  if (!date || label === null) return <>{fallback}</>;
  return (
    <time dateTime={date.toISOString()} className={className}>
      {label}
    </time>
  );
}
