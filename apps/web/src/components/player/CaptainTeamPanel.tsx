"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Clock, Loader2, Pencil, Save, UserMinus, Users, X } from "lucide-react";
import { TEAM_NAME_MAX_LENGTH, toLegacyCheckinMode, type AutomationCheckinMode } from "@hub/shared";
import { botApiFetch } from "@/utils/api";
import { useTranslation } from "@/i18n/LanguageContext";
import { useToast } from "@/context/ToastContext";
import { getErrorMessage, readApiError } from "@/utils/errors";
import { CheckinInvalidationModal } from "@/components/CheckinInvalidationModal";
import {
  buildEditDraftFromTeam,
  countFilledMembers,
  getCurrentRosterCount,
  normalizeTeammates,
  shouldConfirmCheckinInvalidation,
  type CaptainTeamInfo,
  type MemberDraft,
  type PendingInvalidationState,
  type RosterUpdatePayload,
} from "@/lib/webRosterForm";
import type { PlayerFormConfig } from "./playerFormConfig";
import { PlayerIdInput, TeammatesEditor } from "./TeammatesEditor";

interface CaptainTeamPanelProps {
  tournamentId: string;
  team: CaptainTeamInfo;
  config: PlayerFormConfig;
  automationCheckinMode: AutomationCheckinMode;
  canCheckinNow: boolean;
}

/** Équipe inscrite du capitaine : statut, check-in, édition du roster et désinscription. */
export function CaptainTeamPanel({ tournamentId, team, config, automationCheckinMode, canCheckinNow }: CaptainTeamPanelProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const router = useRouter();
  const { isTeamMode, requiredTeamSize, showPlayerIdField, playerIdRequired } = config;
  const checkinMode = toLegacyCheckinMode(automationCheckinMode);

  const [isEditingRoster, setIsEditingRoster] = useState(false);
  const [editCaptainName, setEditCaptainName] = useState("");
  const [editCaptainId, setEditCaptainId] = useState("");
  const [editMembers, setEditMembers] = useState<MemberDraft[]>([]);
  const [pendingInvalidation, setPendingInvalidation] = useState<PendingInvalidationState | null>(null);
  const [loading, setLoading] = useState(false);

  const currentRosterCount = getCurrentRosterCount(team);
  const isRosterIncomplete = isTeamMode && requiredTeamSize !== null && currentRosterCount < requiredTeamSize;

  const startEditingRoster = () => {
    const draft = buildEditDraftFromTeam(team);
    setEditCaptainName(draft.captainName);
    setEditCaptainId(draft.captainId);
    setEditMembers(draft.members);
    setIsEditingRoster(true);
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

  const handleSaveRoster = async (e: FormEvent) => {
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
        isCheckedIn: team.is_checked_in,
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

  return (
    <>
      <div className="space-y-4 bg-slate-900/60 p-4 rounded-lg border border-slate-800">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-slate-200">
              {t(isTeamMode ? "playerActions.registeredAsCaptain" : "playerActions.registeredAsFfa", {
                teamName: team.name,
              })}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {team.is_checked_in && (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                  <CheckCircle2 className="w-4 h-4" />
                  {t("playerActions.checkedInBadge")}
                </span>
              )}
              {!team.is_checked_in && automationCheckinMode === "REQUIRED_MANUAL" && (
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
            {canCheckinNow && !team.is_checked_in && (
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

        {!isEditingRoster && team.members.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-800/80">
            {team.members.map((member) => (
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
              {showPlayerIdField && <PlayerIdInput config={config} value={editCaptainId} onChange={setEditCaptainId} />}
            </div>

            {isTeamMode && (
            <TeammatesEditor
              config={config}
              drafts={editMembers}
              onChange={setEditMembers}
              rowPrefix="edit"
              filledCount={countFilledMembers(editCaptainName, editMembers)}
            />
          )}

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
    </>
  );
}
