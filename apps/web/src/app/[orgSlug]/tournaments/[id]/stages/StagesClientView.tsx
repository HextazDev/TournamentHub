"use client";

import { useState, useMemo } from "react";
import { GitCommit } from "lucide-react";
import { LeaderboardTable } from "@/components/LeaderboardTable";
import { useRouter } from "next/navigation";
import { useSupabaseSubscription } from "@/hooks/useSupabaseSubscription";
import { useRealtimeMatches } from "@/hooks/useRealtimeMatches";
import { RealtimeBadge } from "@/components/RealtimeBadge";
import { useTranslation } from "@/i18n/LanguageContext";
import { BracketTree } from "@/components/bracket/BracketTree";
import { groupMatchesByRound } from "@/lib/matchLists";
import type { MatchWithTeams, PhaseSummary, PhaseTeamRow } from "@/types/tournament";

interface StagesClientViewProps {
  phases: PhaseSummary[];
  matches: MatchWithTeams[];
  phaseTeams: PhaseTeamRow[];
}

export function StagesClientView({ phases, matches: initialMatches, phaseTeams }: StagesClientViewProps) {
  const router = useRouter();
  const { t } = useTranslation();
  const sortedPhases = [...phases].sort((a, b) => a.phase_order - b.phase_order);
  const [activePhaseId, setActivePhaseId] = useState<string | null>(sortedPhases[0]?.id || null);
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const [groupTab, setGroupTab] = useState<"ranking" | "rounds">("ranking");

  const { matches, recentlyUpdatedMatchId, isConnected } = useRealtimeMatches({
    initialMatches,
    phaseId: activePhaseId || undefined,
  });

  useSupabaseSubscription({
    table: "phase_teams",
    onChange: () => router.refresh()
  });

  const activePhase = phases.find(p => p.id === activePhaseId);

  const phaseMatches = matches.filter(m => m.phase_id === activePhaseId);

  const isBracket = activePhase?.format === "SINGLE_ELIM" || activePhase?.format === "DOUBLE_ELIM";

  // Group phase logic
  const groupsInPhase = useMemo(() => {
    if (isBracket || activePhase?.format === "SWISS") return [];
    
    const explicitGroupIds = new Set(
      phaseMatches.map((m) => m.group_id).filter((id): id is string => Boolean(id)),
    );
    if (explicitGroupIds.size > 0) {
      return Array.from(explicitGroupIds).sort();
    }

    const count = activePhase?.max_groups || 1;
    return Array.from({ length: count }).map((_, i) => String(i + 1));
  }, [activePhase, phaseMatches, isBracket]);

  // Groupe affiché : celui choisi s'il existe dans la phase active, sinon le premier (dérivé, sans setState).
  const currentGroupId =
    activeGroupId && groupsInPhase.includes(activeGroupId) ? activeGroupId : (groupsInPhase[0] ?? null);

  const activeGroupMatches = useMemo(() => {
    if (phaseMatches.some(m => m.group_id)) {
      return phaseMatches.filter(m => String(m.group_id) === String(currentGroupId));
    }
    return phaseMatches;
  }, [phaseMatches, currentGroupId]);

  const renderBracket = () => (
    <BracketTree
      matches={phaseMatches}
      format={activePhase?.format}
      variant="public"
      emptyState={
        <div className="py-12 text-center flex flex-col items-center">
          <GitCommit className="w-12 h-12 text-slate-600 mb-4 rotate-90" />
          <p className="text-slate-400">{t("stages.bracketNotGenerated")}</p>
        </div>
      }
      renderMatch={(match, { round }) => (
        <PublicBracketMatch match={match} round={round} isHighlighted={recentlyUpdatedMatchId === match.id} />
      )}
    />
  );

  const renderGroup = () => {
    // Collect `phase_teams` and pass them to LeaderboardTable
    const currentGroupPhaseTeams = phaseTeams.filter((pt) =>
      pt.phase_id === activePhaseId &&
      (activePhase?.format === "SWISS" ? true : (currentGroupId ? pt.group_id === currentGroupId : true))
    );

    const rounds = groupMatchesByRound(activeGroupMatches);

    return (
      <div className="space-y-6">
        {/* Sub Navigation Group */}
        {groupsInPhase.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-6">
            {groupsInPhase.map((gId, index) => (
              <button
                key={gId}
                onClick={() => setActiveGroupId(gId)}
                className={`px-4 py-2 text-sm font-semibold rounded transition-colors ${
                  currentGroupId === gId
                    ? "bg-blue-600 text-white"
                    : "bg-[#151722] text-slate-400 border border-slate-800/50 hover:bg-slate-800"
                }`}
              >
                {t("stages.groupNumber", { number: index + 1 })}
              </button>
            ))}
          </div>
        )}

        {/* Group Tabs: Classement vs Tours */}
        <div className="flex gap-1 border-b border-slate-800/80 mb-6">
          <button
            onClick={() => setGroupTab("ranking")}
            className={`px-4 py-2 text-sm font-semibold border-b-2 transition-colors ${
              groupTab === "ranking"
                ? "border-blue-500 text-slate-200"
                : "border-transparent text-slate-500 hover:text-slate-300"
            }`}
          >
            {t("stages.ranking")}
          </button>
          <button
            onClick={() => setGroupTab("rounds")}
            className={`px-4 py-2 text-sm font-semibold border-b-2 transition-colors ${
              groupTab === "rounds"
                ? "border-blue-500 text-slate-200"
                : "border-transparent text-slate-500 hover:text-slate-300"
            }`}
          >
            {t("stages.rounds")}
          </button>
        </div>

        {groupTab === "ranking" ? (
          <LeaderboardTable teams={currentGroupPhaseTeams} matches={activeGroupMatches} settings={activePhase?.settings} />
        ) : (
          <div className="space-y-8">
            {rounds.map(({ round: roundNum, matches: roundMatches }) => (
              <div key={roundNum} className="space-y-3">
                <div className="text-xs text-slate-500 uppercase tracking-wide font-bold mb-2">{t("stages.roundNumber", { round: roundNum })}</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {roundMatches.map((match) => {
                    const isCompleted = match.status === "COMPLETED" || match.status === "FF";
                    const isTeam1Winner = isCompleted && (match.team1_score ?? 0) > (match.team2_score ?? 0);
                    const isTeam2Winner = isCompleted && (match.team2_score ?? 0) > (match.team1_score ?? 0);

                    return (
                      <div key={match.id} className="bg-[#151722] border border-slate-800/80 rounded flex overflow-hidden font-mono text-sm">
                        <div className="flex flex-col w-full">
                          <div className={`flex justify-between items-center p-2.5 border-b border-slate-800/40 ${isTeam1Winner ? 'bg-slate-800/30 text-slate-200' : 'text-slate-400'}`}>
                            <span className="truncate mr-4">{match.team1?.name || t("common.tbd")}</span>
                            <div className="flex items-center gap-3 shrink-0">
                               {isCompleted ? <span className="font-bold">{match.team1_score}</span> : <span>-</span>}
                               {isTeam1Winner && <span className="w-5 h-5 flex items-center justify-center bg-green-500/20 text-green-400 rounded text-[10px] font-bold">{t("common.win")}</span>}
                               {!isTeam1Winner && isCompleted && <span className="w-5 h-5 flex items-center justify-center bg-slate-800 text-slate-500 rounded text-[10px] font-bold">{t("common.loss")}</span>}
                            </div>
                          </div>
                          <div className={`flex justify-between items-center p-2.5 ${isTeam2Winner ? 'bg-slate-800/30 text-slate-200' : 'text-slate-400'}`}>
                            <span className="truncate mr-4">{match.team2?.name || t("common.tbd")}</span>
                            <div className="flex items-center gap-3 shrink-0">
                               {isCompleted ? <span className="font-bold">{match.team2_score}</span> : <span>-</span>}
                               {isTeam2Winner && <span className="w-5 h-5 flex items-center justify-center bg-green-500/20 text-green-400 rounded text-[10px] font-bold">{t("common.win")}</span>}
                               {!isTeam2Winner && isCompleted && <span className="w-5 h-5 flex items-center justify-center bg-slate-800 text-slate-500 rounded text-[10px] font-bold">{t("common.loss")}</span>}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="bg-[#0f111a] text-slate-200">
      {/* Top Phase Navigation */}
      <div className="flex flex-wrap justify-between items-center gap-4 mb-8 pb-4 border-b border-slate-800/50">
        <div className="flex flex-wrap gap-2 items-center">
          {sortedPhases.map((phase) => (
            <button
              key={phase.id}
              onClick={() => {
                setActivePhaseId(phase.id);
                setGroupTab("ranking");
              }}
              className={`px-4 py-1.5 text-sm font-semibold transition-colors ${
                activePhaseId === phase.id
                  ? "text-blue-400 border-b-2 border-blue-400 pb-1"
                  : "text-slate-500 hover:text-slate-300"
              }`}
            >
              {phase.name}
            </button>
          ))}
        </div>
        <RealtimeBadge isLive={isConnected} />
      </div>

      <div className="mt-4">
        {isBracket ? renderBracket() : renderGroup()}
      </div>
    </div>
  );
}

function PublicBracketMatch({ match, round, isHighlighted }: { match: MatchWithTeams; round: number; isHighlighted: boolean }) {
  const { t } = useTranslation();
  const isBye = !match.team2_id && round === 1 && Boolean(match.team1_id);
  const isCompleted = match.status === "COMPLETED" || match.status === "FF";
  const score1 = match.team1_score ?? 0;
  const score2 = match.team2_score ?? 0;
  const isTeam1Winner = isCompleted && score1 > score2;
  const isTeam2Winner = isCompleted && score2 > score1;

  return (
    <div className={`h-full bg-[#151722] rounded-md overflow-hidden flex flex-col shadow-sm transition-all duration-500 text-sm font-mono cursor-pointer relative z-10 w-full ${isHighlighted ? 'border-2 border-emerald-500 ring-2 ring-emerald-500/50 shadow-emerald-500/30 bg-emerald-950/20' : 'border border-slate-800/80 hover:border-slate-600/80'}`}>
      <div className={`flex justify-between items-center p-2 border-b border-slate-800/50 ${isTeam1Winner ? 'bg-slate-800/30' : ''}`}>
        <span className={`truncate mr-2 ${isTeam1Winner ? 'text-slate-200 font-bold' : match.team1?.name ? 'text-slate-400' : 'text-slate-600 italic'}`}>
          {match.team1?.name || t("common.tbd")}
        </span>
        <span className={`font-bold ${isTeam1Winner ? 'text-green-400' : isCompleted ? 'text-slate-500' : 'text-slate-600'}`}>
          {isCompleted ? score1 : "-"}
        </span>
      </div>
      <div className={`flex justify-between items-center p-2 ${isTeam2Winner ? 'bg-slate-800/30' : ''}`}>
        <span className={`truncate mr-2 ${isTeam2Winner ? 'text-slate-200 font-bold' : match.team2?.name ? 'text-slate-400' : 'text-slate-600 italic'}`}>
          {match.team2?.name ? (
            match.team2.name
          ) : isBye ? (
            <span className="text-slate-400 font-bold italic">{t("common.bye")} ({t("common.tbd")})</span>
          ) : t("common.tbd")}
        </span>
        <span className={`font-bold ${isTeam2Winner ? 'text-green-400' : isCompleted ? 'text-slate-500' : 'text-slate-600'}`}>
          {isCompleted ? score2 : "-"}
        </span>
      </div>
    </div>
  );
}
