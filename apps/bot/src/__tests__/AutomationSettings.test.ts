import { describe, expect, it } from "vitest";
import {
  AUTOMATION_PRESET_AUTO,
  AUTOMATION_PRESET_MANUAL,
  CreateTournamentSchema,
  DEFAULT_TOURNAMENT_AUTOMATION_SETTINGS,
  detectAutomationPreset,
  mergeTournamentAutomationSettings,
  readTournamentAutomationSettings,
  TournamentAutomationSettingsPatchSchema,
  TournamentAutomationSettingsSchema,
  UpdateTournamentSettingsSchema,
} from "@hub/shared";

describe("TournamentAutomationSettings — logique pure et schémas (@hub/shared, #21)", () => {
  it("AUTO-01: retourne le preset 100% AUTO par défaut quand automation_settings est absent, null ou corrompu", () => {
    expect(readTournamentAutomationSettings({})).toEqual(AUTOMATION_PRESET_AUTO);
    expect(readTournamentAutomationSettings({ automation_settings: null })).toEqual(DEFAULT_TOURNAMENT_AUTOMATION_SETTINGS);
    expect(readTournamentAutomationSettings({ automation_settings: "invalid" })).toEqual(AUTOMATION_PRESET_AUTO);
    expect(readTournamentAutomationSettings({ automation_settings: [] })).toEqual(AUTOMATION_PRESET_AUTO);
    expect(
      readTournamentAutomationSettings({
        automation_settings: {
          registration_mode: "UNKNOWN",
          checkin_mode: 123,
          score_validation: null,
          bracket_progression: "FAST",
        },
      }),
    ).toEqual(AUTOMATION_PRESET_AUTO);
  });

  it("AUTO-01: rétrocompatibilité checkin_mode = 'DISABLED' sans automation_settings", () => {
    expect(readTournamentAutomationSettings({ checkin_mode: "DISABLED" })).toEqual({
      registration_mode: "AUTO",
      checkin_mode: "DISABLED",
      score_validation: "CAPTAINS_REPORT",
      bracket_progression: "AUTO",
    });
  });

  it("AUTO-01: détecte correctement les presets AUTO, MANUAL et CUSTOM", () => {
    expect(detectAutomationPreset(AUTOMATION_PRESET_AUTO)).toBe("AUTO");
    expect(detectAutomationPreset(AUTOMATION_PRESET_MANUAL)).toBe("MANUAL");
    expect(
      detectAutomationPreset({
        ...AUTOMATION_PRESET_AUTO,
        score_validation: "TO_APPROVAL_ONLY",
      }),
    ).toBe("CUSTOM");
    expect(
      detectAutomationPreset({
        ...AUTOMATION_PRESET_MANUAL,
        checkin_mode: "DISABLED",
      }),
    ).toBe("CUSTOM");
  });

  it("AUTO-01: mergeTournamentAutomationSettings synchronise automation_settings.checkin_mode et legacy checkin_mode", () => {
    // Preset 100% Manuel -> legacy checkin_mode reste ENABLED (check-in requis mais manuel)
    const manual = mergeTournamentAutomationSettings({}, AUTOMATION_PRESET_MANUAL);
    expect(manual.automation_settings).toEqual(AUTOMATION_PRESET_MANUAL);
    expect(manual.checkin_mode).toBe("ENABLED");

    // Passage à DISABLED via automation_settings -> legacy checkin_mode passe à DISABLED
    const disabled = mergeTournamentAutomationSettings(manual, { checkin_mode: "DISABLED" });
    expect(disabled.automation_settings.checkin_mode).toBe("DISABLED");
    expect(disabled.automation_settings.score_validation).toBe("TO_APPROVAL_ONLY");
    expect(disabled.checkin_mode).toBe("DISABLED");

    // Client legacy envoyant uniquement checkin_mode = 'DISABLED'
    const legacyDisabled = mergeTournamentAutomationSettings(
      { automation_settings: AUTOMATION_PRESET_AUTO, checkin_mode: "ENABLED" },
      undefined,
      "DISABLED",
    );
    expect(legacyDisabled.automation_settings.checkin_mode).toBe("DISABLED");
    expect(legacyDisabled.checkin_mode).toBe("DISABLED");

    // Client legacy envoyant checkin_mode = 'ENABLED' sur un tournoi REQUIRED_MANUAL préserve REQUIRED_MANUAL
    const keepManual = mergeTournamentAutomationSettings(
      { automation_settings: AUTOMATION_PRESET_MANUAL, checkin_mode: "ENABLED" },
      undefined,
      "ENABLED",
    );
    expect(keepManual.automation_settings.checkin_mode).toBe("REQUIRED_MANUAL");
    expect(keepManual.checkin_mode).toBe("ENABLED");

    // Client legacy réactivant depuis DISABLED -> REQUIRED_AUTO
    const reEnabled = mergeTournamentAutomationSettings(
      { automation_settings: { ...AUTOMATION_PRESET_AUTO, checkin_mode: "DISABLED" }, checkin_mode: "DISABLED" },
      undefined,
      "ENABLED",
    );
    expect(reEnabled.automation_settings.checkin_mode).toBe("REQUIRED_AUTO");
    expect(reEnabled.checkin_mode).toBe("ENABLED");
  });

  it("AUTO-01: les schémas Zod rejettent les valeurs et clés inconnues (.strict())", () => {
    expect(TournamentAutomationSettingsSchema.safeParse(AUTOMATION_PRESET_MANUAL).success).toBe(true);
    expect(
      TournamentAutomationSettingsSchema.safeParse({
        ...AUTOMATION_PRESET_AUTO,
        extra_key: true,
      }).success,
    ).toBe(false);
    expect(
      TournamentAutomationSettingsPatchSchema.safeParse({
        score_validation: "INVALID_MODE",
      }).success,
    ).toBe(false);
    expect(
      UpdateTournamentSettingsSchema.safeParse({
        automation_settings: { bracket_progression: "MANUAL" },
      }).success,
    ).toBe(true);
    expect(
      CreateTournamentSchema.safeParse({
        name: "Test Cup",
        automation_settings: AUTOMATION_PRESET_MANUAL,
      }).success,
    ).toBe(true);
  });
});
