"use client";

import { useTranslation } from "@/i18n/LanguageContext";
import { snakeGroupSeeds } from "@/lib/placementLayout";
import { GroupSeedSlot } from "./PlacementSlots";
import type { PlacementSeeds, SlotActions } from "./placementTypes";

interface GroupsPreviewProps extends SlotActions {
  seeds: PlacementSeeds;
  groupCount: number;
}

export function GroupsPreview({ seeds, groupCount, onAdd, onRemove }: GroupsPreviewProps) {
  const { t } = useTranslation();
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 auto-rows-max bg-[#0f111a]">
      {snakeGroupSeeds(seeds.length, groupCount).map((groupSeeds, idx) => (
        <div key={idx} className="bg-[#151722] rounded-lg border border-slate-800 shadow-sm overflow-hidden">
          <div className="bg-slate-900 border-b border-slate-800 px-4 py-2 font-bold text-slate-200 text-sm">
            {t("adminPlacement.groupHeader", { number: idx + 1 })}
          </div>
          <div className="p-2 flex flex-col gap-1.5 bg-[#0f111a]">
            {groupSeeds.map((seed) => (
              <GroupSeedSlot key={seed} seed={seed} team={seeds[seed - 1] ?? null} onAdd={onAdd} onRemove={onRemove} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
