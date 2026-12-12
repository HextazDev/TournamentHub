"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, FastForward, Loader2 } from "lucide-react";
import { getPhaseCompletionState, type AutomationBracketProgression } from "@hub/shared";
import { botApiFetch } from "@/utils/api";
import { useSupabaseSubscription } from "@/hooks/useSupabaseSubscription";
import { useToast } from "@/context/ToastContext";
import { useTranslation } from "@/i18n/LanguageContext";
import { getErrorMessage, readApiError } from "@/utils/errors";
import type { GroupRow, MatchWithTeams, PhaseSummary, PhaseTeamRow } from "@/types/tournament";
import { AdminBracketView } from "./AdminBracketView";
import { GroupsView } from "./GroupsView";
import { MatchEditModal } from "./MatchEditModal";
import { SwissView } from "./SwissView";

interface PhaseMatchesClientProps {
  guildId: string;
  phase: PhaseSummary;
  initialMatches: MatchWithTeams[];
  phaseTeams: PhaseTeamRow[];
  dbGroups: GroupRow[];
  bracketProgression?: AutomationBracketProgression;
}

interface AdvanceResponse {
  advancedCount?: number;
  nextRoundGenerated?: boolean;
  nextRound?: number;
}

export function PhaseMatchesClient({
  guildId,
  phase,
  initialMatches,
  phaseTeams,
  dbGroups,
  bracketProgression = "AUTO",
}: PhaseMatchesClientProps) {
  const router = useRouter();
  const { toast } = useToast();
  const { t } = useTranslation();
  const [selectedMatch, setSelectedMatch] = useState<MatchWithTeams | null>(null);
  const [isAdvancing, setIsAdvancing] = useState(false);

  useSupabaseSubscription({ table: "matches", onChange: () => router.refresh() });
  useSupabaseSubscription({ table: "phase_teams", onChange: () => router.refresh() });

  const isGroups = phase.format === "ROUND_ROBIN";

  // AUTO-05 (#21) : en Suisse, la phase n'est terminée que lorsque la dernière ronde prévue est jouée.
  const { totalMatches, completedMatches, isFinished: isPhaseFinished } = getPhaseCompletionState(phase, initialMatches);

  const handleManualAdvance = async () => {
    setIsAdvancing(true);
    try {
      const res = await botApiFetch(`/api/phases/${phase.id}/advance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ guildId }),
      });
      if (!res.ok) {
        throw new Error((await readApiError(res)) ?? t("adminMatches.advanceError"));
      }
      const data = (await res.json()) as AdvanceResponse;
      if (data.nextRoundGenerated && typeof data.nextRound === "number") {
        toast.success(t("adminMatches.advanceSwissSuccess", { round: data.nextRound }));
      } else if ((data.advancedCount ?? 0) > 0) {
        toast.success(t("adminMatches.advanceSuccess", { count: data.advancedCount ?? 0 }));
      } else {
        toast.info(t("adminMatches.advanceNonePending"));
      }
      router.refresh();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err) ?? t("adminMatches.advanceError"));
    } finally {
      setIsAdvancing(false);
    }
  };

  const renderContent = () => {
    if (phase.format === "SWISS") {
      return <SwissView phase={phase} matches={initialMatches} phaseTeams={phaseTeams} onEditMatch={setSelectedMatch} />;
    }
    if (isGroups) {
      return (
        <GroupsView phase={phase} matches={initialMatches} phaseTeams={phaseTeams} groups={dbGroups} onEditMatch={setSelectedMatch} />
      );
    }
    return <AdminBracketView matches={initialMatches} format={phase.format} onEditMatch={setSelectedMatch} />;
  };

  return (
    <div className="relative flex-1 flex flex-col bg-slate-950">
      {isPhaseFinished && (
        <div className="bg-green-500/10 border-b border-green-500/20 px-6 py-3 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3 text-green-400">
            <Check className="w-5 h-5" />
            <p className="font-semibold text-sm">
              {t("adminMatches.phaseCompletedBanner", { completed: completedMatches, total: totalMatches })}
            </p>
          </div>
        </div>
      )}

      {/* Avancement manuel du bracket / de la ronde Suisse (AUTO-05 / #21) */}
      {bracketProgression === "MANUAL" && !isGroups && !isPhaseFinished && totalMatches > 0 && (
        <div className="bg-amber-500/10 border-b border-amber-500/25 px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <p className="text-sm text-amber-200 font-medium">{t("adminMatches.manualAdvanceBanner")}</p>
          <button
            type="button"
            onClick={handleManualAdvance}
            disabled={isAdvancing}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-sm font-bold transition-colors disabled:opacity-50 cursor-pointer"
          >
            {isAdvancing ? <Loader2 className="w-4 h-4 animate-spin" /> : <FastForward className="w-4 h-4" />}
            {isAdvancing ? t("adminMatches.advancing") : t("adminMatches.manualAdvanceButton")}
          </button>
        </div>
      )}

      <div className="flex-1 overflow-hidden flex flex-col">{renderContent()}</div>

      {selectedMatch && (
        <MatchEditModal
          key={selectedMatch.id}
          match={selectedMatch}
          phaseFormat={phase.format}
          guildId={guildId}
          onClose={() => setSelectedMatch(null)}
        />
      )}
    </div>
  );
}
