"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  Pencil,
  Plus,
  Save,
  Shield,
  Trash2,
  Trophy,
  UserMinus,
  UserPlus,
  Users,
  X,
  XCircle,
} from "lucide-react";
import {
  getRequiredTeamSize,
  hasProgressionWarning,
  hasStandingsWarning,
  PLAYER_IDENTIFIER_MAX_LENGTH,
  TEAM_NAME_MAX_LENGTH,
  toLegacyCheckinMode,
  WEB_TEAM_MEMBERS_MAX,
  type AutomationCheckinMode,
  type ParticipationMode,
  type PlayerIdType,
} from "@hub/shared";
import { botApiFetch } from "@/utils/api";
import { useTranslation } from "@/i18n/LanguageContext";
import { useToast } from "@/context/ToastContext";
import { getErrorMessage, readApiError } from "@/utils/errors";
import { CheckinInvalidationModal } from "@/components/CheckinInvalidationModal";
import {
  buildEditDraftFromTeam,
  buildInitialTeammates,
  countFilledMembers,
  getCurrentRosterCount,
  normalizeTeammates,
  resolvePlayerIdPlaceholder,
  shouldConfirmCheckinInvalidation,
  type CaptainTeamInfo,
  type CaptainTeamMember,
  type MemberDraft,
  type PendingInvalidationState,
  type RosterUpdatePayload,
} from "@/lib/webRosterForm";

export type { CaptainTeamInfo, CaptainTeamMember };

export interface CaptainMatch {
  id: string;
  /** TO_REPORT : à déclarer ; TO_VALIDATE : score adverse à valider ou contester ; WAITING_OPPONENT ; WAITING_TO_APPROVAL ; CONTESTED : arbitrage. */
  state: "TO_REPORT" | "TO_VALIDATE" | "WAITING_OPPONENT" | "WAITING_TO_APPROVAL" | "CONTESTED";
  team1_name: string;
  team2_name: string;
  team1_score: number;
  team2_score: number;
}

export function WebPlayerActions({
  tournamentId,
  status,
  isRegistrationOpen,
  canCheckinNow,
  automationCheckinMode = "REQUIRED_AUTO",
  participationMode = "TEAM",
  teamSize = null,
  playerIdType = "NONE",
  playerIdLabel = null,
  playerIdRequired = false,
  viewerDiscordId,
  captainTeam,
  captainMatch,
}: {
  tournamentId: string;
  status: string;
  isRegistrationOpen: boolean;
  canCheckinNow: boolean;
  automationCheckinMode?: AutomationCheckinMode;
  participationMode?: ParticipationMode;
  teamSize?: number | null;
  playerIdType?: PlayerIdType;
  playerIdLabel?: string | null;
  playerIdRequired?: boolean;
  viewerDiscordId: string | null;
  captainTeam: CaptainTeamInfo | null;
  captainMatch: CaptainMatch | null;
}) {
  const { t } = useTranslation();
  const checkinMode = toLegacyCheckinMode(automationCheckinMode);
  const { toast } = useToast();
  const router = useRouter();

  const nextMemberId = useRef(0);
  const [teamName, setTeamName] = useState("");
  const [captainIngameName, setCaptainIngameName] = useState("");
  const [captainFriendCode, setCaptainFriendCode] = useState("");
  const [members, setMembers] = useState<MemberDraft[]>(() => buildInitialTeammates(participationMode, teamSize, "init"));

  const [isEditingRoster, setIsEditingRoster] = useState(false);
  const [editCaptainName, setEditCaptainName] = useState("");
  const [editCaptainId, setEditCaptainId] = useState("");
  const [editMembers, setEditMembers] = useState<MemberDraft[]>([]);
  const [pendingInvalidation, setPendingInvalidation] = useState<PendingInvalidationState | null>(null);

  const [team1Score, setTeam1Score] = useState(0);
  const [team2Score, setTeam2Score] = useState(0);
  const [loading, setLoading] = useState(false);

  if (!viewerDiscordId) return null;

  const isPreLaunch = status === "DRAFT" || status === "REGISTRATION";
  const showRegistrationBlock = isPreLaunch && (isRegistrationOpen || captainTeam !== null);
  const showScoreBlock = status === "ACTIVE" && captainMatch !== null;

  if (!showRegistrationBlock && !showScoreBlock) return null;

  const isTeamMode = participationMode !== "FFA";
  const requiredTeamSize = getRequiredTeamSize({ participation_mode: participationMode, team_size: teamSize });
  const showPlayerIdField = playerIdType !== "NONE";
  const isSwitchFriendCode = playerIdType === "SWITCH_FC";
  const playerIdInputMaxLength = isSwitchFriendCode ? 17 : PLAYER_IDENTIFIER_MAX_LENGTH;
  const playerIdPlaceholder = resolvePlayerIdPlaceholder(playerIdType, playerIdLabel, playerIdRequired, t);

  const makeRowId = (prefix: string) => {
    nextMemberId.current += 1;
    return `${prefix}-${nextMemberId.current}`;
  };

  const updateMember = (
    setter: React.Dispatch<React.SetStateAction<MemberDraft[]>>,
    id: string,
    field: "ingame_name" | "friend_code",
    value: string,
  ) => {
    setter((prev) => prev.map((member) => (member.id === id ? { ...member, [field]: value } : member)));
  };

  const addMemberRow = (setter: React.Dispatch<React.SetStateAction<MemberDraft[]>>, prefix: string) => {
    const id = makeRowId(prefix);
    setter((prev) => (prev.length < WEB_TEAM_MEMBERS_MAX ? [...prev, { id, ingame_name: "", friend_code: "" }] : prev));
  };

  const removeMemberRow = (setter: React.Dispatch<React.SetStateAction<MemberDraft[]>>, id: string) => {
    setter((prev) => prev.filter((member) => member.id !== id));
  };

  const registerFilledCount = countFilledMembers(captainIngameName, members);
  const editFilledCount = countFilledMembers(editCaptainName, editMembers);
  const currentRosterCount = getCurrentRosterCount(captainTeam);
  const isRosterIncomplete =
    isTeamMode && requiredTeamSize !== null && captainTeam !== null && currentRosterCount < requiredTeamSize;

  const startEditingRoster = () => {
    if (!captainTeam) return;
    const draft = buildEditDraftFromTeam(captainTeam);
    setEditCaptainName(draft.captainName);
    setEditCaptainId(draft.captainId);
    setEditMembers(draft.members);
    setIsEditingRoster(true);
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedCaptainName = captainIngameName.trim();
    const trimmedTeamName = isTeamMode ? teamName.trim() : trimmedCaptainName;
    const trimmedCaptainId = showPlayerIdField ? captainFriendCode.trim() : "";

    if (!trimmedTeamName || !trimmedCaptainName) return;
    if (showPlayerIdField && playerIdRequired && !trimmedCaptainId) return;

    const normalizedMembers = normalizeTeammates(members, { isTeamMode, showPlayerIdField });
    setLoading(true);
    try {
      const res = await botApiFetch(`/api/player/tournaments/${tournamentId}/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedTeamName,
          captain_ingame_name: trimmedCaptainName,
          captain_friend_code: trimmedCaptainId,
          members: normalizedMembers,
        }),
      });
      if (!res.ok) {
        throw new Error((await readApiError(res)) ?? t("common.unknown"));
      }
      toast.success(t(isTeamMode ? "playerActions.registeredSuccess" : "playerActions.registeredSuccessFfa"));
      setTeamName("");
      setCaptainIngameName("");
      setCaptainFriendCode("");
      nextMemberId.current += 1;
      setMembers(buildInitialTeammates(participationMode, teamSize, `reset-${nextMemberId.current}`));
      router.refresh();
    } catch (err: unknown) {
      toast.error(t("feedback.genericError", { message: getErrorMessage(err) ?? t("common.unknown") }));
    } finally {
      setLoading(false);
    }
  };

  const sendRosterUpdate = async (
    payload: RosterUpdatePayload,
    confirmCheckinInvalidation: boolean,
  ) => {
    setLoading(true);
    try {
      const res = await botApiFetch(`/api/player/tournaments/${tournamentId}/register`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          confirm_checkin_invalidation: confirmCheckinInvalidation,
        }),
      });

      if (res.status === 409) {
        const body = (await res.json().catch(() => null)) as {
          code?: unknown;
          current?: unknown;
          required?: unknown;
          error?: unknown;
        } | null;
        if (
          body?.code === "CHECKIN_INVALIDATION_REQUIRED" &&
          typeof body.current === "number" &&
          typeof body.required === "number"
        ) {
          setPendingInvalidation({
            current: body.current,
            required: body.required,
            payload,
          });
          return;
        }
        throw new Error(typeof body?.error === "string" ? body.error : t("common.unknown"));
      }

      if (!res.ok) {
        throw new Error((await readApiError(res)) ?? t("common.unknown"));
      }

      const data = (await res.json().catch(() => null)) as { checkin_invalidated?: unknown } | null;
      setPendingInvalidation(null);
      setIsEditingRoster(false);
      toast.success(
        t(
          data?.checkin_invalidated === true
            ? "playerActions.rosterUpdatedCheckinInvalidated"
            : "playerActions.rosterUpdatedSuccess",
        ),
      );
      router.refresh();
    } catch (err: unknown) {
      if (confirmCheckinInvalidation) {
        setPendingInvalidation(null);
      }
      toast.error(t("feedback.genericError", { message: getErrorMessage(err) ?? t("common.unknown") }));
    } finally {
      setLoading(false);
    }
  };

  const handleSaveRoster = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedCaptainName = editCaptainName.trim();
    const trimmedCaptainId = showPlayerIdField ? editCaptainId.trim() : "";
    if (!trimmedCaptainName) return;
    if (showPlayerIdField && playerIdRequired && !trimmedCaptainId) return;

    const normalizedMembers = normalizeTeammates(editMembers, {
      isTeamMode,
      showPlayerIdField,
      includePersistedId: true,
    });
    const payload: RosterUpdatePayload = {
      captain_ingame_name: trimmedCaptainName,
      captain_friend_code: trimmedCaptainId,
      members: normalizedMembers,
    };

    const nextTotal = 1 + normalizedMembers.length;
    if (
      shouldConfirmCheckinInvalidation({
        isCheckedIn: Boolean(captainTeam?.is_checked_in),
        checkinMode,
        requiredTeamSize,
        nextTotal,
      }) &&
      requiredTeamSize !== null
    ) {
      setPendingInvalidation({
        current: nextTotal,
        required: requiredTeamSize,
        payload,
      });
      return;
    }

    await sendRosterUpdate(payload, false);
  };

  const handleUnregister = async () => {
    setLoading(true);
    try {
      const res = await botApiFetch(`/api/player/tournaments/${tournamentId}/register`, {
        method: "DELETE",
      });
      if (!res.ok) {
        throw new Error((await readApiError(res)) ?? t("common.unknown"));
      }
      setPendingInvalidation(null);
      setIsEditingRoster(false);
      toast.success(t(isTeamMode ? "playerActions.unregisteredSuccess" : "playerActions.unregisteredSuccessFfa"));
      router.refresh();
    } catch (err: unknown) {
      toast.error(t("feedback.genericError", { message: getErrorMessage(err) ?? t("common.unknown") }));
    } finally {
      setLoading(false);
    }
  };

  const handleCheckin = async () => {
    setLoading(true);
    try {
      const res = await botApiFetch(`/api/player/tournaments/${tournamentId}/checkin`, {
        method: "POST",
      });
      if (!res.ok) {
        throw new Error((await readApiError(res)) ?? t("common.unknown"));
      }
      toast.success(t("playerActions.checkedInSuccess"));
      router.refresh();
    } catch (err: unknown) {
      toast.error(t("feedback.genericError", { message: getErrorMessage(err) ?? t("common.unknown") }));
    } finally {
      setLoading(false);
    }
  };

  const submitScore = async (matchId: string, team1: number, team2: number, successMessage: string) => {
    setLoading(true);
    try {
      const res = await botApiFetch(`/api/player/matches/${matchId}/report-score`, {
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

  const handleReportScore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!captainMatch) return;
    await submitScore(captainMatch.id, team1Score, team2Score, t("playerActions.scoreReportedSuccess"));
  };

  const handleContest = async () => {
    if (!captainMatch) return;
    setLoading(true);
    try {
      const res = await botApiFetch(`/api/player/matches/${captainMatch.id}/contest-score`, { method: "POST" });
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

  const renderRosterCounter = (filledCount: number) => {
    if (requiredTeamSize !== null) {
      const enough = filledCount >= requiredTeamSize;
      return (
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold border ${
            enough
              ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
              : "bg-amber-500/15 text-amber-300 border-amber-500/30"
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
  };

  const renderTeammatesEditor = (
    drafts: MemberDraft[],
    setter: React.Dispatch<React.SetStateAction<MemberDraft[]>>,
    prefix: string,
    filledCount: number,
  ) => (
    <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-slate-200">{t("playerActions.teammatesSectionTitle")}</p>
            {renderRosterCounter(filledCount)}
          </div>
          {requiredTeamSize !== null && requiredTeamSize >= 2 && (
            <p className="text-xs text-slate-400">
              {t("playerActions.teammatesRequiredHint", { size: requiredTeamSize })}
            </p>
          )}
        </div>
        {drafts.length < WEB_TEAM_MEMBERS_MAX && (
          <button
            type="button"
            onClick={() => addMemberRow(setter, prefix)}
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
              className={`grid grid-cols-1 ${
                showPlayerIdField ? "sm:grid-cols-[1fr_1fr_auto]" : "sm:grid-cols-[1fr_auto]"
              } gap-2 items-center`}
            >
              <input
                type="text"
                required
                minLength={1}
                maxLength={50}
                value={member.ingame_name}
                onChange={(e) => updateMember(setter, member.id, "ingame_name", e.target.value)}
                placeholder={t("playerActions.teammateIngameNamePlaceholder", { number: index + 2 })}
                className="rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
              />
              {showPlayerIdField && (
                <input
                  type="text"
                  required={playerIdRequired}
                  pattern={isSwitchFriendCode ? "[Ss][Ww]-\\d{4}-\\d{4}-\\d{4}" : undefined}
                  title={playerIdPlaceholder}
                  maxLength={playerIdInputMaxLength}
                  value={member.friend_code}
                  onChange={(e) => updateMember(setter, member.id, "friend_code", e.target.value)}
                  placeholder={playerIdPlaceholder}
                  className="rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
                />
              )}
              <button
                type="button"
                onClick={() => removeMemberRow(setter, member.id)}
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

  const registerGridCols = isTeamMode
    ? showPlayerIdField
      ? "sm:grid-cols-4"
      : "sm:grid-cols-3"
    : showPlayerIdField
      ? "sm:grid-cols-3"
      : "sm:grid-cols-2";

  return (
    <div className="bg-[#151722] border border-slate-800/70 rounded-xl p-6 space-y-6">
      <div className="flex items-center gap-2 text-white font-bold text-lg">
        <Shield className="w-5 h-5 text-blue-400" />
        <span>{t(isTeamMode ? "playerActions.sectionTitle" : "playerActions.sectionTitleFfa")}</span>
      </div>

      {showRegistrationBlock && (
        <div className="space-y-4">
          {!captainTeam && isRegistrationOpen ? (
            <form onSubmit={handleRegister} className="space-y-4">
              <div className={`grid grid-cols-1 ${registerGridCols} gap-3`}>
                {isTeamMode && (
                  <input
                    type="text"
                    required
                    minLength={1}
                    maxLength={TEAM_NAME_MAX_LENGTH}
                    value={teamName}
                    onChange={(e) => setTeamName(e.target.value)}
                    placeholder={t("playerActions.teamNamePlaceholder")}
                    className="rounded-lg bg-slate-900 border border-slate-700 px-4 py-2.5 text-white focus:border-blue-500 focus:outline-none"
                  />
                )}
                <input
                  type="text"
                  required
                  minLength={1}
                  maxLength={isTeamMode ? 50 : TEAM_NAME_MAX_LENGTH}
                  value={captainIngameName}
                  onChange={(e) => setCaptainIngameName(e.target.value)}
                  placeholder={t(
                    isTeamMode
                      ? "playerActions.captainIngameNamePlaceholder"
                      : "playerActions.participantNamePlaceholder",
                  )}
                  className="rounded-lg bg-slate-900 border border-slate-700 px-4 py-2.5 text-white focus:border-blue-500 focus:outline-none"
                />
                {showPlayerIdField && (
                  <input
                    type="text"
                    required={playerIdRequired}
                    pattern={isSwitchFriendCode ? "[Ss][Ww]-\\d{4}-\\d{4}-\\d{4}" : undefined}
                    title={playerIdPlaceholder}
                    maxLength={playerIdInputMaxLength}
                    value={captainFriendCode}
                    onChange={(e) => setCaptainFriendCode(e.target.value)}
                    placeholder={playerIdPlaceholder}
                    className="rounded-lg bg-slate-900 border border-slate-700 px-4 py-2.5 text-white focus:border-blue-500 focus:outline-none"
                  />
                )}
                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-500 px-5 py-2.5 text-sm font-semibold text-white transition-colors disabled:opacity-50"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
                  {t("playerActions.registerButton")}
                </button>
              </div>

              {isTeamMode && renderTeammatesEditor(members, setMembers, "added", registerFilledCount)}
            </form>
          ) : captainTeam ? (
            <div className="space-y-4 bg-slate-900/60 p-4 rounded-lg border border-slate-800">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <p className="text-sm font-medium text-slate-200">
                    {t(isTeamMode ? "playerActions.registeredAsCaptain" : "playerActions.registeredAsFfa", {
                      teamName: captainTeam.name,
                    })}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {captainTeam.is_checked_in && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                        <CheckCircle2 className="w-4 h-4" />
                        {t("playerActions.checkedInBadge")}
                      </span>
                    )}
                    {!captainTeam.is_checked_in && automationCheckinMode === "REQUIRED_MANUAL" && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/15 border border-indigo-500/30 px-2.5 py-0.5 text-xs font-medium text-indigo-200">
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        {t("playerActions.manualCheckinNotice")}
                      </span>
                    )}
                    {isTeamMode && requiredTeamSize !== null && (
                      isRosterIncomplete ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-500/30 px-2.5 py-0.5 text-xs font-semibold text-amber-300">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          {t("playerActions.rosterIncompleteBadge", {
                            current: currentRosterCount,
                            required: requiredTeamSize,
                          })}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                          <Users className="w-3.5 h-3.5" />
                          {t("playerActions.rosterReadyBadge", {
                            current: currentRosterCount,
                            required: requiredTeamSize,
                          })}
                        </span>
                      )
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2.5">
                  {!isEditingRoster && (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={startEditingRoster}
                      className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-50 ${
                        isRosterIncomplete
                          ? "bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200"
                          : "bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200"
                      }`}
                    >
                      <Pencil className="w-4 h-4" />
                      {t(
                        !isTeamMode
                          ? "playerActions.editProfileButtonFfa"
                          : isRosterIncomplete
                            ? "playerActions.completeRosterButton"
                            : "playerActions.editRosterButton",
                      )}
                    </button>
                  )}
                  {canCheckinNow && !captainTeam.is_checked_in && (
                    <button
                      type="button"
                      disabled={loading || isRosterIncomplete}
                      onClick={handleCheckin}
                      title={
                        isRosterIncomplete && requiredTeamSize !== null
                          ? t("playerActions.rosterIncompleteBadge", {
                              current: currentRosterCount,
                              required: requiredTeamSize,
                            })
                          : undefined
                      }
                      className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-sm font-semibold text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                      {t(isTeamMode ? "playerActions.checkinButton" : "playerActions.checkinButtonFfa")}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleUnregister}
                    className="inline-flex items-center gap-2 rounded-lg bg-red-600/20 hover:bg-red-600/30 border border-red-500/40 px-4 py-2 text-sm font-semibold text-red-300 transition-colors disabled:opacity-50"
                  >
                    <UserMinus className="w-4 h-4" />
                    {t(isTeamMode ? "playerActions.unregisterButton" : "playerActions.unregisterButtonFfa")}
                  </button>
                </div>
              </div>

              {!isEditingRoster && captainTeam.members.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-800/80">
                  {captainTeam.members.map((member) => (
                    <span
                      key={member.id}
                      className="inline-flex items-center gap-1.5 rounded-md bg-slate-950/70 border border-slate-800 px-2.5 py-1 text-xs text-slate-200"
                    >
                      <span className="font-medium">{member.ingame_name}</span>
                      {isTeamMode && member.is_captain && (
                        <span className="rounded bg-blue-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-blue-300">
                          {t("playerActions.captainBadge")}
                        </span>
                      )}
                      {member.friend_code && (
                        <span className="font-mono text-[11px] text-slate-400">({member.friend_code})</span>
                      )}
                    </span>
                  ))}
                </div>
              )}

              {isEditingRoster && (
                <form onSubmit={handleSaveRoster} className="space-y-4 pt-3 border-t border-slate-800">
                  <div className={`grid grid-cols-1 ${showPlayerIdField ? "sm:grid-cols-2" : ""} gap-3`}>
                    <input
                      type="text"
                      required
                      minLength={1}
                      maxLength={isTeamMode ? 50 : TEAM_NAME_MAX_LENGTH}
                      value={editCaptainName}
                      onChange={(e) => setEditCaptainName(e.target.value)}
                      placeholder={t(
                        isTeamMode
                          ? "playerActions.captainIngameNamePlaceholder"
                          : "playerActions.participantNamePlaceholder",
                      )}
                      className="rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
                    />
                    {showPlayerIdField && (
                      <input
                        type="text"
                        required={playerIdRequired}
                        pattern={isSwitchFriendCode ? "[Ss][Ww]-\\d{4}-\\d{4}-\\d{4}" : undefined}
                        title={playerIdPlaceholder}
                        maxLength={playerIdInputMaxLength}
                        value={editCaptainId}
                        onChange={(e) => setEditCaptainId(e.target.value)}
                        placeholder={playerIdPlaceholder}
                        className="rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
                      />
                    )}
                  </div>

                  {isTeamMode && renderTeammatesEditor(editMembers, setEditMembers, "edit", editFilledCount)}

                  <div className="flex flex-wrap justify-end gap-2.5">
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => setIsEditingRoster(false)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-4 py-2 text-sm font-semibold text-slate-300 transition-colors"
                    >
                      <X className="w-4 h-4" />
                      {t("playerActions.cancelEditButton")}
                    </button>
                    <button
                      type="submit"
                      disabled={loading}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 px-4 py-2 text-sm font-semibold text-white transition-colors disabled:opacity-50"
                    >
                      {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                      {t("playerActions.saveRosterButton")}
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : null}
        </div>
      )}

      {showScoreBlock && captainMatch?.state === "TO_REPORT" && (
        <form onSubmit={handleReportScore} className="bg-slate-900/60 p-4 rounded-lg border border-slate-800 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-200">
            <Trophy className="w-4 h-4 text-amber-400" />
            <span>
              {t("playerActions.reportScoreTitle")} ({captainMatch.team1_name} vs {captainMatch.team2_name})
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div className="flex flex-col gap-1">
              <label className="text-xs text-slate-400">{captainMatch.team1_name}</label>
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
              <label className="text-xs text-slate-400">{captainMatch.team2_name}</label>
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

      {showScoreBlock && captainMatch && captainMatch.state !== "TO_REPORT" && (
        <div className="bg-slate-900/60 p-4 rounded-lg border border-slate-800 space-y-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-slate-200">
            <Trophy className="w-4 h-4 text-amber-400" />
            {captainMatch.team1_name} {captainMatch.team1_score} - {captainMatch.team2_score} {captainMatch.team2_name}
          </p>
          {captainMatch.state === "TO_VALIDATE" && (
            <div className="space-y-3">
              <p className="text-sm text-slate-300">{t("playerActions.validateScorePrompt")}</p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => submitScore(captainMatch.id, captainMatch.team1_score, captainMatch.team2_score, t("playerActions.scoreValidatedSuccess"))}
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
          {captainMatch.state === "WAITING_OPPONENT" && (
            <p className="flex items-center gap-2 text-sm text-slate-300">
              <Clock className="w-4 h-4 text-blue-400" />
              {t("playerActions.waitingOpponent")}
            </p>
          )}
          {captainMatch.state === "WAITING_TO_APPROVAL" && (
            <p className="flex items-center gap-2 text-sm text-amber-300">
              <Shield className="w-4 h-4 text-amber-400" />
              {t("playerActions.waitingToApprovalNotice")}
            </p>
          )}
          {captainMatch.state === "CONTESTED" && (
            <p className="flex items-center gap-2 text-sm text-amber-300">
              <AlertTriangle className="w-4 h-4" />
              {t("playerActions.contestedNotice")}
            </p>
          )}
        </div>
      )}

      {pendingInvalidation && (
        <CheckinInvalidationModal
          current={pendingInvalidation.current}
          required={pendingInvalidation.required}
          canCheckinNow={canCheckinNow}
          loading={loading}
          onConfirmInvalidate={() => sendRosterUpdate(pendingInvalidation.payload, true)}
          onUnregister={handleUnregister}
          onCancel={() => setPendingInvalidation(null)}
        />
      )}
    </div>
  );
}
