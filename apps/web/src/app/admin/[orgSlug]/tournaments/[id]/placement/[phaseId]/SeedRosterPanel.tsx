"use client";

import { Loader2, Plus, RotateCcw, Save, Trash2, Users, Wand2 } from "lucide-react";
import { useTranslation } from "@/i18n/LanguageContext";
import type { PlacementSeeds, SlotActions } from "./placementTypes";

interface SeedRosterPanelProps extends SlotActions {
  seeds: PlacementSeeds;
  activeSlots: number;
  isDoubleElim: boolean;
  loserSeeds: Readonly<Record<number, boolean>>;
  onToggleLoser: (seed: number) => void;
  onAutoFill: () => void;
  onReset: () => void;
  onSave: () => void;
  isSaving: boolean;
}

/** Colonne de gauche : liste des seeds à remplir et actions (remplissage auto, réinitialisation, sauvegarde). */
export function SeedRosterPanel({
  seeds,
  activeSlots,
  isDoubleElim,
  loserSeeds,
  onToggleLoser,
  onAdd,
  onRemove,
  onAutoFill,
  onReset,
  onSave,
  isSaving,
}: SeedRosterPanelProps) {
  const { t } = useTranslation();
  const placedCount = seeds.filter((s) => s !== null).length;

  return (
    <div className="col-span-12 lg:col-span-4 bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-xl flex flex-col h-[50vh] lg:h-[calc(100vh-12rem)] shrink-0 lg:shrink">
      <div className="px-5 py-4 border-b border-slate-800 bg-slate-800/50 flex justify-between items-center shrink-0">
        <h2 className="text-lg font-bold text-white flex items-center gap-2">
          <Users className="w-5 h-5 text-blue-400" />
          {t("adminPlacement.rosterTitle")}
        </h2>
        <span className="bg-blue-500/20 text-blue-400 text-xs font-bold px-2 py-1 rounded">
          {placedCount} / {activeSlots}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-2 custom-scrollbar">
        {Array.from({ length: activeSlots }, (_, index) => {
          const seed = index + 1;
          const team = seeds[index] ?? null;

          return (
            <div
              key={seed}
              className={`flex items-center gap-3 p-3 rounded-lg border transition-colors ${
                team ? "bg-slate-800 border-slate-700" : "bg-slate-900 border-slate-800 hover:border-slate-700 border-dashed cursor-pointer"
              }`}
              onClick={() => !team && onAdd(seed)}
            >
              <div className="w-6 text-center text-slate-500 font-bold text-sm shrink-0">{seed}</div>

              {team ? (
                <>
                  <div className="flex-1 font-semibold text-slate-200 truncate pr-2">{team.name}</div>
                  {isDoubleElim && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleLoser(seed);
                      }}
                      className={`text-[10px] font-bold px-2 py-1 rounded transition-colors shrink-0 flex items-center gap-1 border uppercase tracking-wider ${
                        loserSeeds[seed]
                          ? "bg-rose-500/20 text-rose-400 border-rose-500/30 hover:bg-rose-500/30"
                          : "bg-blue-500/20 text-blue-400 border-blue-500/30 hover:bg-blue-500/30"
                      }`}
                    >
                      {loserSeeds[seed] ? t("adminPlacement.startsInLosers") : t("adminPlacement.startsInWinners")}
                    </button>
                  )}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemove(seed);
                    }}
                    className="text-slate-500 hover:text-red-400 hover:bg-red-500/10 p-1.5 rounded transition-colors shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </>
              ) : (
                <div className="flex-1 flex items-center justify-between opacity-50 group">
                  <span className="text-slate-400 font-medium text-sm">{t("adminPlacement.emptySlot")}...</span>
                  <div className="w-6 h-6 rounded-full bg-slate-800 text-green-500 flex items-center justify-center border border-slate-700 group-hover:bg-green-500/20 group-hover:text-green-400 transition-colors">
                    <Plus className="w-3.5 h-3.5" strokeWidth={3} />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="p-4 border-t border-slate-800 bg-slate-900/80 shrink-0 backdrop-blur flex flex-col gap-2">
        <button
          onClick={onAutoFill}
          className="w-full h-10 bg-gradient-to-r from-amber-600 to-yellow-500 hover:from-amber-500 hover:to-yellow-400 text-white rounded-lg font-bold shadow-lg shadow-yellow-500/10 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
        >
          <Wand2 className="w-4 h-4" />
          {t("adminPlacement.autoFill")}
        </button>
        <button
          onClick={onReset}
          disabled={placedCount === 0}
          className="w-full h-10 bg-slate-800/80 hover:bg-rose-950/40 text-slate-400 hover:text-rose-400 rounded-lg font-semibold border border-slate-700 hover:border-rose-900/50 transition-all flex items-center justify-center gap-2 disabled:opacity-30 disabled:hover:bg-slate-800/80 disabled:hover:text-slate-400 disabled:hover:border-slate-700 cursor-pointer"
        >
          <RotateCcw className="w-4 h-4" />
          {t("adminPlacement.resetSeeding")}
        </button>
        <button
          onClick={onSave}
          disabled={isSaving}
          className="w-full h-12 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white rounded-lg font-bold shadow-lg shadow-indigo-500/15 transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
        >
          {isSaving ? (
            <Loader2 className="w-5 h-5 animate-spin" />
          ) : (
            <>
              <Save className="w-5 h-5" />
              {t("adminPlacement.saveSeeding")}
            </>
          )}
        </button>
      </div>
    </div>
  );
}
