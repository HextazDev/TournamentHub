"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Clock, Loader2, Shield, Trophy, XCircle } from "lucide-react";
import { hasProgressionWarning, hasStandingsWarning } from "@hub/shared";
import { botApiFetch } from "@/utils/api";
import { useTranslation } from "@/i18n/LanguageContext";
import { useToast } from "@/context/ToastContext";
import { getErrorMessage, readApiError } from "@/utils/errors";

export interface CaptainMatch {
  id: string;
  /** TO_REPORT : à déclarer ; TO_VALIDATE : score adverse à valider ou contester ; WAITING_OPPONENT ; WAITING_TO_APPROVAL ; CONTESTED : arbitrage. */
  state: "TO_REPORT" | "TO_VALIDATE" | "WAITING_OPPONENT" | "WAITING_TO_APPROVAL" | "CONTESTED";
  team1_name: string;
  team2_name: string;
  team1_score: number;
  team2_score: number;
}

/** Match en cours du capitaine : déclaration, validation ou contestation du score (SEC-30 / INT-02). */
export function MatchScorePanel({ match }: { match: CaptainMatch }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const router = useRouter();
  const [team1Score, setTeam1Score] = useState(0);
  const [team2Score, setTeam2Score] = useState(0);
  const [loading, setLoading] = useState(false);

  const submitScore = async (team1: number, team2: number, successMessage: string) => {
    setLoading(true);
    try {
      const res = await botApiFetch(`/api/player/matches/${match.id}/report-score`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ team1_score: team1, team2_score: team2 }),
      });
      if (!res.ok) {
        throw new Error((await readApiError(res)) ?? t("common.unknown"));
      }
      // SCR-07 (#179) / LB-10 (#191) : score validé mais progression ou classement en échec ➜ les TO doivent relancer.
      const body: unknown = await res.json().catch(() => null);
      const progressionFailed = hasProgressionWarning(body);
      const standingsFailed = hasStandingsWarning(body);
      if (progressionFailed) toast.warning(t("playerActions.progressionWarning"));
      if (standingsFailed) toast.warning(t("playerActions.standingsWarning"));
      if (!progressionFailed && !standingsFailed) toast.success(successMessage);
      router.refresh();
    } catch (err: unknown) {
      toast.error(t("feedback.genericError", { message: getErrorMessage(err) ?? t("common.unknown") }));
    } finally {
      setLoading(false);
    }
  };

  const handleContest = async () => {
    setLoading(true);
    try {
      const res = await botApiFetch(`/api/player/matches/${match.id}/contest-score`, { method: "POST" });
      if (!res.ok) {
        throw new Error((await readApiError(res)) ?? t("common.unknown"));
      }
      toast.success(t("playerActions.scoreContestedSuccess"));
      router.refresh();
    } catch (err: unknown) {
      toast.error(t("feedback.genericError", { message: getErrorMessage(err) ?? t("common.unknown") }));
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {match.state === "TO_REPORT" && (
        <form onSubmit={(e) => {
            e.preventDefault();
            void submitScore(team1Score, team2Score, t("playerActions.scoreReportedSuccess"));
          }} className="bg-slate-900/60 p-4 rounded-lg border border-slate-800 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-200">
            <Trophy className="w-4 h-4 text-amber-400" />
            <span>
              {t("playerActions.reportScoreTitle")} ({match.team1_name} vs {match.team2_name})
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div className="flex flex-col gap-1">
              <label className="text-xs text-slate-400">{match.team1_name}</label>
              <input
                type="number"
                min={0}
                max={99}
                value={team1Score}
                onChange={(e) => setTeam1Score(Number(e.target.value))}
                className="rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-white font-mono"
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xs text-slate-400">{match.team2_name}</label>
              <input
                type="number"
                min={0}
                max={99}
                value={team2Score}
                onChange={(e) => setTeam2Score(Number(e.target.value))}
                className="rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-white font-mono"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-500 px-4 py-2.5 text-sm font-semibold text-white transition-colors disabled:opacity-50"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              {t("playerActions.submitScoreButton")}
            </button>
          </div>
        </form>
      )}

      {match.state !== "TO_REPORT" && (
        <div className="bg-slate-900/60 p-4 rounded-lg border border-slate-800 space-y-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-slate-200">
            <Trophy className="w-4 h-4 text-amber-400" />
            {match.team1_name} {match.team1_score} - {match.team2_score} {match.team2_name}
          </p>
          {match.state === "TO_VALIDATE" && (
            <div className="space-y-3">
              <p className="text-sm text-slate-300">{t("playerActions.validateScorePrompt")}</p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => submitScore(match.team1_score, match.team2_score, t("playerActions.scoreValidatedSuccess"))}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                  {t("playerActions.validateScoreButton")}
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleContest}
                  className="inline-flex items-center gap-2 rounded-lg bg-red-600/20 hover:bg-red-600/30 border border-red-500/40 px-4 py-2 text-sm font-semibold text-red-300 disabled:opacity-50"
                >
                  <XCircle className="w-4 h-4" />
                  {t("playerActions.contestScoreButton")}
                </button>
              </div>
            </div>
          )}
          {match.state === "WAITING_OPPONENT" && (
            <p className="flex items-center gap-2 text-sm text-slate-300">
              <Clock className="w-4 h-4 text-blue-400" />
              {t("playerActions.waitingOpponent")}
            </p>
          )}
          {match.state === "WAITING_TO_APPROVAL" && (
            <p className="flex items-center gap-2 text-sm text-amber-300">
              <Shield className="w-4 h-4 text-amber-400" />
              {t("playerActions.waitingToApprovalNotice")}
            </p>
          )}
          {match.state === "CONTESTED" && (
            <p className="flex items-center gap-2 text-sm text-amber-300">
              <AlertTriangle className="w-4 h-4" />
              {t("playerActions.contestedNotice")}
            </p>
          )}
        </div>
      )}
    </>
  );
}
