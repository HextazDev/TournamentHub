"use client";

import { LeaderboardTable } from "@/components/LeaderboardTable";
import { useTranslation } from "@/i18n/LanguageContext";
import type { MatchWithTeams, PhaseSummary, PhaseTeamRow } from "@/types/tournament";
import { RoundMatchList } from "./RoundMatchList";

interface SwissViewProps {
  phase: PhaseSummary;
  matches: MatchWithTeams[];
  phaseTeams: PhaseTeamRow[];
  onEditMatch: (match: MatchWithTeams) => void;
}

export function SwissView({ phase, matches, phaseTeams, onEditMatch }: SwissViewProps) {
  const { t } = useTranslation();
  return (
    <div className="p-6 md:p-8 flex flex-col gap-8 overflow-y-auto">
      <div>
        <h2 className="text-2xl font-bold text-white mb-2">{t("adminMatches.swissTitle", { name: phase.name })}</h2>
        <p className="text-sm text-slate-500">{t("adminMatches.swissSubtitle")}</p>
      </div>

      <div className="mb-8">
        <LeaderboardTable teams={phaseTeams} matches={matches} settings={phase.settings} />
      </div>

      <RoundMatchList matches={matches} variant="swiss" onEditMatch={onEditMatch} />
    </div>
  );
}
