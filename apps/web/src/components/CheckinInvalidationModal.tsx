"use client";

import { useEffect } from "react";
import { AlertTriangle, Loader2, Save, UserMinus } from "lucide-react";
import { useTranslation } from "@/i18n/LanguageContext";

interface CheckinInvalidationModalProps {
  current: number;
  required: number;
  canCheckinNow: boolean;
  loading: boolean;
  onConfirmInvalidate: () => void;
  onUnregister: () => void;
  onCancel: () => void;
}

export function CheckinInvalidationModal({
  current,
  required,
  canCheckinNow,
  loading,
  onConfirmInvalidate,
  onUnregister,
  onCancel,
}: CheckinInvalidationModalProps) {
  const { t } = useTranslation();

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !loading) {
        onCancel();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [loading, onCancel]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkin-invalidation-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !loading) {
          onCancel();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 animate-in fade-in"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl space-y-4">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-amber-500/15 p-2 text-amber-400 shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h3 id="checkin-invalidation-modal-title" className="text-lg font-bold text-white">
              {t("playerActions.checkinInvalidationModalTitle")}
            </h3>
            <p className="text-sm text-slate-300">
              {t("playerActions.checkinInvalidationModalDesc", { current, required })}
            </p>
          </div>
        </div>

        {!canCheckinNow && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
            {t("playerActions.checkinInvalidationWindowClosedWarn")}
          </div>
        )}

        <div className="flex flex-col gap-2 pt-2">
          <button
            type="button"
            disabled={loading}
            onClick={onConfirmInvalidate}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-amber-600 hover:bg-amber-500 px-4 py-2.5 text-sm font-semibold text-white transition-colors disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {t("playerActions.confirmInvalidateCheckinButton")}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onUnregister}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-red-600/20 hover:bg-red-600/30 border border-red-500/40 px-4 py-2.5 text-sm font-semibold text-red-300 transition-colors disabled:opacity-50"
          >
            <UserMinus className="w-4 h-4" />
            {t("playerActions.unregisterInsteadButton")}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-200 transition-colors disabled:opacity-50"
          >
            {t("playerActions.cancelEditButton")}
          </button>
        </div>
      </div>
    </div>
  );
}
