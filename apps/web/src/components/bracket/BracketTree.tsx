"use client";

import type { ReactNode } from "react";
import { useTranslation } from "@/i18n/LanguageContext";
import { describeBracketRound, groupMatchesByRound, splitDoubleElimRounds } from "@/lib/matchLists";
import type { MatchWithTeams } from "@/types/tournament";

/**
 * Mise en page d'un arbre à élimination (simple ou double) : colonnes de rondes, connecteurs entre
 * matchs, séparation winner / loser bracket. Le contenu de chaque match est fourni par `renderMatch`
 * (vue admin éditable ou vue publique en temps réel).
 */

export type BracketVariant = "admin" | "public";

const VARIANT_STYLES: Record<
  BracketVariant,
  { baseHeight: number; cardHeight: number; columns: string; row: string; doubleElim: string; single: string }
> = {
  admin: {
    baseHeight: 116,
    cardHeight: 80,
    columns: "flex flex-row gap-12 px-8 h-fit min-w-max items-stretch bg-[#0f111a] rounded-xl border border-slate-800/80 p-8",
    row: "space-y-4 mb-10 px-8",
    doubleElim: "bg-slate-950 flex flex-col gap-2 py-6 overflow-y-auto max-h-[calc(100vh-140px)]",
    single: "overflow-x-auto pb-8 pt-4 custom-scrollbar",
  },
  public: {
    baseHeight: 112,
    cardHeight: 76,
    columns: "flex flex-row gap-12 px-4 min-w-max items-stretch bg-[#0f111a] rounded-xl border border-slate-800 p-8",
    row: "space-y-4 mb-10",
    doubleElim: "flex flex-col gap-2",
    single: "overflow-x-auto pb-6 pt-2 custom-scrollbar",
  },
};

export interface BracketMatchContext {
  round: number;
}

interface BracketTreeProps<M extends MatchWithTeams> {
  matches: readonly M[];
  format: string | null | undefined;
  variant: BracketVariant;
  emptyState: ReactNode;
  renderMatch: (match: M, context: BracketMatchContext) => ReactNode;
}

/** Match de BYE déjà résolu (une seule équipe) : emplacement laissé vide dans l'arbre. */
function isResolvedBye(match: MatchWithTeams): boolean {
  return (match.status === "COMPLETED" || match.status === "BYE") && (!match.team1_id || !match.team2_id);
}

export function BracketTree<M extends MatchWithTeams>({ matches, format, variant, emptyState, renderMatch }: BracketTreeProps<M>) {
  const { t } = useTranslation();
  const styles = VARIANT_STYLES[variant];
  const rounds = new Map(groupMatchesByRound(matches).map(({ round, matches: list }) => [round, list]));
  const roundNumbers = [...rounds.keys()];

  if (roundNumbers.length === 0) return <>{emptyState}</>;

  const roundLabel = (round: number): string => {
    const label = describeBracketRound(format, round);
    switch (label.kind) {
      case "winner":
        return t("stages.winnerRound", { round: label.round });
      case "loser":
        return t("stages.loserRound", { round: label.round });
      case "grandFinal":
        return t("stages.grandFinal");
      case "grandFinalReset":
        return t("stages.grandFinalReset");
      default:
        return t("stages.roundNumber", { round: label.round });
    }
  };

  const renderColumns = (roundsList: number[]) => {
    const firstRoundCount = rounds.get(roundsList[0] ?? 0)?.length ?? 1;

    return (
      <div className={styles.columns}>
        {roundsList.map((round, rIndex) => {
          const roundMatches = rounds.get(round) ?? [];
          const nextRound = roundsList[rIndex + 1];
          const nextCount = nextRound !== undefined ? (rounds.get(nextRound)?.length ?? 0) : 0;
          const prevRound = roundsList[rIndex - 1];
          const prevCount = prevRound !== undefined ? (rounds.get(prevRound)?.length ?? 0) : 0;
          const wrapperHeight = (firstRoundCount / Math.max(roundMatches.length, 1)) * styles.baseHeight;

          const hasOutgoing = rIndex < roundsList.length - 1;
          const isOutgoingStraight = hasOutgoing && nextCount === roundMatches.length;
          const isOutgoingMerge = hasOutgoing && nextCount === roundMatches.length / 2;
          const isIncomingMerge = rIndex > 0 && prevCount === roundMatches.length * 2;

          return (
            <div key={round} className="flex flex-col min-w-[240px] w-64 flex-shrink-0">
              <div className="text-slate-400 text-xs font-bold text-center py-2 uppercase tracking-wider bg-slate-900 border border-slate-800/80 rounded-md mb-6">
                {roundLabel(round)}
              </div>

              <div className="flex flex-col relative w-full">
                {roundMatches.map((match, idx) => (
                  <div
                    key={match.id}
                    className="flex flex-col justify-center items-center relative w-full flex-shrink-0"
                    style={{ height: `${wrapperHeight}px` }}
                  >
                    {!isResolvedBye(match) && (
                      <div className="relative w-full flex-shrink-0" style={{ height: `${styles.cardHeight}px` }}>
                        {isIncomingMerge && (
                          <div className="absolute right-full top-1/2 w-6 border-t-2 border-slate-700/60 z-0 pointer-events-none -translate-y-1/2" />
                        )}
                        {isOutgoingStraight && (
                          <div className="absolute left-full top-1/2 w-12 border-t-2 border-slate-700/60 z-0 pointer-events-none -translate-y-1/2" />
                        )}
                        {isOutgoingMerge &&
                          (idx % 2 === 0 ? (
                            <div
                              className="absolute left-full top-1/2 w-6 border-r-2 border-t-2 border-slate-700/60 rounded-tr-md z-0 pointer-events-none origin-top-left"
                              style={{ height: `${wrapperHeight / 2}px` }}
                            />
                          ) : (
                            <div
                              className="absolute left-full bottom-1/2 w-6 border-r-2 border-b-2 border-slate-700/60 rounded-br-md z-0 pointer-events-none origin-bottom-left"
                              style={{ height: `${wrapperHeight / 2}px` }}
                            />
                          ))}
                        {renderMatch(match, { round })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  const renderRow = (roundsList: number[], title: string) => {
    if (roundsList.length === 0) return null;
    return (
      <div className={styles.row}>
        <div className="border-b border-slate-800 pb-2 mb-4">
          <h3 className="text-sm font-bold text-slate-350 tracking-wide uppercase flex items-center gap-2">
            <span className="w-2 h-4 bg-blue-500 rounded-sm inline-block"></span>
            {title}
          </h3>
        </div>
        <div className="overflow-x-auto pb-6 pt-2 custom-scrollbar">{renderColumns(roundsList)}</div>
      </div>
    );
  };

  if (format === "DOUBLE_ELIM") {
    const { winner, loser } = splitDoubleElimRounds(roundNumbers);
    return (
      <div className={styles.doubleElim}>
        {renderRow(winner, t("stages.winnerBracket"))}
        {renderRow(loser, t("stages.loserBracket"))}
      </div>
    );
  }

  return <div className={styles.single}>{renderColumns(roundNumbers)}</div>;
}
