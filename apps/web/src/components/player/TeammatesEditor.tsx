"use client";

import { useRef } from "react";
import { Plus, Trash2, Users } from "lucide-react";
import { WEB_TEAM_MEMBERS_MAX } from "@hub/shared";
import { useTranslation } from "@/i18n/LanguageContext";
import type { MemberDraft } from "@/lib/webRosterForm";
import type { PlayerFormConfig } from "./playerFormConfig";

const INPUT_CLASS = "rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none";

/** Identifiant joueur (code ami, Riot ID…) selon le type demandé par le tournoi. */
export function PlayerIdInput({
  config,
  value,
  onChange,
  className = INPUT_CLASS,
}: {
  config: PlayerFormConfig;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <input
      type="text"
      required={config.playerIdRequired}
      pattern={config.playerIdPattern}
      title={config.playerIdPlaceholder}
      maxLength={config.playerIdMaxLength}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={config.playerIdPlaceholder}
      className={className}
    />
  );
}

function RosterCounter({ filledCount, requiredTeamSize }: { filledCount: number; requiredTeamSize: number | null }) {
  const { t } = useTranslation();
  if (requiredTeamSize !== null) {
    const enough = filledCount >= requiredTeamSize;
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold border ${
          enough ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" : "bg-amber-500/15 text-amber-300 border-amber-500/30"
        }`}
      >
        <Users className="w-3.5 h-3.5" />
        {t("playerActions.rosterCounterMin", { current: filledCount, min: requiredTeamSize })}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold bg-slate-800 text-slate-300 border border-slate-700">
      <Users className="w-3.5 h-3.5" />
      {t("playerActions.rosterCounterSimple", { current: filledCount })}
    </span>
  );
}

interface TeammatesEditorProps {
  config: PlayerFormConfig;
  drafts: MemberDraft[];
  onChange: (drafts: MemberDraft[]) => void;
  /** Préfixe des identifiants de lignes ajoutées (clés React stables). */
  rowPrefix: string;
  filledCount: number;
}

/** Coéquipiers (hors capitaine) : ajout, suppression et saisie, jusqu'à WEB_TEAM_MEMBERS_MAX. */
export function TeammatesEditor({ config, drafts, onChange, rowPrefix, filledCount }: TeammatesEditorProps) {
  const { t } = useTranslation();
  const nextRowId = useRef(0);
  const { requiredTeamSize } = config;

  const updateRow = (id: string, field: "ingame_name" | "friend_code", value: string) => {
    onChange(drafts.map((member) => (member.id === id ? { ...member, [field]: value } : member)));
  };

  const addRow = () => {
    if (drafts.length >= WEB_TEAM_MEMBERS_MAX) return;
    nextRowId.current += 1;
    onChange([...drafts, { id: `${rowPrefix}-${nextRowId.current}`, ingame_name: "", friend_code: "" }]);
  };

  return (
    <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-slate-200">{t("playerActions.teammatesSectionTitle")}</p>
            <RosterCounter filledCount={filledCount} requiredTeamSize={requiredTeamSize} />
          </div>
          {requiredTeamSize !== null && requiredTeamSize >= 2 && (
            <p className="text-xs text-slate-400">{t("playerActions.teammatesRequiredHint", { size: requiredTeamSize })}</p>
          )}
        </div>
        {drafts.length < WEB_TEAM_MEMBERS_MAX && (
          <button
            type="button"
            onClick={addRow}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            {t("playerActions.addTeammateButton")}
          </button>
        )}
      </div>

      {drafts.length > 0 && (
        <div className="space-y-2">
          {drafts.map((member, index) => (
            <div
              key={member.id}
              className={`grid grid-cols-1 ${config.showPlayerIdField ? "sm:grid-cols-[1fr_1fr_auto]" : "sm:grid-cols-[1fr_auto]"} gap-2 items-center`}
            >
              <input
                type="text"
                required
                minLength={1}
                maxLength={50}
                value={member.ingame_name}
                onChange={(e) => updateRow(member.id, "ingame_name", e.target.value)}
                placeholder={t("playerActions.teammateIngameNamePlaceholder", { number: index + 2 })}
                className={INPUT_CLASS}
              />
              {config.showPlayerIdField && (
                <PlayerIdInput config={config} value={member.friend_code} onChange={(value) => updateRow(member.id, "friend_code", value)} />
              )}
              <button
                type="button"
                onClick={() => onChange(drafts.filter((m) => m.id !== member.id))}
                title={t("playerActions.removeTeammateTitle")}
                className="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-red-500/20 hover:border-red-500/40 hover:text-red-300 p-2 text-slate-400 transition-colors"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
