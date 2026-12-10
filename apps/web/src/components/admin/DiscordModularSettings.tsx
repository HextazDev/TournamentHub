"use client";

import { Sliders, RotateCcw, Eye, Lock, Info } from "lucide-react";
import { useTranslation } from "@/i18n/LanguageContext";
import type { TranslationKey } from "@/i18n/types";
import {
  DISCORD_MODULE_KEYS,
  DISCORD_TEMPLATE_MAX_LENGTH,
  isDiscordModalModeLocked,
  renderAnnouncementTemplate,
  resolveEffectiveDiscordModalMode,
  type DiscordModuleKey,
  type DiscordModulesConfig,
  type DiscordRegistrationModalMode,
  type DiscordTemplateKey,
  type ParticipationMode,
} from "@hub/shared";

const MODULE_LABELS: Readonly<Record<DiscordModuleKey, { label: TranslationKey; desc: TranslationKey }>> = {
  announce_registration_open: {
    label: "adminSettingsPage.module_announce_registration_open",
    desc: "adminSettingsPage.module_announce_registration_open_desc",
  },
  announce_team_registered: {
    label: "adminSettingsPage.module_announce_team_registered",
    desc: "adminSettingsPage.module_announce_team_registered_desc",
  },
  announce_checkin: {
    label: "adminSettingsPage.module_announce_checkin",
    desc: "adminSettingsPage.module_announce_checkin_desc",
  },
  announce_match_results: {
    label: "adminSettingsPage.module_announce_match_results",
    desc: "adminSettingsPage.module_announce_match_results_desc",
  },
  announce_tournament_end: {
    label: "adminSettingsPage.module_announce_tournament_end",
    desc: "adminSettingsPage.module_announce_tournament_end_desc",
  },
  auto_create_channels: {
    label: "adminSettingsPage.module_auto_create_channels",
    desc: "adminSettingsPage.module_auto_create_channels_desc",
  },
  assign_captain_role: {
    label: "adminSettingsPage.module_assign_captain_role",
    desc: "adminSettingsPage.module_assign_captain_role_desc",
  },
  rename_captain_nickname: {
    label: "adminSettingsPage.module_rename_captain_nickname",
    desc: "adminSettingsPage.module_rename_captain_nickname_desc",
  },
};

interface TemplateSpec {
  key: DiscordTemplateKey;
  moduleKey: DiscordModuleKey;
  labelKey: TranslationKey;
  variables: readonly string[];
}

const TEMPLATE_SPECS: readonly TemplateSpec[] = [
  {
    key: "registration_open",
    moduleKey: "announce_registration_open",
    labelKey: "adminSettingsPage.template_registration_open",
    variables: ["{tournamentName}", "{description}", "{url}"],
  },
  {
    key: "team_registered",
    moduleKey: "announce_team_registered",
    labelKey: "adminSettingsPage.template_team_registered",
    variables: ["{tournamentName}", "{teamName}", "{roster}", "{teamCount}"],
  },
  {
    key: "checkin",
    moduleKey: "announce_checkin",
    labelKey: "adminSettingsPage.template_checkin",
    variables: ["{tournamentName}", "{checkinEnd}", "{url}"],
  },
  {
    key: "match_result",
    moduleKey: "announce_match_results",
    labelKey: "adminSettingsPage.template_match_result",
    variables: ["{tournamentName}", "{phaseName}", "{team1}", "{team2}", "{score1}", "{score2}", "{winner}"],
  },
  {
    key: "tournament_end",
    moduleKey: "announce_tournament_end",
    labelKey: "adminSettingsPage.template_tournament_end",
    variables: ["{tournamentName}", "{winner}", "{podium}", "{url}"],
  },
];

export type DiscordTemplatesFormState = Record<DiscordTemplateKey, string>;

export function DiscordModuleCheckboxes({
  idPrefix,
  modules,
  onChange,
}: {
  idPrefix: string;
  modules: DiscordModulesConfig;
  onChange: (key: DiscordModuleKey, checked: boolean) => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      {DISCORD_MODULE_KEYS.map((key) => {
        const meta = MODULE_LABELS[key];
        const inputId = `${idPrefix}_module_${key}`;
        return (
          <label
            key={key}
            htmlFor={inputId}
            className="flex items-start gap-3 p-3.5 rounded-lg bg-slate-900/70 border border-slate-700/80 hover:border-indigo-500/50 transition-colors cursor-pointer"
          >
            <input
              id={inputId}
              type="checkbox"
              checked={modules[key]}
              onChange={(e) => onChange(key, e.target.checked)}
              className="mt-1 h-4 w-4 rounded border-slate-600 bg-slate-800 text-indigo-500 focus:ring-indigo-500"
            />
            <span className="space-y-0.5">
              <span className="block text-sm font-semibold text-slate-200">{t(meta.label)}</span>
              <span className="block text-xs text-slate-400">{t(meta.desc)}</span>
            </span>
          </label>
        );
      })}
    </div>
  );
}

export function DiscordModularSettings({
  tournamentName,
  tournamentDescription,
  participationMode,
  teamSize,
  modules,
  onModuleChange,
  modalMode,
  onModalModeChange,
  templates,
  onTemplateChange,
}: {
  tournamentName: string;
  tournamentDescription?: string | null;
  participationMode: ParticipationMode;
  teamSize: number | null;
  modules: DiscordModulesConfig;
  onModuleChange: (key: DiscordModuleKey, checked: boolean) => void;
  modalMode: DiscordRegistrationModalMode;
  onModalModeChange: (mode: DiscordRegistrationModalMode) => void;
  templates: DiscordTemplatesFormState;
  onTemplateChange: (key: DiscordTemplateKey, value: string) => void;
}) {
  const { t } = useTranslation();

  const isFfa = participationMode === "FFA";
  const modalLocked = isDiscordModalModeLocked({ participation_mode: participationMode, team_size: teamSize });
  const effectiveModalMode = resolveEffectiveDiscordModalMode(modalMode, {
    participation_mode: participationMode,
    team_size: teamSize,
  });

  const activeTemplates = TEMPLATE_SPECS.filter((spec) => modules[spec.moduleKey]);

  const sampleVars: Record<string, string | number> = {
    tournamentName: tournamentName || "TournamentHub Cup",
    description: tournamentDescription?.trim() || "Bo5",
    url: "https://tournamenthub.gg/org/tournaments/demo",
    teamName: "Alpha",
    roster: "• Alice\n• Bob",
    teamCount: 8,
    checkinEnd: "19:30",
    phaseName: "Top 8",
    team1: "Alpha",
    team2: "Bravo",
    score1: 3,
    score2: 1,
    winner: "Alpha",
    podium: "🥇 #1 — Alpha\n🥈 #2 — Bravo\n🥉 #3 — Charlie",
  };

  return (
    <div className="space-y-6 pt-6 border-t border-slate-700/80">
      <div>
        <h2 className="text-xl font-bold text-white flex items-center gap-2">
          <Sliders className="w-5 h-5 text-indigo-400" />
          {t("adminSettingsPage.discordModulesSection")}
        </h2>
        <p className="text-xs text-slate-400 mt-1">{t("adminSettingsPage.discordModulesDesc")}</p>
      </div>

      <DiscordModuleCheckboxes idPrefix="tournament" modules={modules} onChange={onModuleChange} />

      <div className="space-y-2 pt-2">
        <label htmlFor="discord_registration_modal_mode" className="block text-sm font-semibold text-slate-300">
          {t("adminSettingsPage.discordModalModeLabel")}
        </label>
        <select
          id="discord_registration_modal_mode"
          value={effectiveModalMode}
          disabled={modalLocked || isFfa}
          onChange={(e) => onModalModeChange(e.target.value as DiscordRegistrationModalMode)}
          className="w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all outline-none disabled:opacity-60 disabled:cursor-not-allowed"
        >
          <option value="INDIVIDUAL_FIELDS">{t("adminSettingsPage.discordModalModeIndividual")}</option>
          <option value="MULTILINE_ROSTER">{t("adminSettingsPage.discordModalModeMultiline")}</option>
        </select>
        {modalLocked && typeof teamSize === "number" && (
          <p className="text-xs text-amber-300 flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            {t("adminSettingsPage.discordModalModeLockedNotice", { size: teamSize })}
          </p>
        )}
        {isFfa && (
          <p className="text-xs text-slate-400 flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 shrink-0" />
            {t("adminSettingsPage.discordModalModeFfaNotice")}
          </p>
        )}
      </div>

      <div className="space-y-4 pt-4 border-t border-slate-700/60">
        <div>
          <h3 className="text-lg font-bold text-white">{t("adminSettingsPage.discordTemplatesSection")}</h3>
          <p className="text-xs text-slate-400 mt-1">{t("adminSettingsPage.discordTemplatesDesc")}</p>
        </div>

        {activeTemplates.length === 0 ? (
          <p className="text-sm text-slate-400 bg-slate-900/60 border border-slate-700/60 rounded-lg p-4">
            {t("adminSettingsPage.templateNoActiveAnnouncements")}
          </p>
        ) : (
          <div className="space-y-5">
            {activeTemplates.map((spec) => {
              const value = templates[spec.key];
              const textareaId = `discord_template_${spec.key}`;
              const isOverLimit = value.length > DISCORD_TEMPLATE_MAX_LENGTH;
              const previewText = value.trim()
                ? renderAnnouncementTemplate(value, sampleVars)
                : "";

              return (
                <div
                  key={spec.key}
                  className="bg-slate-900/60 border border-slate-700/80 rounded-xl p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor={textareaId} className="text-sm font-semibold text-slate-200">
                      {t(spec.labelKey)}
                    </label>
                    <div className="flex items-center gap-3">
                      <span className={`text-xs font-mono ${isOverLimit ? "text-red-400" : "text-slate-400"}`}>
                        {t("adminSettingsPage.templateCharCount", {
                          count: value.length,
                          max: DISCORD_TEMPLATE_MAX_LENGTH,
                        })}
                      </span>
                      {value.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onTemplateChange(spec.key, "")}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-md px-2.5 py-1 transition-colors"
                        >
                          <RotateCcw className="w-3 h-3" />
                          {t("adminSettingsPage.templateResetButton")}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-slate-400 mr-1">{t("adminSettingsPage.templateVariablesLabel")}</span>
                    {spec.variables.map((variable) => (
                      <button
                        key={variable}
                        type="button"
                        onClick={() => onTemplateChange(spec.key, `${value}${value && !value.endsWith(" ") && !value.endsWith("\n") ? " " : ""}${variable}`)}
                        className="text-xs font-mono bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border border-indigo-500/30 rounded px-2 py-0.5 transition-colors"
                      >
                        {variable}
                      </button>
                    ))}
                  </div>

                  <textarea
                    id={textareaId}
                    rows={3}
                    maxLength={DISCORD_TEMPLATE_MAX_LENGTH}
                    value={value}
                    onChange={(e) => onTemplateChange(spec.key, e.target.value)}
                    placeholder={t("adminSettingsPage.templatePlaceholder")}
                    className="w-full bg-slate-950/80 border border-slate-700 rounded-lg p-3 text-sm text-white placeholder-slate-500 focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none resize-y"
                  />

                  {isOverLimit && (
                    <p className="text-xs text-red-400">
                      {t("adminSettingsPage.templateTooLongError", { max: DISCORD_TEMPLATE_MAX_LENGTH })}
                    </p>
                  )}

                  <div className="bg-slate-950/60 border border-slate-800 rounded-lg p-3 space-y-1">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-400">
                      <Eye className="w-3.5 h-3.5 text-indigo-400" />
                      <span>{t("adminSettingsPage.templatePreviewLabel")}</span>
                    </div>
                    {previewText ? (
                      <p className="text-xs text-slate-200 whitespace-pre-wrap break-words font-sans">{previewText}</p>
                    ) : (
                      <p className="text-xs text-slate-500 italic">{t("adminSettingsPage.templatePreviewDefault")}</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
