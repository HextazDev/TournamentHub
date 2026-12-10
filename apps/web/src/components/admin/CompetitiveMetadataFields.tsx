"use client";

import type { FieldErrors, Path, UseFormRegister } from "react-hook-form";
import {
  GAME_TYPE_MAX_LENGTH,
  KNOWN_GAME_TYPES,
  MATCH_FORMAT_SUMMARY_MAX_LENGTH,
  PLAYER_ID_LABEL_MAX_LENGTH,
  PLAYER_ID_TYPES,
  TEAM_SIZE_MAX,
  TEAM_SIZE_MIN,
  TOURNAMENT_PLATFORMS,
  type ParticipationMode,
  type PlayerIdType,
} from "@hub/shared";
import { useTranslation } from "@/i18n/LanguageContext";
import type { TranslationKey } from "@/i18n/types";
import { formatGameType, formatPlatform } from "@/lib/gameType";
import { CUSTOM_GAME_OPTION, type CompetitiveMetadataFormValues } from "@/lib/competitiveMetadataForm";

const PLAYER_ID_TYPE_KEYS: Readonly<Record<PlayerIdType, TranslationKey>> = {
  NONE: "adminTournaments.playerIdType_NONE",
  SWITCH_FC: "adminTournaments.playerIdType_SWITCH_FC",
  RIOT_ID: "adminTournaments.playerIdType_RIOT_ID",
  EPIC_ID: "adminTournaments.playerIdType_EPIC_ID",
  STEAM_ID: "adminTournaments.playerIdType_STEAM_ID",
  PSN: "adminTournaments.playerIdType_PSN",
  XBOX_GT: "adminTournaments.playerIdType_XBOX_GT",
  CUSTOM: "adminTournaments.playerIdType_CUSTOM",
};

interface CompetitiveMetadataFieldsProps<T extends CompetitiveMetadataFormValues> {
  idPrefix: string;
  register: UseFormRegister<T>;
  errors: FieldErrors<T>;
  selectedGamePreset: string;
  selectedParticipationMode: ParticipationMode | string;
  selectedPlayerIdType: PlayerIdType | string;
  variant?: "modal" | "page";
}

function fieldErrorMessage<T extends CompetitiveMetadataFormValues>(
  errors: FieldErrors<T>,
  key: keyof CompetitiveMetadataFormValues,
): string | undefined {
  const err = errors[key];
  return err && typeof err.message === "string" ? err.message : undefined;
}

/**
 * Champs de métadonnées compétitives partagés entre la modale de création (`TournamentsClient`)
 * et la page des réglages (`SettingsClient`).
 */
export function CompetitiveMetadataFields<T extends CompetitiveMetadataFormValues>({
  idPrefix,
  register,
  errors,
  selectedGamePreset,
  selectedParticipationMode,
  selectedPlayerIdType,
  variant = "modal",
}: CompetitiveMetadataFieldsProps<T>) {
  const { t, locale } = useTranslation();

  const field = (name: keyof CompetitiveMetadataFormValues) => name as Path<T>;
  const gridGap = variant === "page" ? "grid-cols-1 md:grid-cols-2 gap-6" : "grid-cols-1 sm:grid-cols-2 gap-4";
  const labelClass =
    variant === "page"
      ? "block text-sm font-semibold text-slate-300"
      : "block text-sm font-medium text-slate-300 mb-1";
  const inputClass =
    variant === "page"
      ? "w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none"
      : "w-full bg-slate-800 border border-slate-700 rounded-xl px-4 py-2 text-white outline-none focus:border-blue-500";
  const selectClass =
    variant === "page"
      ? inputClass
      : "w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-blue-500";
  const wrapperClass = variant === "page" ? "space-y-2" : "";

  const customGameError = fieldErrorMessage(errors, "custom_game_type");
  const teamSizeError = fieldErrorMessage(errors, "team_size");
  const matchFormatError = fieldErrorMessage(errors, "match_format_summary");
  const playerIdLabelError = fieldErrorMessage(errors, "player_id_label");

  return (
    <>
      <div className={`grid ${gridGap}`}>
        <div className={wrapperClass}>
          <label htmlFor={`${idPrefix}-game`} className={labelClass}>
            {t("adminTournaments.gameLabel")}
          </label>
          <select id={`${idPrefix}-game`} {...register(field("game_preset"))} className={selectClass}>
            {KNOWN_GAME_TYPES.map((code) => (
              <option key={code} value={code}>
                {formatGameType(code, locale)}
              </option>
            ))}
            <option value={CUSTOM_GAME_OPTION}>{t("adminTournaments.customGameOption")}</option>
          </select>
        </div>

        <div className={wrapperClass}>
          <label htmlFor={`${idPrefix}-platform`} className={labelClass}>
            {t("adminTournaments.platformLabel")}
          </label>
          <select id={`${idPrefix}-platform`} {...register(field("platform"))} className={selectClass}>
            {TOURNAMENT_PLATFORMS.map((plat) => (
              <option key={plat} value={plat}>
                {formatPlatform(plat, locale)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {selectedGamePreset === CUSTOM_GAME_OPTION && (
        <div className={wrapperClass}>
          <label htmlFor={`${idPrefix}-custom-game`} className={labelClass}>
            {t("adminTournaments.customGameOption")} {variant === "modal" && <span className="text-red-500">*</span>}
          </label>
          <input
            id={`${idPrefix}-custom-game`}
            type="text"
            maxLength={GAME_TYPE_MAX_LENGTH}
            {...register(field("custom_game_type"))}
            placeholder={t("adminTournaments.customGamePlaceholder")}
            className={inputClass}
          />
          {customGameError && <p className="text-red-400 text-xs mt-1">{customGameError}</p>}
        </div>
      )}

      <div className={`grid ${gridGap}`}>
        <div className={wrapperClass}>
          <label htmlFor={`${idPrefix}-participation-mode`} className={labelClass}>
            {t("adminTournaments.participationModeLabel")}
          </label>
          <select
            id={`${idPrefix}-participation-mode`}
            {...register(field("participation_mode"))}
            className={selectClass}
          >
            <option value="TEAM">{t("adminTournaments.participationModeTeam")}</option>
            <option value="FFA">{t("adminTournaments.participationModeFfa")}</option>
          </select>
        </div>

        {selectedParticipationMode === "TEAM" && (
          <div className={wrapperClass}>
            <label htmlFor={`${idPrefix}-team-size`} className={labelClass}>
              {t("adminTournaments.teamSizeLabel")}
            </label>
            <input
              id={`${idPrefix}-team-size`}
              type="number"
              min={TEAM_SIZE_MIN}
              max={TEAM_SIZE_MAX}
              step={1}
              {...register(field("team_size"))}
              placeholder={t("adminTournaments.teamSizePlaceholder")}
              className={inputClass}
            />
            {teamSizeError && <p className="text-red-400 text-xs mt-1">{teamSizeError}</p>}
            {variant === "page" && <p className="text-xs text-slate-400">{t("adminTournaments.teamSizeHelp")}</p>}
          </div>
        )}
      </div>

      {variant === "modal" && selectedParticipationMode === "TEAM" && (
        <p className="text-xs text-slate-400 -mt-2">{t("adminTournaments.teamSizeHelp")}</p>
      )}

      <div className={wrapperClass}>
        <label htmlFor={`${idPrefix}-match-format`} className={labelClass}>
          {t("adminTournaments.matchFormatLabel")}
        </label>
        <input
          id={`${idPrefix}-match-format`}
          type="text"
          maxLength={MATCH_FORMAT_SUMMARY_MAX_LENGTH}
          {...register(field("match_format_summary"))}
          placeholder={t("adminTournaments.matchFormatPlaceholder")}
          className={inputClass}
        />
        {matchFormatError && <p className="text-red-400 text-xs mt-1">{matchFormatError}</p>}
      </div>

      <div className="space-y-3 rounded-xl border border-slate-700/70 bg-slate-900/40 p-4">
        <div className={wrapperClass}>
          <label htmlFor={`${idPrefix}-player-id-type`} className={labelClass}>
            {t("adminTournaments.playerIdTypeLabel")}
          </label>
          <select
            id={`${idPrefix}-player-id-type`}
            {...register(field("player_id_type"))}
            className={selectClass}
          >
            {PLAYER_ID_TYPES.map((idType) => (
              <option key={idType} value={idType}>
                {t(PLAYER_ID_TYPE_KEYS[idType])}
              </option>
            ))}
          </select>
          <p className="text-xs text-slate-400 mt-1">{t("adminTournaments.playerIdHelp")}</p>
        </div>

        {selectedPlayerIdType === "CUSTOM" && (
          <div className={wrapperClass}>
            <label htmlFor={`${idPrefix}-player-id-label`} className={labelClass}>
              {t("adminTournaments.playerIdLabelField")} <span className="text-red-500">*</span>
            </label>
            <input
              id={`${idPrefix}-player-id-label`}
              type="text"
              maxLength={PLAYER_ID_LABEL_MAX_LENGTH}
              {...register(field("player_id_label"))}
              placeholder={t("adminTournaments.playerIdLabelPlaceholder")}
              className={inputClass}
            />
            {playerIdLabelError && <p className="text-red-400 text-xs mt-1">{playerIdLabelError}</p>}
          </div>
        )}

        {selectedPlayerIdType !== "NONE" && (
          <label htmlFor={`${idPrefix}-player-id-required`} className="inline-flex items-center gap-2.5 text-sm text-slate-300 cursor-pointer select-none">
            <input
              id={`${idPrefix}-player-id-required`}
              type="checkbox"
              {...register(field("player_id_required"))}
              className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-blue-500 focus:ring-blue-500"
            />
            <span>{t("adminTournaments.playerIdRequiredLabel")}</span>
          </label>
        )}
      </div>
    </>
  );
}
