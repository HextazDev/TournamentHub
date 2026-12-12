"use client";

import type { UseFormRegister } from "react-hook-form";
import type { AutomationCheckinMode } from "@hub/shared";
import { useTranslation } from "@/i18n/LanguageContext";
import type { SettingsFormValues } from "./settingsForm";

const INPUT_CLASS =
  "w-full bg-slate-900/80 border border-slate-700 rounded-lg p-3 text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all outline-none";

/** Date de début et, pour un check-in automatique, sa fenêtre d'ouverture. */
export function TournamentDatesSection({
  register,
  checkinMode,
}: {
  register: UseFormRegister<SettingsFormValues>;
  checkinMode: AutomationCheckinMode;
}) {
  const { t } = useTranslation();

  return (
    <>
      <h2 className="text-xl font-bold text-white mb-4">{t("adminSettingsPage.datesSection")}</h2>

      <div className="space-y-6">
        <div className="space-y-3">
          <label className="block text-sm font-semibold text-slate-300">{t("adminSettingsPage.startDate")}</label>
          <input type="datetime-local" {...register("start_at")} className={INPUT_CLASS} />
        </div>

        {checkinMode === "DISABLED" ? (
          <div className="bg-purple-950/20 border border-purple-900/40 rounded-xl p-4 text-xs text-purple-300">
            {t("adminSettingsPage.checkinDatesNotRequired")}
          </div>
        ) : checkinMode === "REQUIRED_MANUAL" ? (
          <div className="bg-amber-950/20 border border-amber-900/40 rounded-xl p-4 text-xs text-amber-300">
            {t("adminSettingsPage.checkinDatesManualNotRequired")}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-3">
              <label className="block text-sm font-semibold text-slate-300">{t("adminSettingsPage.checkinStart")}</label>
              <input type="datetime-local" {...register("checkin_start_at")} className={INPUT_CLASS} />
            </div>
            <div className="space-y-3">
              <label className="block text-sm font-semibold text-slate-300">{t("adminSettingsPage.checkinEnd")}</label>
              <input type="datetime-local" {...register("checkin_end_at")} className={INPUT_CLASS} />
            </div>
          </div>
        )}
      </div>
    </>
  );
}
