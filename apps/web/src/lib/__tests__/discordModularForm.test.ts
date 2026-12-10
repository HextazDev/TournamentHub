import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_DISCORD_MODULES, DISCORD_TEMPLATE_MAX_LENGTH } from "@hub/shared";
import {
  DISCORD_TEMPLATE_SPECS,
  appendTemplateVariable,
  buildTemplatePreview,
  canAppendTemplateVariable,
  findOversizedTemplateKeys,
  parseDiscordModalModeValue,
  type DiscordTemplatesFormState,
} from "../discordModularForm";
import { fr } from "@/i18n/locales/fr";

vi.mock("@/i18n/LanguageContext", () => ({
  useTranslation: () => ({
    language: "fr",
    t: (key: string, params?: Record<string, string | number>) => {
      const parts = key.split(".");
      let current: unknown = fr;
      for (const part of parts) {
        current = typeof current === "object" && current !== null ? (current as Record<string, unknown>)[part] : undefined;
      }
      let text = typeof current === "string" ? current : key;
      if (params) {
        for (const [k, v] of Object.entries(params)) {
          text = text.replaceAll(`{${k}}`, String(v));
        }
      }
      return text;
    },
  }),
}));

import { DiscordModularSettings } from "@/components/admin/DiscordModularSettings";

const EMPTY_TEMPLATES: DiscordTemplatesFormState = {
  registration_open: "",
  team_registered: "",
  checkin: "",
  match_result: "",
  tournament_end: "",
};

describe("discordModularForm helpers & DiscordModularSettings (#142)", () => {
  it("insère une variable avec espacement propre et empêche tout dépassement de 1500 caractères", () => {
    expect(appendTemplateVariable("", "{tournamentName}")).toBe("{tournamentName}");
    expect(appendTemplateVariable("Tournoi", "{tournamentName}")).toBe("Tournoi {tournamentName}");
    expect(appendTemplateVariable("Tournoi\n", "{tournamentName}")).toBe("Tournoi\n{tournamentName}");

    const almostFull = "x".repeat(DISCORD_TEMPLATE_MAX_LENGTH - 5);
    expect(canAppendTemplateVariable(almostFull, "{tournamentName}")).toBe(false);
    expect(appendTemplateVariable(almostFull, "{tournamentName}")).toBe(almostFull);

    const exactFit = "x".repeat(DISCORD_TEMPLATE_MAX_LENGTH - "{url}".length - 1);
    expect(canAppendTemplateVariable(exactFit, "{url}")).toBe(true);
    expect(appendTemplateVariable(exactFit, "{url}").length).toBe(DISCORD_TEMPLATE_MAX_LENGTH);
  });

  it("détecte les templates dépassant la limite même lorsque leur module est masqué", () => {
    expect(findOversizedTemplateKeys(EMPTY_TEMPLATES)).toEqual([]);
    const oversized = findOversizedTemplateKeys({
      ...EMPTY_TEMPLATES,
      checkin: "a".repeat(DISCORD_TEMPLATE_MAX_LENGTH + 1),
      tournament_end: "b".repeat(DISCORD_TEMPLATE_MAX_LENGTH),
    });
    expect(oversized).toEqual(["checkin"]);
  });

  it("valide strictement la valeur du select de mode de modale Discord", () => {
    expect(parseDiscordModalModeValue("INDIVIDUAL_FIELDS")).toBe("INDIVIDUAL_FIELDS");
    expect(parseDiscordModalModeValue("MULTILINE_ROSTER")).toBe("MULTILINE_ROSTER");
    expect(parseDiscordModalModeValue("ARBITRARY_VALUE")).toBeNull();
  });

  it("génère un aperçu en direct neutralisant les mentions Discord (y compris inter-frontières)", () => {
    expect(buildTemplatePreview("   ", { teamName: "Alpha" })).toBe("");
    const preview = buildTemplatePreview("Bienvenue @everyone @{teamName} sur {tournamentName}", {
      teamName: "everyone",
      tournamentName: "Spring Cup",
    });
    expect(preview).toContain("Spring Cup");
    expect(preview).not.toMatch(/@everyone/i);
  });

  it("rend les 8 modules, verrouille MULTILINE_ROSTER quand teamSize > 4, et affiche l'aperçu + bouton Réinitialiser", () => {
    const html = renderToStaticMarkup(
      React.createElement(DiscordModularSettings, {
        tournamentName: "Spring Cup",
        tournamentDescription: "Bo5",
        participationMode: "TEAM",
        teamSize: 5,
        modules: { ...DEFAULT_DISCORD_MODULES },
        onModuleChange: () => {},
        modalMode: "INDIVIDUAL_FIELDS",
        onModalModeChange: () => {},
        templates: {
          ...EMPTY_TEMPLATES,
          tournament_end: "GG @everyone {winner} sur {tournamentName}",
        },
        onTemplateChange: () => {},
      }),
    );

    // 8 cases à cocher présentes
    expect(html.match(/type="checkbox"/g)).toHaveLength(8);
    // Select verrouillé sur MULTILINE_ROSTER pour 5v5 + notice explicite
    expect(html).toContain('id="discord_registration_modal_mode"');
    expect(html).toContain("disabled=\"\"");
    expect(html).toContain("5 joueurs");
    // 5 zones de template rendues quand les 5 annonces sont actives
    expect(DISCORD_TEMPLATE_SPECS).toHaveLength(5);
    expect(html.match(/<textarea/g)).toHaveLength(5);
    // Bouton Réinitialiser visible sur le template rempli et aperçu neutralisé (le textarea conserve la saisie brute)
    expect(html).toContain(fr.adminSettingsPage.templateResetButton);
    expect(html).toContain(">GG @\u200Beveryone Alpha sur Spring Cup</p>");
  });

  it("rend la notice FFA et le message d'absence d'annonces lorsque tous les modules sont coupés", () => {
    const allOff = {
      announce_registration_open: false,
      announce_team_registered: false,
      announce_checkin: false,
      announce_match_results: false,
      announce_tournament_end: false,
      auto_create_channels: false,
      assign_captain_role: false,
      rename_captain_nickname: false,
    };
    const html = renderToStaticMarkup(
      React.createElement(DiscordModularSettings, {
        tournamentName: "Solo Cup",
        participationMode: "FFA",
        teamSize: null,
        modules: allOff,
        onModuleChange: () => {},
        modalMode: "MULTILINE_ROSTER",
        onModalModeChange: () => {},
        templates: EMPTY_TEMPLATES,
        onTemplateChange: () => {},
      }),
    );

    const decodedHtml = html.replaceAll("&#x27;", "'");
    expect(decodedHtml).toContain(fr.adminSettingsPage.discordModalModeFfaNotice);
    expect(decodedHtml).toContain(fr.adminSettingsPage.templateNoActiveAnnouncements);
    expect(html).not.toContain("<textarea");
  });
});
