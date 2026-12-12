"use client";

import { CheckCircle2, Pencil, Trash2, UserPlus, XCircle } from "lucide-react";
import { isSyntheticDiscordId } from "@hub/shared";
import { useTranslation } from "@/i18n/LanguageContext";
import type { AdminTeam } from "./participantTypes";

interface ParticipantsTableProps {
  teams: readonly AdminTeam[];
  onToggleCheckIn: (team: AdminTeam) => void;
  onEdit: (team: AdminTeam) => void;
  onDelete: (team: AdminTeam) => void;
}

export function ParticipantsTable({ teams, onToggleCheckIn, onEdit, onDelete }: ParticipantsTableProps) {
  const { t } = useTranslation();
  const rosterSummary = (team: AdminTeam) =>
    team.team_members.map((m) => m.ingame_name || t("adminParticipants.unnamedPlayer")).join(", ");

  return (
    <div className="bg-slate-800 rounded-xl border border-slate-700 overflow-hidden shadow-lg">
      <table className="w-full text-left">
        <thead className="bg-slate-900/80 text-slate-400 text-sm border-b border-slate-700">
          <tr>
            <th className="px-6 py-4 font-medium uppercase tracking-wider">{t("adminParticipants.teamName")}</th>
            <th className="px-6 py-4 font-medium uppercase tracking-wider">{t("adminParticipants.teamMembers")}</th>
            <th className="px-6 py-4 font-medium uppercase tracking-wider">{t("adminParticipants.checkinStatus")}</th>
            <th className="px-6 py-4 font-medium uppercase tracking-wider text-right">{t("adminParticipants.actions")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-700/50">
          {teams.length === 0 ? (
            <tr>
              <td colSpan={4} className="px-6 py-12 text-center text-slate-500">
                <div className="flex flex-col items-center gap-2">
                  <UserPlus className="w-8 h-8 opacity-50 mb-2" />
                  <span>{t("adminParticipants.noTeamsYet")}</span>
                </div>
              </td>
            </tr>
          ) : (
            teams.map((team) => (
              <tr key={team.id} className="hover:bg-slate-700/30 transition-colors group">
                <td className="px-6 py-4 font-bold text-white flex flex-col gap-1">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-slate-700 border border-slate-600 flex items-center justify-center text-xs text-slate-400">
                      {team.name.substring(0, 2).toUpperCase()}
                    </div>
                    {team.name}
                  </div>
                  {isSyntheticDiscordId(team.captain_discord_id) ? (
                    <span className="text-xs text-slate-400 bg-slate-800/80 px-2 py-0.5 rounded border border-slate-700/60 ml-11 w-max">
                      {t("adminParticipants.noDiscordCaptain")}
                    </span>
                  ) : (
                    <span className="text-xs text-slate-500 font-normal ml-11">{t("adminParticipants.captainIdLabel", { id: team.captain_discord_id })}</span>
                  )}
                </td>
                <td className="px-6 py-4 text-slate-300">
                  {team.team_members && team.team_members.length > 0 ? (
                    <div className="flex flex-col gap-1">
                      <span className="text-sm border border-slate-600 bg-slate-800 px-2 py-1 rounded text-slate-300 w-max">{t("adminParticipants.playerCount", { count: team.team_members.length })}</span>
                      <div className="text-xs text-slate-400 max-w-[200px] truncate" title={rosterSummary(team)}>
                        {rosterSummary(team)}
                      </div>
                    </div>
                  ) : (
                    <span className="text-sm bg-purple-500/10 text-purple-400 px-2 py-1 rounded border border-purple-500/20">{t("adminParticipants.externalAdmin")}</span>
                  )}
                </td>
                <td className="px-6 py-4">
                  {team.is_checked_in ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-green-500/20 text-green-400 border border-green-500/20">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {t("adminParticipants.checkedIn")}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-slate-700/50 text-slate-400 border border-slate-700">
                      <XCircle className="w-3.5 h-3.5" />
                      {t("adminParticipants.pending")}
                    </span>
                  )}
                </td>
                <td className="px-6 py-4 text-right">
                  <div className="flex items-center justify-end gap-3 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                    <button
                      onClick={() => onToggleCheckIn(team)}
                      className={`text-xs px-3 py-1.5 rounded-lg font-bold transition-all ${
                        team.is_checked_in
                          ? "bg-orange-500/10 hover:bg-orange-500/20 text-orange-400 border border-orange-500/20"
                          : "bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 border border-blue-500/20"
                      }`}
                    >
                      {team.is_checked_in ? t("adminParticipants.cancelCheckin") : t("adminParticipants.forceCheckin")}
                    </button>
                    <div className="flex bg-slate-700/50 rounded-lg overflow-hidden border border-slate-600">
                      <button
                        onClick={() => onEdit(team)}
                        className="p-2 hover:bg-blue-500/20 text-slate-300 hover:text-blue-400 transition-colors"
                        title={t("adminParticipants.editTeamTitle")}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <div className="w-px bg-slate-600"></div>
                      <button
                        onClick={() => onDelete(team)}
                        className="p-2 hover:bg-red-500/20 text-slate-300 hover:text-red-400 transition-colors"
                        title={t("adminParticipants.deleteTeamTitle")}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

export function DeleteTeamModal({ team, onConfirm, onClose }: { team: AdminTeam; onConfirm: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-slate-800 rounded-2xl w-full max-w-sm overflow-hidden shadow-2xl border border-red-500/30">
        <div className="p-6 text-center space-y-4">
          <div className="w-16 h-16 bg-red-500/10 rounded-full flex items-center justify-center mx-auto mb-4 border border-red-500/20">
            <Trash2 className="w-8 h-8 text-red-500" />
          </div>
          <h3 className="text-xl font-bold text-white">{t("adminParticipants.deleteTeamModal")}</h3>
          <p className="text-sm text-slate-300">
            {t("adminParticipants.deleteConfirmText", { name: team.name })}
            <br/>
            <span className="text-red-400 block mt-2 text-xs uppercase tracking-wider font-bold">{t("adminParticipants.irreversible")}</span>
          </p>
        </div>

        <div className="flex gap-2 p-4 bg-slate-900/50">
          <button
            onClick={onClose}
            className="flex-1 px-4 py-3 rounded-xl font-bold text-slate-300 hover:bg-slate-700 transition-colors"
          >
            {t("common.cancel")}
          </button>
          <button
            onClick={onConfirm}
            className="flex-1 px-4 py-3 rounded-xl font-bold bg-red-600 hover:bg-red-700 text-white transition-colors flex items-center justify-center gap-2"
          >
            <Trash2 className="w-4 h-4" />
            {t("common.delete")}
          </button>
        </div>
      </div>
    </div>
  );
}
