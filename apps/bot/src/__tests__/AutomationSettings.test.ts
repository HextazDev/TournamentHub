import { describe, expect, it } from "vitest";
import {
  AUTOMATION_PRESET_AUTO,
  AUTOMATION_PRESET_MANUAL,
  CreateTournamentSchema,
  DEFAULT_TOURNAMENT_AUTOMATION_SETTINGS,
  detectAutomationPreset,
  getPhaseCompletionState,
  isTournamentRegistrationOpen,
  mergeTournamentAutomationSettings,
  readTournamentAutomationSettings,
  TournamentAutomationSettingsPatchSchema,
  TournamentAutomationSettingsSchema,
  TournamentRegistrationActionSchema,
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
    expect(TournamentRegistrationActionSchema.safeParse({ action: "open" }).success).toBe(true);
    expect(TournamentRegistrationActionSchema.safeParse({ action: "close" }).success).toBe(true);
    expect(TournamentRegistrationActionSchema.safeParse({ action: "invalid" }).success).toBe(false);
  });

  it("AUTO-02: isTournamentRegistrationOpen applique une règle canonique unique (AUTO vs MANUAL, fail-closed sur null/false)", () => {
    const now = new Date("2026-06-01T12:00:00Z");
    const past = "2026-06-01T10:00:00Z";
    const future = "2026-06-01T14:00:00Z";

    // Mode AUTO : nécessite is_registration_open === true ET dates futures
    expect(
      isTournamentRegistrationOpen(
        { status: "REGISTRATION", is_registration_open: true, checkin_start_at: future, automation_settings: AUTOMATION_PRESET_AUTO },
        now,
      ),
    ).toBe(true);
    expect(
      isTournamentRegistrationOpen(
        { status: "REGISTRATION", is_registration_open: false, checkin_start_at: future, automation_settings: AUTOMATION_PRESET_AUTO },
        now,
      ),
    ).toBe(false);
    expect(
      isTournamentRegistrationOpen(
        { status: "REGISTRATION", is_registration_open: true, checkin_start_at: past, automation_settings: AUTOMATION_PRESET_AUTO },
        now,
      ),
    ).toBe(false);
    expect(
      isTournamentRegistrationOpen(
        { status: "REGISTRATION", is_registration_open: true, start_at: past, automation_settings: AUTOMATION_PRESET_AUTO },
        now,
      ),
    ).toBe(false);

    // Mode MANUAL : ignore les dates mais reste fail-closed si is_registration_open est false/null ou statut lancé
    expect(
      isTournamentRegistrationOpen(
        { status: "REGISTRATION", is_registration_open: true, checkin_start_at: past, start_at: past, automation_settings: AUTOMATION_PRESET_MANUAL },
        now,
      ),
    ).toBe(true);
    expect(
      isTournamentRegistrationOpen(
        { status: "REGISTRATION", is_registration_open: null, checkin_start_at: future, automation_settings: AUTOMATION_PRESET_MANUAL },
        now,
      ),
    ).toBe(false);
    expect(
      isTournamentRegistrationOpen(
        { status: "ACTIVE", is_registration_open: true, automation_settings: AUTOMATION_PRESET_MANUAL },
        now,
      ),
    ).toBe(false);
  });

  it("AUTO-05: getPhaseCompletionState ne marque une phase SWISS terminée qu'une fois la dernière ronde jouée", () => {
    const swissPhase = { format: "SWISS", settings: { swiss_rounds_count: 3 } };

    // Ronde 1/3 entièrement terminée -> phase PAS terminée (le bouton d'avancement manuel doit rester visible)
    const round1Done = getPhaseCompletionState(swissPhase, [
      { status: "COMPLETED", round_number: 1 },
      { status: "FF", round_number: 1 },
    ]);
    expect(round1Done).toEqual({
      totalMatches: 2,
      completedMatches: 2,
      currentRound: 1,
      maxRounds: 3,
      isFinished: false,
    });

    // Ronde 3/3 en cours -> pas terminée
    const round3Pending = getPhaseCompletionState(swissPhase, [
      { status: "COMPLETED", round_number: 1 },
      { status: "COMPLETED", round_number: 2 },
      { status: "PENDING", round_number: 3 },
    ]);
    expect(round3Pending.isFinished).toBe(false);

    // Ronde 3/3 entièrement terminée -> phase terminée
    const round3Done = getPhaseCompletionState(swissPhase, [
      { status: "COMPLETED", round_number: 1 },
      { status: "COMPLETED", round_number: 2 },
      { status: "BYE", round_number: 3 },
    ]);
    expect(round3Done.isFinished).toBe(true);

    // Bracket classique : terminée quand tous les matchs générés sont achevés
    const elimPartial = getPhaseCompletionState({ format: "SINGLE_ELIM" }, [
      { status: "COMPLETED", round_number: 1 },
      { status: "PENDING", round_number: 2 },
    ]);
    expect(elimPartial.isFinished).toBe(false);
    expect(
      getPhaseCompletionState({ format: "SINGLE_ELIM" }, [
        { status: "COMPLETED", round_number: 1 },
        { status: "COMPLETED", round_number: 2 },
      ]).isFinished,
    ).toBe(true);
  });
});
