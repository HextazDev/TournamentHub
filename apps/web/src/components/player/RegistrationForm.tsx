"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Loader2, UserPlus } from "lucide-react";
import { TEAM_NAME_MAX_LENGTH, type ParticipationMode } from "@hub/shared";
import { botApiFetch } from "@/utils/api";
import { useTranslation } from "@/i18n/LanguageContext";
import { useToast } from "@/context/ToastContext";
import { getErrorMessage, readApiError } from "@/utils/errors";
import { buildInitialTeammates, countFilledMembers, normalizeTeammates, type MemberDraft } from "@/lib/webRosterForm";
import type { PlayerFormConfig } from "./playerFormConfig";
import { PlayerIdInput, TeammatesEditor } from "./TeammatesEditor";

const INPUT_CLASS = "rounded-lg bg-slate-900 border border-slate-700 px-4 py-2.5 text-white focus:border-blue-500 focus:outline-none";

interface RegistrationFormProps {
  tournamentId: string;
  config: PlayerFormConfig;
  participationMode: ParticipationMode;
  teamSize: number | null;
}

/** Inscription Web d'une équipe (capitaine + coéquipiers) ou d'un joueur FFA. */
export function RegistrationForm({ tournamentId, config, participationMode, teamSize }: RegistrationFormProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const router = useRouter();
  const { isTeamMode, showPlayerIdField, playerIdRequired } = config;

  const [resetCount, setResetCount] = useState(0);
  const [teamName, setTeamName] = useState("");
  const [captainName, setCaptainName] = useState("");
  const [captainPlayerId, setCaptainPlayerId] = useState("");
  const [members, setMembers] = useState<MemberDraft[]>(() => buildInitialTeammates(participationMode, teamSize, "init"));
  const [loading, setLoading] = useState(false);

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedCaptainName = captainName.trim();
    const trimmedTeamName = isTeamMode ? teamName.trim() : trimmedCaptainName;
    const trimmedCaptainId = showPlayerIdField ? captainPlayerId.trim() : "";

    if (!trimmedTeamName || !trimmedCaptainName) return;
    if (showPlayerIdField && playerIdRequired && !trimmedCaptainId) return;

    setLoading(true);
    try {
      const res = await botApiFetch(`/api/player/tournaments/${tournamentId}/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedTeamName,
          captain_ingame_name: trimmedCaptainName,
          captain_friend_code: trimmedCaptainId,
          members: normalizeTeammates(members, { isTeamMode, showPlayerIdField }),
        }),
      });
      if (!res.ok) {
        throw new Error((await readApiError(res)) ?? t("common.unknown"));
      }
      toast.success(t(isTeamMode ? "playerActions.registeredSuccess" : "playerActions.registeredSuccessFfa"));
      setTeamName("");
      setCaptainName("");
      setCaptainPlayerId("");
      const nextReset = resetCount + 1;
      setResetCount(nextReset);
      setMembers(buildInitialTeammates(participationMode, teamSize, `reset-${nextReset}`));
      router.refresh();
    } catch (err: unknown) {
      toast.error(t("feedback.genericError", { message: getErrorMessage(err) ?? t("common.unknown") }));
    } finally {
      setLoading(false);
    }
  };

  const columns = (isTeamMode ? 3 : 2) + (showPlayerIdField ? 1 : 0);
  const gridCols = { 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "sm:grid-cols-4" }[columns];

  return (
    <form onSubmit={handleRegister} className="space-y-4">
      <div className={`grid grid-cols-1 ${gridCols} gap-3`}>
        {isTeamMode && (
          <input
            type="text"
            required
            minLength={1}
            maxLength={TEAM_NAME_MAX_LENGTH}
            value={teamName}
            onChange={(e) => setTeamName(e.target.value)}
            placeholder={t("playerActions.teamNamePlaceholder")}
            className={INPUT_CLASS}
          />
        )}
        <input
          type="text"
          required
          minLength={1}
          maxLength={isTeamMode ? 50 : TEAM_NAME_MAX_LENGTH}
          value={captainName}
          onChange={(e) => setCaptainName(e.target.value)}
          placeholder={t(isTeamMode ? "playerActions.captainIngameNamePlaceholder" : "playerActions.participantNamePlaceholder")}
          className={INPUT_CLASS}
        />
        {showPlayerIdField && <PlayerIdInput config={config} value={captainPlayerId} onChange={setCaptainPlayerId} className={INPUT_CLASS} />}
        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-500 px-5 py-2.5 text-sm font-semibold text-white transition-colors disabled:opacity-50"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
          {t("playerActions.registerButton")}
        </button>
      </div>

      {isTeamMode && (
        <TeammatesEditor
          config={config}
          drafts={members}
          onChange={setMembers}
          rowPrefix="added"
          filledCount={countFilledMembers(captainName, members)}
        />
      )}
    </form>
  );
}
