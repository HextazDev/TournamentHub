"use client";

import { Bot, ShieldCheck, Sliders } from "lucide-react";
import {
  AUTOMATION_PRESET_AUTO,
  AUTOMATION_PRESET_MANUAL,
  detectAutomationPreset,
  type AutomationBracketProgression,
  type AutomationCheckinMode,
  type AutomationPreset,
  type AutomationRegistrationMode,
  type AutomationScoreValidation,
  type TournamentAutomationSettings,
} from "@hub/shared";
import { useTranslation } from "@/i18n/LanguageContext";

interface AutomationSettingsSectionProps {
  value: TournamentAutomationSettings;
  onChange: (next: TournamentAutomationSettings) => void;
}

export function AutomationSettingsSection({ value, onChange }: AutomationSettingsSectionProps) {
  const { t } = useTranslation();
  const activePreset: AutomationPreset = detectAutomationPreset(value);

  const applyPreset = (preset: "AUTO" | "MANUAL") => {
    if (preset === "AUTO") {
      onChange({ ...AUTOMATION_PRESET_AUTO });
    } else {
      onChange({ ...AUTOMATION_PRESET_MANUAL });
    }
  };

  const updateField = <K extends keyof TournamentAutomationSettings>(
    key: K,
    nextVal: TournamentAutomationSettings[K],
  ) => {
    onChange({ ...value, [key]: nextVal });
  };

  return (
    <div className="space-y-6 pb-6 border-b border-slate-700/80">
      <div>
        <h2 className="text-xl font-bold text-white flex items-center gap-2">
          <Sliders className="w-5 h-5 text-emerald-400" />
          {t("adminSettingsPage.automationSection")}
        </h2>
        <p className="text-xs text-slate-400 mt-1">{t("adminSettingsPage.automationSectionDesc")}</p>
      </div>

      {/* Presets rapides en 1 clic */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3" role="group" aria-label={t("adminSettingsPage.automationSection")}>
        <button
          type="button"
          onClick={() => applyPreset("AUTO")}
          aria-pressed={activePreset === "AUTO"}
          className={`text-left p-4 rounded-xl border transition-all cursor-pointer ${
            activePreset === "AUTO"
              ? "bg-emerald-500/15 border-emerald-500/60 shadow-md shadow-emerald-950/30"
              : "bg-slate-900/70 border-slate-700/80 hover:border-slate-500"
          }`}
        >
          <div className="flex items-center gap-2 font-bold text-sm text-white mb-1">
            <Bot className={`w-4 h-4 ${activePreset === "AUTO" ? "text-emerald-400" : "text-slate-400"}`} />
            {t("adminSettingsPage.presetAutoTitle")}
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">{t("adminSettingsPage.presetAutoDesc")}</p>
        </button>

        <button
          type="button"
          onClick={() => applyPreset("MANUAL")}
          aria-pressed={activePreset === "MANUAL"}
          className={`text-left p-4 rounded-xl border transition-all cursor-pointer ${
            activePreset === "MANUAL"
              ? "bg-amber-500/15 border-amber-500/60 shadow-md shadow-amber-950/30"
              : "bg-slate-900/70 border-slate-700/80 hover:border-slate-500"
          }`}
        >
          <div className="flex items-center gap-2 font-bold text-sm text-white mb-1">
            <ShieldCheck className={`w-4 h-4 ${activePreset === "MANUAL" ? "text-amber-400" : "text-slate-400"}`} />
            {t("adminSettingsPage.presetManualTitle")}
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">{t("adminSettingsPage.presetManualDesc")}</p>
        </button>

        <div
          aria-current={activePreset === "CUSTOM" ? "true" : undefined}
          className={`text-left p-4 rounded-xl border transition-all ${
            activePreset === "CUSTOM"
              ? "bg-blue-500/15 border-blue-500/60 shadow-md shadow-blue-950/30"
              : "bg-slate-900/40 border-slate-700/60"
          }`}
        >
          <div className="flex items-center gap-2 font-bold text-sm text-white mb-1">
            <Sliders className={`w-4 h-4 ${activePreset === "CUSTOM" ? "text-blue-400" : "text-slate-400"}`} />
            {t("adminSettingsPage.presetCustomTitle")}
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">{t("adminSettingsPage.presetCustomDesc")}</p>
        </div>
      </div>

      {/* 4 réglages granulaires */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="space-y-2">
          <label htmlFor="automation_registration_mode" className="block text-sm font-semibold text-slate-300">
            {t("adminSettingsPage.registrationModeLabel")}
          </label>
          <select
            id="automation_registration_mode"
            value={value.registration_mode}
            onChange={(e) => updateField("registration_mode", e.target.value as AutomationRegistrationMode)}
            className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none"
          >
            <option value="AUTO">{t("adminSettingsPage.registrationModeAuto")}</option>
            <option value="MANUAL">{t("adminSettingsPage.registrationModeManual")}</option>
          </select>
          <p className="text-xs text-slate-400">{t("adminSettingsPage.registrationModeDesc")}</p>
        </div>

        <div className="space-y-2">
          <label htmlFor="automation_checkin_mode" className="block text-sm font-semibold text-slate-300">
            {t("adminSettingsPage.checkinModeLabel")}
          </label>
          <select
            id="automation_checkin_mode"
            value={value.checkin_mode}
            onChange={(e) => updateField("checkin_mode", e.target.value as AutomationCheckinMode)}
            className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none"
          >
            <option value="REQUIRED_AUTO">{t("adminSettingsPage.checkinModeRequiredAuto")}</option>
            <option value="REQUIRED_MANUAL">{t("adminSettingsPage.checkinModeRequiredManual")}</option>
            <option value="DISABLED">{t("adminSettingsPage.checkinModeDisabledOption")}</option>
          </select>
          <p className="text-xs text-slate-400">{t("adminSettingsPage.checkinModeDescription")}</p>
        </div>

        <div className="space-y-2">
          <label htmlFor="automation_score_validation" className="block text-sm font-semibold text-slate-300">
            {t("adminSettingsPage.scoreValidationLabel")}
          </label>
          <select
            id="automation_score_validation"
            value={value.score_validation}
            onChange={(e) => updateField("score_validation", e.target.value as AutomationScoreValidation)}
            className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none"
          >
            <option value="CAPTAINS_REPORT">{t("adminSettingsPage.scoreValidationCaptains")}</option>
            <option value="TO_APPROVAL_ONLY">{t("adminSettingsPage.scoreValidationToOnly")}</option>
          </select>
          <p className="text-xs text-slate-400">{t("adminSettingsPage.scoreValidationDesc")}</p>
        </div>

        <div className="space-y-2">
          <label htmlFor="automation_bracket_progression" className="block text-sm font-semibold text-slate-300">
            {t("adminSettingsPage.bracketProgressionLabel")}
          </label>
          <select
            id="automation_bracket_progression"
            value={value.bracket_progression}
            onChange={(e) => updateField("bracket_progression", e.target.value as AutomationBracketProgression)}
            className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none"
          >
            <option value="AUTO">{t("adminSettingsPage.bracketProgressionAuto")}</option>
            <option value="MANUAL">{t("adminSettingsPage.bracketProgressionManual")}</option>
          </select>
          <p className="text-xs text-slate-400">{t("adminSettingsPage.bracketProgressionDesc")}</p>
        </div>
      </div>
    </div>
  );
}
