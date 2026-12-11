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

/**
 * Formate une date dans la locale active ; `null` si la date est absente ou invalide.
 *
 * `showTimeZone` (ou `options.timeZoneName`) ajoute l'abréviation du fuseau après
 * la date. Elle est calculée à part, car `Intl.DateTimeFormat` refuse de
 * combiner `timeZoneName` avec `dateStyle` / `timeStyle` (TypeError).
 */
export function formatDate(
  value: DateInput,
  locale: Locale,
  options: Intl.DateTimeFormatOptions,
  timeZone?: string,
  showTimeZone = false,
): string | null {
  const date = parseDate(value);
  if (!date) return null;
  const intlLocale = toIntlLocale(locale);
  const zoneOption = timeZone ? { timeZone } : {};
  const { timeZoneName, ...rest } = options;
  const label = new Intl.DateTimeFormat(intlLocale, { ...rest, ...zoneOption }).format(date);
  const zoneStyle = timeZoneName ?? (showTimeZone ? "short" : undefined);
  if (!zoneStyle) return label;
  const zone = new Intl.DateTimeFormat(intlLocale, { timeZoneName: zoneStyle, ...zoneOption })
    .formatToParts(date)
    .find((part) => part.type === "timeZoneName")?.value;
  return zone ? `${label} ${zone}` : label;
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
