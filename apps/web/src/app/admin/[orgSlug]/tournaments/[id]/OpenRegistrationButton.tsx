"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { botApiFetch } from "@/utils/api";
import { Lock, RefreshCw, Send } from "lucide-react";
import { useTranslation } from "@/i18n/LanguageContext";
import { useToast } from "@/context/ToastContext";
import { getErrorMessage, readApiError } from "@/utils/errors";

/**
 * Ouvre (et ferme manuellement) les inscriptions ; l'annonce Discord éventuelle est un effet rejouable (REG-08), jamais un prérequis.
 * Chaque blocage affiche sa raison au lieu d'un bouton grisé muet.
 */
export function OpenRegistrationButton({
  tournamentId,
  guildId,
  isRegistrationOpen,
  hasRegistrationChannel,
  hasStartedOrCheckin,
  isTournamentActiveOrEnded = false,
  discordEnabled = true,
}: {
  tournamentId: string;
  guildId: string;
  isRegistrationOpen: boolean;
  hasRegistrationChannel: boolean;
  hasStartedOrCheckin: boolean;
  isTournamentActiveOrEnded?: boolean;
  discordEnabled?: boolean;
}) {
  const [isSending, setIsSending] = useState(false);
  const { t } = useTranslation();
  const { toast } = useToast();
  const router = useRouter();

  const blockedReason = isRegistrationOpen
    ? t("adminTournaments.alreadyOpen")
    : hasStartedOrCheckin
      ? t("adminTournaments.passedCheckin")
      : null;
  const isDisabled = isSending || blockedReason !== null;

  const onOpen = async () => {
    setIsSending(true);
    try {
      const res = await botApiFetch(`/api/tournaments/${tournamentId}/registrations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "open", guildId }),
      });
      if (!res.ok) {
        throw new Error((await readApiError(res)) ?? t("common.unknown"));
      }
      toast.success(discordEnabled && hasRegistrationChannel ? t("adminTournaments.openEmbedSent") : t("adminTournaments.openSuccessWeb"));
      const { integrationWarnings } = (await res.json()) as { integrationWarnings?: unknown[] };
      if (integrationWarnings?.length) toast.warning(t("integrationSync.warning"));
      router.refresh();
    } catch (e: unknown) {
      toast.error(getErrorMessage(e) ?? t("common.unknown"));
    } finally {
      setIsSending(false);
    }
  };

  const onClose = async () => {
    setIsSending(true);
    try {
      const res = await botApiFetch(`/api/tournaments/${tournamentId}/registrations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "close", guildId }),
      });
      if (!res.ok) {
        throw new Error((await readApiError(res)) ?? t("common.unknown"));
      }
      toast.success(t("adminTournaments.closeSuccess"));
      router.refresh();
    } catch (e: unknown) {
      toast.error(getErrorMessage(e) ?? t("common.unknown"));
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="flex flex-col gap-2 w-full mt-4">
      {isRegistrationOpen && !isTournamentActiveOrEnded ? (
        <button
          onClick={onClose}
          disabled={isSending}
          className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold transition-all shadow-md w-full bg-slate-800 hover:bg-red-950/60 hover:text-red-300 hover:border-red-500/40 text-slate-200 border border-slate-700 disabled:opacity-50"
        >
          {isSending ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
          {t("adminTournaments.closeRegistrations")}
        </button>
      ) : (
        <>
          <button
            onClick={onOpen}
            disabled={isDisabled}
            className={`flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold transition-all shadow-md w-full ${isDisabled ? "bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700" : "bg-indigo-600 hover:bg-indigo-500 text-white"}`}
          >
            {isSending ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {discordEnabled ? t("adminTournaments.openRegistrationsDiscord") : t("adminTournaments.openRegistrations")}
          </button>
          {blockedReason && <p className="text-xs text-slate-400">{blockedReason}</p>}
        </>
      )}
    </div>
  );
}
