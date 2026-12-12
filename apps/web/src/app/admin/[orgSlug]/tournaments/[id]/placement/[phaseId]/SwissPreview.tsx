"use client";

import { useTranslation } from "@/i18n/LanguageContext";
import { swissPreviewPairs } from "@/lib/placementLayout";
import { MatchSlot } from "./PlacementSlots";
import type { PlacementSeeds, SlotActions } from "./placementTypes";

const MATCH_CARD = "bg-[#151722] rounded-lg border border-slate-800/80 shadow-md flex flex-col overflow-hidden text-sm text-slate-400";
const MATCH_HEADER = "px-3 py-1.5 bg-slate-900 border-b border-slate-800/50 flex justify-between items-center text-[10px] font-bold uppercase tracking-wider text-slate-500";

export function SwissPreview({ seeds, onAdd, onRemove }: { seeds: PlacementSeeds } & SlotActions) {
  const { t } = useTranslation();
  const { pairs, byeSeed } = swissPreviewPairs(seeds.length);
  const teamAt = (seed: number) => seeds[seed - 1] ?? null;

  return (
    <div className="flex flex-col gap-6 py-4">
      <div>
        <h3 className="text-sm font-bold text-slate-350 tracking-wide uppercase flex items-center gap-2 mb-2">
          <span className="w-2 h-4 bg-amber-500 rounded-sm inline-block"></span>
          {t("adminPlacement.swissPreviewTitle")}
        </h3>
        <p className="text-xs text-slate-500">{t("adminPlacement.swissPreviewDesc")}</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {pairs.map(([seedA, seedB], idx) => (
          <div key={seedA} className={MATCH_CARD}>
            <div className={MATCH_HEADER}>
              <span>{t("adminPlacement.matchNumber", { number: idx + 1 })}</span>
            </div>
            <MatchSlot seed={seedA} team={teamAt(seedA)} onAdd={onAdd} onRemove={onRemove} bordered />
            <MatchSlot seed={seedB} team={teamAt(seedB)} onAdd={onAdd} onRemove={onRemove} />
          </div>
        ))}

        {byeSeed !== null && (
          <div className={`${MATCH_CARD} md:col-span-2 max-w-md`}>
            <div className={MATCH_HEADER}>
              <span>{t("adminPlacement.byeMatchTitle")}</span>
            </div>
            <MatchSlot seed={byeSeed} team={teamAt(byeSeed)} onAdd={onAdd} onRemove={onRemove} bordered />
            <div className="flex items-center px-3 h-11 bg-slate-900/40 text-slate-500 italic font-semibold">
              {t("adminPlacement.byeExemptLabel")}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
