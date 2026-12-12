"use client";

import { useState, type FormEvent } from "react";
import { isSyntheticDiscordId } from "@hub/shared";
import { useTranslation } from "@/i18n/LanguageContext";
import {
  ADMIN_ROSTER_OPTIONAL_FROM,
  adminRosterFromMembers,
  emptyAdminRoster,
  type AdminRosterRow,
} from "@/lib/adminRosterForm";
import { CaptainCombobox } from "./CaptainCombobox";
import type { AdminTeam, DiscordGuildMember } from "./participantTypes";

export interface TeamFormValues {
  name: string;
  /** Membre Discord choisi comme capitaine, `null` pour une équipe sans compte Discord. */
  captainId: string | null;
  roster: AdminRosterRow[];
}

interface TeamFormModalProps {
  /** Équipe éditée ; absente pour un ajout manuel. */
  team?: AdminTeam;
  members: readonly DiscordGuildMember[];
  onSubmit: (values: TeamFormValues) => void;
  onClose: () => void;
}

/** Ajout ou édition manuelle d'une équipe par le staff. Monté à l'ouverture : l'état repart de l'équipe éditée. */
export function TeamFormModal({ team, members, onSubmit, onClose }: TeamFormModalProps) {
  const { t } = useTranslation();
  const isEdit = Boolean(team);
  const [name, setName] = useState(team?.name ?? "");
  const [captainId, setCaptainId] = useState<string | null>(
    team && !isSyntheticDiscordId(team.captain_discord_id) ? team.captain_discord_id : null,
  );
  const [roster, setRoster] = useState<AdminRosterRow[]>(() => (team ? adminRosterFromMembers(team.team_members) : emptyAdminRoster()));

  const updateRow = (index: number, patch: Partial<Pick<AdminRosterRow, "ingame_name" | "friend_code">>) => {
    setRoster((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onSubmit({ name, captainId, roster });
  };

  const ingamePlaceholder = (index: number) => {
    const number = index + 1;
    if (index === 0) return t("adminParticipants.ingameNamePlaceholderCaptain", { number });
    if (index >= ADMIN_ROSTER_OPTIONAL_FROM) return t("adminParticipants.ingameNamePlaceholderOptional", { number });
    return t("adminParticipants.ingameNamePlaceholder", { number });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className={`bg-slate-800 rounded-2xl w-full ${isEdit ? "max-w-lg overflow-hidden" : "max-w-2xl max-h-[90vh] overflow-y-auto custom-scrollbar"} shadow-2xl border border-slate-700`}>
        <div className="bg-slate-900 border-b border-slate-700 p-4">
          <h3 className="text-xl font-bold text-white">
            {isEdit ? t("adminParticipants.editTeamModal") : t("adminParticipants.addTeamModal")}
          </h3>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-6">
          <div className="space-y-4">
            <div className="space-y-2">
              <label className="text-sm font-semibold text-slate-400">{t("adminParticipants.teamName")}</label>
              <input
                type="text"
                placeholder={t("adminParticipants.teamNamePlaceholder")}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-3 text-white focus:outline-none focus:border-blue-500"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>

            <CaptainCombobox members={members} captainId={captainId} onChange={setCaptainId} />

            <div className="pt-4 space-y-4">
              <h4 className="text-sm font-semibold text-slate-300 border-b border-slate-700 pb-2">{t("adminParticipants.teamMembers")}</h4>
              {roster.map((row, index) => (
                <div key={index} className="flex flex-col sm:flex-row gap-3">
                  <div className="flex-1">
                    <input
                      type="text"
                      placeholder={ingamePlaceholder(index)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2 text-sm text-white focus:outline-none focus:border-blue-500"
                      value={row.ingame_name}
                      required={row.friend_code.trim().length > 0}
                      onChange={(e) => updateRow(index, { ingame_name: e.target.value })}
                    />
                  </div>
                  <div className="flex-1">
                    <input
                      type="text"
                      placeholder={t(
                        index >= ADMIN_ROSTER_OPTIONAL_FROM
                          ? "adminParticipants.friendCodePlaceholderOptional"
                          : "adminParticipants.friendCodePlaceholder",
                      )}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2 text-sm text-white focus:outline-none focus:border-blue-500"
                      value={row.friend_code}
                      required={row.ingame_name.trim().length > 0}
                      onChange={(e) => updateRow(index, { friend_code: e.target.value })}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex gap-3 justify-end pt-4 border-t border-slate-700">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 rounded-lg font-bold text-slate-300 hover:bg-slate-700 transition-colors"
            >
              {t("common.cancel")}
            </button>
            <button
              type="submit"
              disabled={!name.trim()}
              className={`${isEdit ? "bg-blue-600 hover:bg-blue-700" : "bg-green-600 hover:bg-green-700"} text-white px-5 py-2.5 rounded-lg font-bold disabled:opacity-50 disabled:cursor-not-allowed transition-colors`}
            >
              {t("common.save")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
