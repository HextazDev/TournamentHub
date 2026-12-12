"use client";

import { BracketTree } from "@/components/bracket/BracketTree";
import { useTranslation } from "@/i18n/LanguageContext";
import type { MatchWithTeams } from "@/types/tournament";

interface AdminBracketViewProps {
  matches: MatchWithTeams[];
  format: string;
  onEditMatch: (match: MatchWithTeams) => void;
}

export function AdminBracketView({ matches, format, onEditMatch }: AdminBracketViewProps) {
  const { t } = useTranslation();
  return (
    <BracketTree
      matches={matches}
      format={format}
      variant="admin"
      emptyState={
        <div className="py-12 text-center flex flex-col items-center">
          <p className="text-slate-400">{t("adminMatches.treeNotGenerated")}</p>
        </div>
      }
      renderMatch={(match, { round }) => <AdminBracketMatch match={match} round={round} onEdit={onEditMatch} />}
    />
  );
}

function AdminBracketMatch({ match, round, onEdit }: { match: MatchWithTeams; round: number; onEdit: (match: MatchWithTeams) => void }) {
  const { t } = useTranslation();
  const isBye = !match.team2_id && round === 1 && Boolean(match.team1_id);
  const isTBD = !match.team1_id && !match.team2_id;
  const isCompleted = (match.status === "COMPLETED" || match.status === "FF") && !isTBD;
  const score1 = match.team1_score ?? 0;
  const score2 = match.team2_score ?? 0;
  const isTeam1Winner = isCompleted && score1 > score2;
  const isTeam2Winner = isCompleted && score2 > score1;

  return (
    <div
      onClick={() => !isTBD && onEdit(match)}
      className={`h-full bg-[#151722] border ${isTBD ? 'border-slate-700/50' : 'border-slate-800/50 cursor-pointer hover:border-blue-400'} rounded-lg shadow-sm flex flex-col overflow-hidden text-sm transition-colors text-slate-400 relative z-10 w-full`}
    >
      <div className="flex items-stretch border-b border-slate-700/50 h-10">
        <div className={`flex-1 px-3 flex flex-col justify-center truncate ${isTeam1Winner ? 'font-bold text-slate-200' : 'font-medium text-slate-500'}`}>
          {match.team1?.name || t("common.tbd")}
        </div>
        {isCompleted && (
          <div className="px-3 border-l border-slate-700/50 flex items-center justify-center font-bold text-slate-300 w-10 shrink-0 bg-[#0f111a]">
            {match.team1_score}
          </div>
        )}
      </div>
      <div className="flex items-stretch h-10">
        <div className={`flex-1 px-3 flex flex-col justify-center truncate ${isTeam2Winner ? 'font-bold text-slate-200' : 'font-medium text-slate-500'}`}>
          {match.team2?.name ? (
            match.team2.name
          ) : isBye ? (
            <span className="text-slate-400 font-bold italic">{t("common.bye")} ({t("common.tbd")})</span>
          ) : t("common.tbd")}
        </div>
        {isCompleted && (
          <div className="px-3 border-l border-slate-700/50 flex items-center justify-center font-bold text-slate-300 w-10 shrink-0 bg-[#0f111a]">
            {match.team2_score}
          </div>
        )}
      </div>
    </div>
  );
}
