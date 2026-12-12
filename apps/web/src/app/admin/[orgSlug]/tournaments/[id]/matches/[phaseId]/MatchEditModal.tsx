"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, CalendarDays, Loader2 } from "lucide-react";
import { formatRoundName, hasProgressionWarning, hasStandingsWarning } from "@hub/shared";
import { botApiFetch } from "@/utils/api";
import { useToast } from "@/context/ToastContext";
import { useTranslation } from "@/i18n/LanguageContext";
import type { MatchWithTeams } from "@/types/tournament";

type MatchResult = "V" | "N" | "D";

interface MatchEditModalProps {
  match: MatchWithTeams;
  phaseFormat: string;
  guildId: string;
  onClose: () => void;
}

function resultBadgeClass(result: MatchResult, target: MatchResult): string {
  if (result !== target) return "bg-slate-800 text-slate-500 border border-slate-700";
  if (target === "V") return "bg-green-500 text-white font-bold border border-green-600 shadow-sm";
  if (target === "D") return "bg-red-500 text-white font-bold border border-red-600 shadow-sm";
  return "bg-slate-700 text-white font-bold border border-slate-600 shadow-sm";
}

const RESULT_LABEL_KEYS = { V: "common.win", N: "common.draw", D: "common.loss" } as const;

function ResultBadges({ result }: { result: MatchResult }) {
  const { t } = useTranslation();
  return (
    <div className="flex gap-1">
      {(["V", "N", "D"] as const).map((target) => (
        <div key={target} className={`w-8 h-8 flex flex-col items-center justify-center text-xs rounded ${resultBadgeClass(result, target)}`}>
          {t(RESULT_LABEL_KEYS[target])}
        </div>
      ))}
    </div>
  );
}

/** Résultat affiché pour chaque équipe d'après la saisie en cours (forfaits prioritaires sur le score). */
function computeResults(score1: number, score2: number, ff1: boolean, ff2: boolean): [MatchResult, MatchResult] {
  if (ff1 && ff2) return ["D", "D"];
  if (ff1) return ["D", "V"];
  if (ff2) return ["V", "D"];
  if (score1 > score2) return ["V", "D"];
  if (score1 < score2) return ["D", "V"];
  return ["N", "N"];
}

/**
 * Saisie forcée d'un score par le staff (PUT /api/matches/:id/force-score). Monté avec `key={match.id}` :
 * l'état du formulaire est initialisé depuis le match ouvert.
 */
export function MatchEditModal({ match, phaseFormat, guildId, onClose }: MatchEditModalProps) {
  const router = useRouter();
  const { toast } = useToast();
  const { t } = useTranslation();
  const initialScore1 = match.team1_score ?? 0;
  const initialScore2 = match.team2_score ?? 0;
  const [team1Score, setTeam1Score] = useState(initialScore1);
  const [team2Score, setTeam2Score] = useState(initialScore2);
  // Le forfait n'est pas stocké par équipe : l'équipe au plus petit score d'un match FF est le forfait.
  const [team1Ff, setTeam1Ff] = useState(match.status === "FF" && initialScore1 < initialScore2);
  const [team2Ff, setTeam2Ff] = useState(match.status === "FF" && initialScore2 < initialScore1);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [result1, result2] = computeResults(team1Score, team2Score, team1Ff, team2Ff);

  const statusText = (() => {
    if (match.status === "COMPLETED" || match.status === "FF") return t("tournaments.statusCompleted");
    if (match.status === "WAITING_VALIDATION") return t("adminMatches.waitingValidationStatus");
    if (match.team1_id && match.team2_id) return t("tournaments.statusActive");
    return t("adminParticipants.pending");
  })();

  const handleSubmit = async () => {
    setIsSubmitting(true);
    try {
      const res = await botApiFetch(`/api/matches/${match.id}/force-score`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          team1_score: team1Score,
          team2_score: team2Score,
          status: team1Ff || team2Ff ? "FF" : "COMPLETED",
          guildId,
        }),
      });
      if (!res.ok) throw new Error("API Error");
      // SCR-07 (#179) / LB-10 (#191) : score enregistré mais progression ou classement en échec ➜ avertissement, pas un succès.
      const body: unknown = await res.json().catch(() => null);
      const progressionFailed = hasProgressionWarning(body);
      const standingsFailed = hasStandingsWarning(body);
      onClose();
      if (progressionFailed) toast.warning(t("adminMatches.progressionWarning"));
      if (standingsFailed) toast.warning(t("adminMatches.standingsWarning"));
      if (!progressionFailed && !standingsFailed) toast.success(t("adminMatches.updateSuccess"));
      router.refresh();
    } catch (err) {
      console.error(err);
      toast.error(t("adminMatches.updateError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const rows = [
    { name: match.team1?.name, score: team1Score, setScore: setTeam1Score, ff: team1Ff, setFf: setTeam1Ff, result: result1 },
    { name: match.team2?.name, score: team2Score, setScore: setTeam2Score, ff: team2Ff, setFf: setTeam2Ff, result: result2 },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/80 backdrop-blur-sm p-4">
      <div className="bg-[#151722] rounded-xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        <div className="p-6 pb-0 flex flex-col items-center text-center shrink-0">
          <h2 className="text-slate-400 font-bold uppercase tracking-wider text-xs mb-4">
            {formatRoundName(match.round_number ?? 0, phaseFormat)} • {t("common.match")} #{match.match_number}
          </h2>
          <div className="flex items-center gap-12 w-full justify-center">
            <span className="text-2xl font-bold text-slate-200 flex-1 text-right truncate bg-[#0f111a] px-4 py-2 rounded-lg border border-slate-700/50">{match.team1?.name}</span>
            <span className="text-sm font-bold text-slate-400 uppercase">{t("adminMatches.vs")}</span>
            <span className="text-2xl font-bold text-slate-200 flex-1 text-left truncate bg-[#0f111a] px-4 py-2 rounded-lg border border-slate-700/50">{match.team2?.name}</span>
          </div>
          <div className="mt-4 text-sm font-semibold text-slate-500 bg-slate-800 px-4 py-1.5 rounded-full flex items-center gap-2">
            <CalendarDays className="w-4 h-4" />
            {statusText}
          </div>
        </div>

        <div className="px-8 mt-6 border-b border-slate-800/50 flex gap-6 shrink-0">
          <div className="pb-3 border-b-2 border-blue-500 text-blue-600 font-bold text-sm cursor-pointer">{t("adminMatches.resultTab")}</div>
          <div className="pb-3 border-transparent text-slate-500 font-bold text-sm cursor-pointer">{t("adminMatches.infoTab")}</div>
        </div>

        <div className="flex-1 overflow-y-auto bg-[#151722] p-8">
          <h3 className="text-xl font-bold text-slate-200 mb-6 border-b border-slate-700/50 pb-2">{t("common.match")}</h3>

          <table className="w-full">
            <thead>
              <tr className="text-xs font-bold text-slate-400 uppercase tracking-wider border-b border-slate-700/50">
                <th className="text-left pb-4 w-1/2">{t("adminMatches.nameHeader")}</th>
                <th className="text-center pb-4 w-24">{t("adminMatches.forfeitHeader")}</th>
                <th className="text-center pb-4 w-32">{t("adminMatches.scoreHeader")}</th>
                <th className="text-right pb-4 w-32 pr-2">{t("adminMatches.resultHeader")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/50">
              {rows.map((row, index) => (
                <tr key={index} className="hover:bg-slate-800/30">
                  <td className="py-4 font-bold text-slate-200 text-lg">{row.name}</td>
                  <td className="py-4 text-center">
                    <input
                      type="checkbox"
                      checked={row.ff}
                      onChange={(e) => row.setFf(e.target.checked)}
                      className="w-5 h-5 rounded text-blue-600 accent-blue-600"
                    />
                  </td>
                  <td className="py-4 text-center">
                    <input
                      type="number"
                      min="0"
                      value={row.score}
                      onChange={(e) => row.setScore(Number(e.target.value))}
                      disabled={row.ff}
                      className="w-20 px-3 py-2 border border-slate-600/50 rounded shadow-sm text-center font-bold text-slate-200 bg-[#151722] disabled:opacity-50"
                    />
                  </td>
                  <td className="py-4 flex justify-end">
                    <ResultBadges result={row.result} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="bg-[#0f111a] px-8 py-5 border-t border-slate-800/50 flex justify-end gap-3 shrink-0">
          <button
            onClick={onClose}
            disabled={isSubmitting}
            className="px-6 py-2.5 bg-slate-700 hover:bg-slate-600 text-white font-bold rounded shadow-sm transition-colors flex items-center gap-2"
          >
            <ArrowLeft className="w-4 h-4" /> {t("common.back")}
          </button>
          <button
            onClick={handleSubmit}
            disabled={isSubmitting}
            className="px-6 py-2.5 bg-blue-500 hover:bg-blue-600 text-white font-bold rounded shadow-sm transition-colors flex items-center gap-2"
          >
            {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : t("adminPhaseConfig.update")}
          </button>
        </div>
      </div>
    </div>
  );
}
