"use client";

import { useState } from "react";
import { Search, Users } from "lucide-react";
import { LocalizedDate } from "@/components/ui/LocalizedDate";
import { useTranslation } from "@/i18n/LanguageContext";
import type { PlacementTeam } from "./placementTypes";

interface TeamPickerModalProps {
  /** Seed (1-based) de l'emplacement à remplir. */
  seed: number;
  /** Équipes encore non placées. */
  teams: readonly PlacementTeam[];
  onSelect: (team: PlacementTeam) => void;
  onClose: () => void;
}

/** Choix de l'équipe à placer sur un emplacement. Monté à l'ouverture : recherche et sélection repartent à zéro. */
export function TeamPickerModal({ seed, teams, onSelect, onClose }: TeamPickerModalProps) {
  const { t, locale } = useTranslation();
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);
  const filteredTeams = teams.filter((team) => team.name.toLowerCase().includes(searchQuery.toLowerCase()));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
      <div className="bg-slate-900 rounded-xl shadow-2xl shadow-indigo-500/10 w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden border border-slate-800 animate-in fade-in zoom-in-95 duration-200">
        {/* Modal Header */}
        <div className="border-b border-slate-800 px-6 py-5 bg-slate-900 shrink-0">
          <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
            <Users className="w-5 h-5 text-indigo-400" />
            {t("adminPlacement.selectParticipantModal", { seed })}
          </h2>
        </div>

        {/* Modal Controls */}
        <div className="px-6 pt-5 pb-2 shrink-0 flex gap-4 items-center">
          <div className="relative flex-1">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <Search className="h-4 w-4 text-slate-500" />
            </div>
            <input
              type="text"
              className="block w-full pl-10 pr-3 py-2 border border-slate-800 rounded-lg leading-5 bg-slate-950 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm text-slate-200 transition-colors"
              placeholder={t("adminPlacement.searchParticipantPlaceholder")}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <div className="text-sm font-semibold border border-slate-800 bg-slate-950 px-4 py-2 rounded-lg text-slate-400 flex items-center gap-2 shrink-0">
            {t("adminPlacement.unassignedParticipants")}
          </div>
        </div>

        <div className="px-6 py-2 shrink-0">
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              id="dispo"
              checked
              readOnly
              className="w-4 h-4 rounded text-indigo-600 accent-indigo-600 bg-slate-950 border-slate-800"
            />
            <label
              htmlFor="dispo"
              className="text-sm font-semibold text-slate-300"
            >
              {t("adminPlacement.availableCount", { count: teams.length })}
            </label>
          </div>
        </div>

        {/* Modal List */}
        <div className="flex-1 overflow-y-auto bg-slate-950 border-t border-b border-slate-800 custom-scrollbar">
          <table className="min-w-full divide-y divide-slate-800">
            <thead className="bg-slate-900 sticky top-0 z-10 shadow-sm border-b border-slate-850">
              <tr>
                <th
                  scope="col"
                  className="px-6 py-3 text-left text-xs font-bold text-slate-400 uppercase tracking-wider w-12"
                ></th>
                <th
                  scope="col"
                  className="px-6 py-3 text-left text-xs font-bold text-slate-400 uppercase tracking-wider"
                >
                  {t("adminParticipants.teamName")}
                </th>
                <th
                  scope="col"
                  className="px-6 py-3 text-right text-xs font-bold text-slate-400 uppercase tracking-wider"
                >
                  {t("adminPlacement.creationDate")}
                </th>
                <th
                  scope="col"
                  className="px-6 py-3 text-center text-xs font-bold text-slate-400 uppercase tracking-wider"
                >
                  Seed
                </th>
              </tr>
            </thead>
            <tbody className="bg-slate-950 divide-y divide-slate-800/40">
              {filteredTeams.length === 0 ? (
                <tr>
                  <td
                    colSpan={4}
                    className="px-6 py-8 text-center text-slate-500"
                  >
                    {t("adminPlacement.noParticipantFound")}
                  </td>
                </tr>
              ) : (
                filteredTeams.map((team) => (
                  <tr
                    key={team.id}
                    onClick={() => setSelectedTeamId(team.id)}
                    className={`cursor-pointer transition-colors ${selectedTeamId === team.id ? "bg-indigo-500/10 border-l-4 border-l-indigo-500" : "hover:bg-slate-900/40 border-l-4 border-l-transparent"}`}
                  >
                    <td className="px-6 py-4 whitespace-nowrap text-center">
                      <input
                        type="radio"
                        checked={selectedTeamId === team.id}
                        onChange={() => setSelectedTeamId(team.id)}
                        className="w-4 h-4 text-indigo-600 accent-indigo-600 focus:ring-indigo-500 cursor-pointer"
                      />
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm font-bold text-white">
                      {team.name}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-400 text-right">
                      <LocalizedDate
                        value={team.created_at}
                        locale={locale}
                        options={{ dateStyle: "short", timeStyle: "medium" }}
                      />
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 text-center font-mono">
                      -
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-4 bg-slate-900 flex items-center justify-between shrink-0 border-t border-slate-800">
          <button
            onClick={onClose}
            className="px-6 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg font-bold shadow-md transition-colors flex items-center gap-2 border border-slate-700 cursor-pointer"
          >
            {t("common.cancel")}
          </button>
          <button
            onClick={() => {
                  const team = teams.find((candidate) => candidate.id === selectedTeamId);
                  if (team) onSelect(team);
                }}
            disabled={!selectedTeamId}
            className="px-8 py-2.5 bg-gradient-to-r from-emerald-600 to-green-600 hover:from-emerald-500 hover:to-green-500 disabled:from-slate-800 disabled:to-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed text-white rounded-lg font-bold shadow-lg transition-all cursor-pointer"
          >
            {t("common.save")}
          </button>
        </div>
      </div>
    </div>
  );
}
