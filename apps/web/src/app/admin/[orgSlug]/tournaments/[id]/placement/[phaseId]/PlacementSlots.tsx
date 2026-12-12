"use client";

import { Lock, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "@/i18n/LanguageContext";
import type { PlacementTeam, SlotActions } from "./placementTypes";

/** Emplacement compact d'une poule (aperçu des groupes). */
export function GroupSeedSlot({ seed, team, onAdd, onRemove }: { seed: number; team: PlacementTeam | null } & SlotActions) {
  const { t } = useTranslation();

  if (!team) {
    return (
      <div
        onClick={() => onAdd(seed)}
        className="flex items-center gap-2 p-1.5 cursor-pointer hover:bg-slate-800/40 transition-colors border border-transparent hover:border-slate-700/50 group rounded"
      >
        <div className="flex-shrink-0 text-green-500 font-bold group-hover:scale-110 transition-transform">
          <Plus className="w-4 h-4" strokeWidth={3} />
        </div>
        <span className="text-slate-500 text-xs font-medium uppercase tracking-wider">{t("adminPlacement.emptySlot")}</span>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between p-1.5 border border-slate-800/50 shadow-sm bg-[#1e2030] rounded group">
      <div className="flex items-center gap-2 overflow-hidden">
        <div className="flex-shrink-0 w-5 text-center text-xs font-bold text-slate-500">(#{seed})</div>
        <span className="text-slate-200 text-sm font-bold truncate">{team.name}</span>
      </div>
      <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
        <button
          onClick={(e) => {
            e.stopPropagation();
            onRemove(seed);
          }}
          className="text-slate-500 hover:text-red-400 p-1"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
        <div className="text-slate-500 p-1">
          <Lock className="w-3.5 h-3.5" />
        </div>
      </div>
    </div>
  );
}

interface MatchSlotProps extends SlotActions {
  /** Seed de l'emplacement ; `null` = adversaire encore inconnu (TBD). */
  seed: number | null;
  team: PlacementTeam | null;
  /** Emplacement en lecture seule (tours suivants, loser bracket). */
  readOnly?: boolean;
  /** Icône cadenas (aperçu d'arbre). */
  showLock?: boolean;
  heightClass?: string;
  bordered?: boolean;
}

/** Ligne d'équipe d'un match d'aperçu (Suisse, BYE, premier tour d'arbre). */
export function MatchSlot({
  seed,
  team,
  onAdd,
  onRemove,
  readOnly = false,
  showLock = false,
  heightClass = "h-11",
  bordered = false,
}: MatchSlotProps) {
  const { t } = useTranslation();
  const isTBD = seed === null;
  const isEmpty = isTBD || !team;
  const canEdit = !isTBD && !readOnly;

  return (
    <div className={`flex items-stretch ${heightClass} w-full relative ${bordered ? "border-b border-slate-800/50" : ""}`}>
      {isEmpty ? (
        <button
          onClick={() => canEdit && onAdd(seed)}
          disabled={!canEdit}
          className={`flex-1 px-3 text-left ${canEdit ? "hover:bg-slate-800/30" : "cursor-default"} transition-colors flex items-center justify-between group h-full`}
        >
          <span className="text-slate-500 font-semibold text-xs">
            {isTBD ? t("common.tbd") : t("adminPlacement.emptySlotWithSeed", { seed })}
          </span>
          {canEdit && <Plus className="w-3.5 h-3.5 text-green-500 opacity-0 group-hover:opacity-100" strokeWidth={3} />}
        </button>
      ) : (
        <div className="flex-1 px-3 flex items-center justify-between bg-[#151722] group h-full">
          <div className="flex items-center gap-2 truncate">
            <span className="text-slate-500 text-xs font-bold">(#{seed})</span>
            <span className="font-bold truncate text-sm text-slate-200">{team.name}</span>
          </div>
          {!readOnly && (
            <button
              onClick={() => onRemove(seed)}
              className="text-slate-500 hover:text-red-400 opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-red-500/10 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}
      {showLock && (
        <div className="absolute right-2 top-1/2 -translate-y-1/2 opacity-20 pointer-events-none text-slate-400">
          <Lock className="w-3 h-3" />
        </div>
      )}
    </div>
  );
}
