"use client";

import { useState } from "react";
import { ArrowLeft, Check, Users } from "lucide-react";
import { LeaderboardTable } from "@/components/LeaderboardTable";
import { useTranslation } from "@/i18n/LanguageContext";
import type { GroupRow, MatchWithTeams, PhaseSummary, PhaseTeamRow } from "@/types/tournament";
import { RoundMatchList } from "./RoundMatchList";

interface GroupsViewProps {
  phase: PhaseSummary;
  matches: MatchWithTeams[];
  phaseTeams: PhaseTeamRow[];
  groups: GroupRow[];
  onEditMatch: (match: MatchWithTeams) => void;
}

/** Poules (round robin) : grille des groupes, puis classement et rondes du groupe choisi. */
export function GroupsView({ phase, matches, phaseTeams, groups, onEditMatch }: GroupsViewProps) {
  const { t } = useTranslation();
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);

  if (selectedGroup === null) {
    const displayGroups: GroupRow[] = groups.length
      ? groups
      : Array.from({ length: phase.max_groups || 1 }, (_, i) => ({ id: String(i + 1), name: t("stages.groupNumber", { number: i + 1 }) }));

    return (
      <div className="p-6 md:p-8">
        <h2 className="text-2xl font-bold text-white mb-6">{t("adminMatches.groupsTitle")}</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-6">
          {displayGroups.map((g, i) => (
            <div
              key={g.id}
              onClick={() => setSelectedGroup(g.id)}
              className="bg-slate-900 border border-slate-800 rounded-xl p-6 cursor-pointer hover:border-blue-500 hover:bg-slate-800 transition-all flex flex-col items-center justify-center group shadow-md"
            >
              <div className="w-12 h-12 rounded-full bg-blue-500/10 text-blue-400 flex items-center justify-center mb-4 group-hover:scale-110 transition-transform">
                <Users className="w-6 h-6" />
              </div>
              <h3 className="text-lg font-bold text-white">{g.name || t("stages.groupNumber", { number: i + 1 })}</h3>
              <span className="text-sm text-slate-500 mt-2">{t("adminMatches.clickToViewDetails")}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const groupMatches = matches.filter((m) => String(m.group_id) === String(selectedGroup));
  const groupTeams = phaseTeams.filter((pt) => String(pt.group_id) === String(selectedGroup));

  return (
    <div className="p-6 md:p-8 flex flex-col gap-8">
      <div className="flex items-center justify-between">
        <button onClick={() => setSelectedGroup(null)} className="flex items-center gap-2 text-blue-400 hover:text-blue-300 font-bold transition-colors">
          <ArrowLeft className="w-5 h-5" /> {t("adminMatches.backToGroups")}
        </button>
        <div className="flex gap-2">
          <button className="bg-slate-800 hover:bg-slate-700 text-white px-4 py-2 text-sm font-bold rounded shadow-sm border border-slate-700">{t("adminMatches.manualTiebreak")}</button>
          <button className="bg-green-600 hover:bg-green-500 text-white px-4 py-2 text-sm font-bold rounded shadow-sm flex items-center gap-2">
            <Check className="w-4 h-4" /> {t("adminMatches.validate")}
          </button>
        </div>
      </div>

      <div className="mb-8">
        <LeaderboardTable teams={groupTeams} matches={groupMatches} settings={phase.settings} />
      </div>

      <RoundMatchList matches={groupMatches} variant="groups" onEditMatch={onEditMatch} />
    </div>
  );
}
