"use client";

import { useTranslation } from "@/i18n/LanguageContext";
import { BRACKET_FIRST_ROUND_PAIRS, bracketPreviewRounds } from "@/lib/placementLayout";
import { MatchSlot } from "./PlacementSlots";
import type { PlacementSeeds, PlacementTeam, SlotActions } from "./placementTypes";

const BASE_HEIGHT = 116;
const CARD_HEIGHT = 80;

interface BracketPreviewProps extends SlotActions {
  seeds: PlacementSeeds;
  /** Seeds (1-based) qui démarrent en loser bracket. */
  loserSeeds: Readonly<Record<number, boolean>>;
  isDoubleElim: boolean;
}

interface PreviewSlot {
  seed: number | null;
  team: PlacementTeam | null;
}

const TBD_SLOT: PreviewSlot = { seed: null, team: null };

/** Aperçu de l'arbre : seul le premier tour du winner bracket est éditable. */
export function BracketPreview({ seeds, loserSeeds, isDoubleElim, onAdd, onRemove }: BracketPreviewProps) {
  const { t } = useTranslation();
  const totalSlots = seeds.length;
  const pairs = BRACKET_FIRST_ROUND_PAIRS[totalSlots];

  if (!pairs) {
    return (
      <div className="text-slate-400 p-8 text-center bg-slate-900 rounded-xl border border-slate-800">
        {t("adminPlacement.noTreeFormat", { size: totalSlots })}
      </div>
    );
  }

  /** Équipes du premier tour : en winner bracket, les seeds placés en loser n'apparaissent pas. */
  const firstRoundSlots = (matchIdx: number, isLoser: boolean): [PreviewSlot, PreviewSlot] => {
    if (!isLoser) {
      const pair = pairs[matchIdx];
      if (!pair) return [TBD_SLOT, TBD_SLOT];
      const winnerSlotOf = (index: number): PreviewSlot => ({
        seed: index + 1,
        team: loserSeeds[index + 1] ? null : (seeds[index] ?? null),
      });
      return [winnerSlotOf(pair[0]), winnerSlotOf(pair[1])];
    }
    const loserSlotOf = (pairIndex: number): PreviewSlot => {
      const index = pairs[pairIndex]?.find((s) => loserSeeds[s + 1]);
      return index === undefined ? TBD_SLOT : { seed: index + 1, team: seeds[index] ?? null };
    };
    return [loserSlotOf(matchIdx * 2), loserSlotOf(matchIdx * 2 + 1)];
  };

  const renderTree = (title: string, isLoser: boolean) => {
    const rounds = bracketPreviewRounds(totalSlots, isLoser);
    const firstRoundCount = rounds[0] ?? 1;

    return (
      <div className="space-y-4 mb-10">
        <div className="border-b border-slate-800 pb-2 mb-4">
          <h3 className="text-sm font-bold text-slate-300 tracking-wide uppercase flex items-center gap-2">
            <span className={`w-2 h-4 ${isLoser ? "bg-rose-500" : "bg-blue-500"} rounded-sm inline-block`}></span>
            {title}
          </h3>
        </div>

        <div className="overflow-x-auto pb-6 pt-2 custom-scrollbar">
          <div className="flex flex-row gap-12 px-4 h-fit min-w-max items-stretch bg-[#0f111a] rounded-xl border border-slate-800 p-8">
            {rounds.map((matchCount, rIndex) => {
              const round = rIndex + 1;
              const nextCount = rounds[rIndex + 1] ?? 0;
              const prevCount = rounds[rIndex - 1] ?? 0;
              const hasOutgoing = rIndex < rounds.length - 1;
              const isOutgoingStraight = hasOutgoing && nextCount === matchCount;
              const isOutgoingMerge = hasOutgoing && nextCount === matchCount / 2;
              const isIncomingMerge = rIndex > 0 && prevCount === matchCount * 2;
              const wrapperHeight = (firstRoundCount / matchCount) * BASE_HEIGHT;
              const readOnly = isLoser || round > 1;

              return (
                <div key={round} className={`flex flex-col min-w-[240px] w-64 flex-shrink-0 ${readOnly ? "opacity-60 pointer-events-none" : ""}`}>
                  <div className="text-slate-400 text-xs font-bold text-center py-2 uppercase tracking-wider bg-slate-900 border border-slate-800/80 rounded-md mb-6">
                    {isLoser ? t("adminPlacement.loserRound", { round }) : t("stages.roundNumber", { round })}
                  </div>

                  <div className="flex flex-col relative w-full">
                    {Array.from({ length: matchCount }, (_, matchIdx) => {
                      const [slotA, slotB] = round === 1 ? firstRoundSlots(matchIdx, isLoser) : [TBD_SLOT, TBD_SLOT];
                      return (
                        <div
                          key={matchIdx}
                          className="flex flex-col justify-center items-center relative w-full flex-shrink-0"
                          style={{ height: `${wrapperHeight}px` }}
                        >
                          <div className="relative w-full flex-shrink-0" style={{ height: `${CARD_HEIGHT}px` }}>
                            {isIncomingMerge && (
                              <div className="absolute right-full top-1/2 w-6 border-t-2 border-slate-700/60 z-0 pointer-events-none -translate-y-1/2" />
                            )}
                            {isOutgoingStraight && (
                              <div className="absolute left-full top-1/2 w-12 border-t-2 border-slate-700/60 z-0 pointer-events-none -translate-y-1/2" />
                            )}
                            {isOutgoingMerge &&
                              (matchIdx % 2 === 0 ? (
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

                            <div className="h-full bg-[#151722] border border-slate-800/50 rounded-lg shadow-sm flex flex-col overflow-hidden text-sm text-slate-400 relative z-10 w-full">
                              {[slotA, slotB].map((slot, slotIdx) => (
                                <MatchSlot
                                  key={slotIdx}
                                  seed={slot.seed}
                                  team={slot.team}
                                  onAdd={onAdd}
                                  onRemove={onRemove}
                                  readOnly={readOnly}
                                  showLock
                                  heightClass="h-10"
                                  bordered={slotIdx === 0}
                                />
                              ))}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  if (isDoubleElim) {
    return (
      <div className="flex flex-col gap-8">
        {renderTree(t("adminPlacement.winnerBracket"), false)}
        {renderTree(t("adminPlacement.loserBracket"), true)}
      </div>
    );
  }

  return renderTree(t("adminPlacement.singleElimination"), false);
}
