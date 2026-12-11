import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LocalizedDate } from "@/components/ui/LocalizedDate";

describe("LocalizedDate (rendu serveur)", () => {
  it("I18N-08: le HTML serveur est neutre (UTC explicite), identique au premier rendu d'hydratation", () => {
    const html = renderToString(
      createElement(LocalizedDate, {
        value: "2026-01-15T18:30:00.000Z",
        locale: "en",
        options: { hour: "2-digit", minute: "2-digit" },
      }),
    );
    expect(html).toContain("06:30 PM UTC");
    expect(html).toContain('dateTime="2026-01-15T18:30:00.000Z"');
  });

  it("I18N-08: dateStyle + timeStyle en SSR ➜ UTC explicite, sans erreur Intl", () => {
    const html = renderToString(
      createElement(LocalizedDate, {
        value: "2026-01-15T18:30:00.000Z",
        locale: "fr",
        options: { dateStyle: "short", timeStyle: "medium" },
      }),
    );
    expect(html).toContain("15/01/2026 18:30:00 UTC");
  });

  it("I18N-08: dateStyle + timeStyle + showTimeZone (page publique) ➜ UTC explicite en SSR", () => {
    const html = renderToString(
      createElement(LocalizedDate, {
        value: "2026-01-15T18:30:00.000Z",
        locale: "fr",
        options: { dateStyle: "short", timeStyle: "short" },
        showTimeZone: true,
      }),
    );
    expect(html).toContain("15/01/2026 18:30 UTC");
  });

  it("I18N-08: date seule en SSR ➜ jour UTC marqué « UTC » (jamais pris pour le jour local)", () => {
    const html = renderToString(
      createElement(LocalizedDate, {
        value: "2026-03-10T02:15:00.000Z",
        locale: "en",
        options: { dateStyle: "long" },
      }),
    );
    expect(html).toContain("March 10, 2026 UTC");
  });

  it("I18N-08: date absente ou invalide ➜ fallback, jamais « Invalid Date »", () => {
    const html = renderToString(
      createElement(LocalizedDate, { value: "oops", locale: "fr", fallback: "À définir" }),
    );
    expect(html).toBe("À définir");
    expect(html).not.toContain("Invalid");
  });
});
