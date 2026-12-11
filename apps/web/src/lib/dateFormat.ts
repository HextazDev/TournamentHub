import type { Locale } from "@/i18n/types";

/**
 * Formatage des horaires (I18N-08).
 *
 * Les dates sont stockées en ISO 8601 UTC. Le fuseau d'affichage est choisi
 * par l'appelant : `undefined` = fuseau du runtime (navigateur après
 * hydratation), `"UTC"` = rendu serveur neutre et déterministe.
 */

const INTL_LOCALES: Record<Locale, string> = {
  fr: "fr-FR",
  en: "en-US",
};

export function toIntlLocale(locale: Locale): string {
  return INTL_LOCALES[locale];
}

export type DateInput = string | number | Date | null | undefined;

export function parseDate(value: DateInput): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Formate une date dans la locale active ; `null` si la date est absente ou invalide. */
export function formatDate(
  value: DateInput,
  locale: Locale,
  options: Intl.DateTimeFormatOptions,
  timeZone?: string,
): string | null {
  const date = parseDate(value);
  if (!date) return null;
  return new Intl.DateTimeFormat(toIntlLocale(locale), timeZone ? { ...options, timeZone } : options).format(date);
}

/** Valeur `YYYY-MM-DDTHH:mm` d'un `<input type="datetime-local">` ; chaîne vide si date absente ou invalide. */
export function toDateTimeLocalValue(value: DateInput, timeZone?: string): string {
  const date = parseDate(value);
  if (!date) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    ...(timeZone ? { timeZone } : {}),
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}
