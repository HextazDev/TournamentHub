"use client";

import { groupMatchesByRound } from "@/lib/matchLists";
import { useTranslation } from "@/i18n/LanguageContext";
import type { MatchWithTeams } from "@/types/tournament";

interface RoundMatchListProps {
  matches: readonly MatchWithTeams[];
  /** Ronde Suisse : en-tête dédié, BYE affiché comme exemption et non éditable. */
  variant: "groups" | "swiss";
  onEditMatch: (match: MatchWithTeams) => void;
}

/** Matchs d'une poule ou d'une phase Suisse, regroupés par ronde (vue admin, éditables au clic). */
export function RoundMatchList({ matches, variant, onEditMatch }: RoundMatchListProps) {
  const { t } = useTranslation();
  const isSwiss = variant === "swiss";

  return (
    <div className="flex flex-col gap-6">
      {groupMatchesByRound(matches).map(({ round, matches: roundMatches }) => (
        <div key={round} className="flex flex-col gap-3">
          <h4 className="text-xl font-bold text-slate-400">
            {t(isSwiss ? "adminMatches.swissRoundHeader" : "adminMatches.roundHeader", { round })}
          </h4>
          <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
            {roundMatches.map((match) => {
              const isBye = isSwiss && match.status === "BYE";
              const isCompleted = match.status === "COMPLETED" || match.status === "FF" || isBye;
              // Poule : un match sans ses deux équipes est en attente ; Suisse : seulement sans aucune équipe.
              const isPending = isSwiss ? !match.team1_id && !match.team2_id : !match.team1_id || !match.team2_id;
              const score1 = match.team1_score ?? 0;
              const score2 = match.team2_score ?? 0;
              const borderClass = isPending
                ? "border-slate-700/50 opacity-50 cursor-not-allowed"
                : isBye
                  ? "border-slate-700/30 cursor-default opacity-85"
                  : "border-slate-800/50 cursor-pointer hover:border-blue-400";

              return (
                <div
                  key={match.id}
                  onClick={() => !isPending && !isBye && onEditMatch(match)}
                  className={`bg-[#151722] rounded border ${borderClass} shadow-sm flex flex-col overflow-hidden transition-colors`}
                >
                  <div className="flex items-center justify-between p-3 border-b border-slate-700/50">
                    <span className={`text-sm font-semibold truncate ${score1 > score2 || isBye ? 'text-white' : 'text-slate-500'}`}>
                      {match.team1?.name || t("common.tbd")}
                    </span>
                    {isCompleted && <span className="text-sm font-bold ml-2">{match.team1_score}</span>}
                  </div>
                  <div className="flex items-center justify-between p-3">
                    <span className={`text-sm font-semibold truncate ${score2 > score1 ? 'text-white' : 'text-slate-500'}`}>
                      {isBye ? (
                        <span className="text-slate-400 font-bold italic">{t("adminMatches.byeExempt")}</span>
                      ) : (
                        match.team2?.name || t("common.tbd")
                      )}
                    </span>
                    {isCompleted && !isBye && <span className="text-sm font-bold ml-2">{match.team2_score}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
