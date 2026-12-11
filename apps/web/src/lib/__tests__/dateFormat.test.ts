import { describe, expect, it } from "vitest";
import { formatDate, toDateTimeLocalValue, toIntlLocale } from "@/lib/dateFormat";

const WINTER = "2026-01-15T18:30:00.000Z";
const SUMMER = "2026-07-15T18:30:00.000Z";
const LATE_UTC = "2026-03-10T02:15:00.000Z";
const TIME: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };

describe("toIntlLocale", () => {
  it("I18N-08: mappe la locale applicative vers une locale Intl régionale", () => {
    expect(toIntlLocale("fr")).toBe("fr-FR");
    expect(toIntlLocale("en")).toBe("en-US");
  });
});

describe("formatDate", () => {
  it("I18N-08: Europe/Paris en hiver ➜ UTC+1", () => {
    expect(formatDate(WINTER, "fr", TIME, "Europe/Paris")).toBe("19:30");
  });

  it("I18N-08: Europe/Paris en été ➜ UTC+2", () => {
    expect(formatDate(SUMMER, "fr", TIME, "Europe/Paris")).toBe("20:30");
  });

  it("I18N-08: fuseau négatif ➜ le jour local peut précéder le jour UTC", () => {
    expect(formatDate(LATE_UTC, "en", { dateStyle: "short" }, "America/New_York")).toBe("3/9/26");
    expect(formatDate(LATE_UTC, "en", { dateStyle: "short" }, "UTC")).toBe("3/10/26");
  });

  it("I18N-08: respecte la locale active (fr vs en)", () => {
    expect(formatDate(SUMMER, "fr", { dateStyle: "long" }, "Europe/Paris")).toBe("15 juillet 2026");
    expect(formatDate(SUMMER, "en", { dateStyle: "long" }, "Europe/Paris")).toBe("July 15, 2026");
  });

  it("I18N-08: affiche l'abréviation du fuseau quand elle est demandée", () => {
    expect(formatDate(WINTER, "en", { ...TIME, timeZoneName: "short" }, "UTC")).toBe("06:30 PM UTC");
  });

  it("I18N-08: dateStyle + timeStyle avec abréviation du fuseau ne lève pas d'erreur Intl", () => {
    const DATETIME: Intl.DateTimeFormatOptions = { dateStyle: "short", timeStyle: "short" };
    expect(formatDate(WINTER, "fr", DATETIME, "Europe/Paris", true)).toBe("15/01/2026 19:30 UTC+1");
    expect(formatDate(SUMMER, "fr", DATETIME, "Europe/Paris", true)).toBe("15/07/2026 20:30 UTC+2");
    expect(formatDate(WINTER, "en", DATETIME, "UTC", true)).toBe("1/15/26, 6:30 PM UTC");
  });

  it("I18N-08: timeZoneName passé avec dateStyle est traité comme l'abréviation demandée", () => {
    expect(formatDate(WINTER, "fr", { dateStyle: "medium", timeZoneName: "short" }, "UTC")).toBe("15 janv. 2026 UTC");
  });

  it("I18N-08: date absente ou invalide ➜ null, jamais « Invalid Date »", () => {
    expect(formatDate(null, "fr", TIME, "UTC")).toBeNull();
    expect(formatDate(undefined, "fr", TIME, "UTC")).toBeNull();
    expect(formatDate("", "fr", TIME, "UTC")).toBeNull();
    expect(formatDate("pas-une-date", "fr", TIME, "UTC")).toBeNull();
  });
});

describe("toDateTimeLocalValue", () => {
  it("I18N-08: produit la valeur d'un input datetime-local dans le fuseau donné", () => {
    expect(toDateTimeLocalValue(WINTER, "Europe/Paris")).toBe("2026-01-15T19:30");
    expect(toDateTimeLocalValue(SUMMER, "Europe/Paris")).toBe("2026-07-15T20:30");
    expect(toDateTimeLocalValue(LATE_UTC, "America/New_York")).toBe("2026-03-09T22:15");
  });

  it("I18N-08: date absente ou invalide ➜ chaîne vide", () => {
    expect(toDateTimeLocalValue(null, "UTC")).toBe("");
    expect(toDateTimeLocalValue("n'importe quoi", "UTC")).toBe("");
  });
});
