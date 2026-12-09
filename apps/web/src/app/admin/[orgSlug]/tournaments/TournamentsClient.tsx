"use client";

import { useState } from "react";
import { Plus, Trophy, AlertTriangle, Loader2, Trash2, Settings, Gamepad2, Monitor, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { botApiFetch } from '@/utils/api';
import { useToast } from "@/context/ToastContext";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { useTranslation } from "@/i18n/LanguageContext";
import { getErrorMessage, readApiError } from "@/utils/errors";
import { formatGameType, formatPlatform, formatTeamSizeBadge } from "@/lib/gameType";
import {
  GAME_TYPE_MAX_LENGTH,
  KNOWN_GAME_TYPES,
  MATCH_FORMAT_SUMMARY_MAX_LENGTH,
  TEAM_SIZE_MAX,
  TEAM_SIZE_MIN,
  TOURNAMENT_PLATFORMS,
  type ParticipationMode,
  type Tournament,
  type TournamentPlatform,
} from "@hub/shared";

const CUSTOM_GAME_OPTION = "__CUSTOM__";

interface TournamentsClientProps {
  guildId: string;
  tournaments: Tournament[];
  /** SEC-21 : un TO de tournoi ne crée ni ne supprime de tournoi (le bot et la route web le refusent aussi). */
  canCreate: boolean;
  canDelete: boolean;
}

export function TournamentsClient({ guildId, tournaments, canCreate, canDelete }: TournamentsClientProps) {
  const router = useRouter();
  const { toast } = useToast();
  const { t, locale } = useTranslation();

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creating, setCreating] = useState(false);
  const [tournamentToDelete, setTournamentToDelete] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [gamePreset, setGamePreset] = useState<string>("GENERIC");
  const [customGame, setCustomGame] = useState("");
  const [participationMode, setParticipationMode] = useState<ParticipationMode>("TEAM");
  const [teamSizeInput, setTeamSizeInput] = useState("");
  const [platform, setPlatform] = useState<TournamentPlatform>("CROSSPLAY");
  const [matchFormatSummary, setMatchFormatSummary] = useState("");
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const resetForm = () => {
    setName("");
    setDescription("");
    setGamePreset("GENERIC");
    setCustomGame("");
    setParticipationMode("TEAM");
    setTeamSizeInput("");
    setPlatform("CROSSPLAY");
    setMatchFormatSummary("");
    setFormErrors({});
  };

  const handleDelete = async () => {
    if (!tournamentToDelete) return;
    try {
      setDeleting(true);

      const response = await fetch(`/api/tournaments/${tournamentToDelete.id}?guildId=${guildId}`, {
        method: "DELETE",
      });

      if (!response.ok) {
        throw new Error((await readApiError(response)) ?? t("adminTournaments.deleteForbidden"));
      }

      setTournamentToDelete(null);
      toast.success(t("adminTournaments.deletedSuccess"));
      router.refresh();
    } catch (err: unknown) {
      console.error("Delete Error:", err);
      toast.error(t("feedback.deleteFailed", { message: getErrorMessage(err) ?? t("common.unknown") }));
    } finally {
      setDeleting(false);
    }
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextErrors: Record<string, string> = {};

    const trimmedName = name.trim();
    if (trimmedName.length < 3) {
      nextErrors.name = t("adminTournaments.nameMinError");
    }

    const resolvedGameType = gamePreset === CUSTOM_GAME_OPTION ? customGame.trim() : gamePreset;
    if (gamePreset === CUSTOM_GAME_OPTION) {
      if (resolvedGameType.length === 0) {
        nextErrors.customGame = t("adminTournaments.customGameRequired");
      } else if (resolvedGameType.length > GAME_TYPE_MAX_LENGTH) {
        nextErrors.customGame = t("adminTournaments.customGameTooLong");
      }
    }

    let resolvedTeamSize: number | null = null;
    if (participationMode === "TEAM" && teamSizeInput.trim().length > 0) {
      const parsedSize = Number(teamSizeInput.trim());
      if (!Number.isInteger(parsedSize) || parsedSize < TEAM_SIZE_MIN || parsedSize > TEAM_SIZE_MAX) {
        nextErrors.teamSize = t("adminTournaments.teamSizeInvalid");
      } else {
        resolvedTeamSize = parsedSize;
      }
    }

    const trimmedSummary = matchFormatSummary.trim();
    if (trimmedSummary.length > MATCH_FORMAT_SUMMARY_MAX_LENGTH) {
      nextErrors.matchFormatSummary = t("adminTournaments.matchFormatTooLong");
    }

    setFormErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setCreating(true);
    try {
      const res = await botApiFetch('/api/tournaments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          guildId,
          name: trimmedName,
          description: description.trim() || null,
          game_type: resolvedGameType,
          participation_mode: participationMode,
          team_size: participationMode === "FFA" ? null : resolvedTeamSize,
          platform,
          match_format_summary: trimmedSummary.length > 0 ? trimmedSummary : null,
        }),
      });

      if (!res.ok) {
        throw new Error((await readApiError(res)) ?? t("common.unknown"));
      }

      const created = await res.json();

      setShowCreateModal(false);
      resetForm();
      toast.success(t("adminTournaments.createdSuccess"));
      router.push(`/admin/${guildId}/tournaments/${created.id}`);
    } catch (err: unknown) {
      console.error(err);
      toast.error(t("feedback.createTournamentFailed", { message: getErrorMessage(err) ?? t("common.unknown") }));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="p-6 md:p-8 w-full max-w-[1600px] mx-auto space-y-8">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold text-white mb-2">{t("adminTournaments.title")}</h1>
          <p className="text-slate-400">{t("adminTournaments.subtitle")}</p>
        </div>
        {canCreate && (
          <button
            onClick={() => setShowCreateModal(true)}
            className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-xl font-medium flex items-center gap-2 transition-colors"
          >
            <Plus className="w-5 h-5" />
            {t("adminTournaments.createButton")}
          </button>
        )}
      </div>

      {tournaments.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {tournaments.map((tournament) => {
            const sizeBadge = formatTeamSizeBadge(tournament.participation_mode, tournament.team_size, locale);
            return (
              <div key={tournament.id} className="bg-slate-900 border border-slate-700/50 rounded-2xl overflow-hidden shadow-xl flex flex-col justify-between">
                <div className="bg-slate-800 p-6 border-b border-slate-700">
                  <div className="flex justify-between items-start mb-4">
                    <div className="flex flex-col items-start gap-2">
                      <span className={`text-xs font-bold px-2 py-1 rounded ${
                        tournament.status === 'ACTIVE' || tournament.status === 'REGISTRATION' ? 'bg-green-500/20 text-green-400' :
                        tournament.status === 'COMPLETED' ? 'bg-blue-500/20 text-blue-400' :
                        tournament.status === 'ARCHIVED' ? 'bg-slate-500/20 text-slate-400' : 'bg-yellow-500/20 text-yellow-400'
                      }`}>
                        {tournament.status}
                      </span>
                      <h2 className="text-2xl font-bold text-white leading-tight">{tournament.name}</h2>
                    </div>
                    {canDelete && (
                      <button
                        onClick={() => setTournamentToDelete({ id: tournament.id, name: tournament.name })}
                        title={t("adminTournaments.deleteTitle")}
                        className="p-2 ml-4 bg-slate-700/50 hover:bg-red-500/20 text-slate-400 hover:text-red-400 rounded-lg transition-colors shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-5 h-5" />
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2 mb-3 text-xs">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-500/20">
                      <Gamepad2 className="w-3.5 h-3.5" />
                      {formatGameType(tournament.game_type, locale)}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-700/70 text-slate-300">
                      <Monitor className="w-3.5 h-3.5" />
                      {formatPlatform(tournament.platform, locale)}
                    </span>
                    {sizeBadge && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-purple-500/15 text-purple-300 border border-purple-500/20">
                        <Users className="w-3.5 h-3.5" />
                        {sizeBadge}
                      </span>
                    )}
                  </div>
                  {tournament.description && (
                    <p className="text-slate-400 mb-4 line-clamp-2">{tournament.description}</p>
                  )}
                  <div className="flex flex-wrap gap-4 text-sm text-slate-500">
                    <span>ID: {tournament.id.split('-')[0]}...</span>
                    <span>📅 {tournament.start_at ? new Date(tournament.start_at).toLocaleDateString(locale === "en" ? "en-US" : "fr-FR") : t("adminTournaments.draft")}</span>
                  </div>
                </div>
                <div className="p-4 bg-slate-900/50">
                  <button
                    onClick={() => router.push(`/admin/${guildId}/tournaments/${tournament.id}`)}
                    className="w-full bg-slate-700 hover:bg-slate-600 text-white px-6 py-3 rounded-xl font-bold transition-colors flex justify-center items-center gap-2"
                  >
                    <Settings className="w-5 h-5" /> {t("adminTournaments.controlRoom")}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="bg-slate-800/30 border border-slate-700/50 border-dashed rounded-2xl p-12 text-center">
          <Trophy className="w-16 h-16 text-slate-600 mx-auto mb-4" />
          <h2 className="text-xl font-bold text-slate-300 mb-2">{t("adminTournaments.noActiveTitle")}</h2>
          <p className="text-slate-500 max-w-md mx-auto mb-6">
            {t(canCreate ? "adminTournaments.noActiveDesc" : "adminTournaments.noManagedDesc")}
          </p>
          {canCreate && (
            <button
              onClick={() => setShowCreateModal(true)}
              className="bg-blue-600 hover:bg-blue-500 text-white px-6 py-3 rounded-xl font-bold flex items-center gap-2 mx-auto transition-colors"
            >
              <Plus className="w-5 h-5" />
              {t("adminTournaments.createDraftButton")}
            </button>
          )}
        </div>
      )}

      {canCreate && showCreateModal && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center p-4 z-50 animate-in fade-in">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto">
            <div className="p-6 border-b border-slate-800 flex justify-between items-center sticky top-0 bg-slate-900 z-10">
              <h2 className="text-xl font-bold text-white">{t("adminTournaments.newEditionModal")}</h2>
              <button
                type="button"
                onClick={() => {
                  setShowCreateModal(false);
                  resetForm();
                }}
                className="text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            <form onSubmit={onSubmit} className="p-6 space-y-4">
              <div>
                <label htmlFor="create-tournament-name" className="block text-sm font-medium text-slate-300 mb-1">
                  {t("adminTournaments.tournamentNameLabel")} <span className="text-red-500">*</span>
                </label>
                <input
                  id="create-tournament-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-4 py-2 text-white outline-none focus:border-blue-500"
                  placeholder={t("adminTournaments.namePlaceholder")}
                />
                {formErrors.name && <p className="text-red-400 text-xs mt-1">{formErrors.name}</p>}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="create-tournament-game" className="block text-sm font-medium text-slate-300 mb-1">
                    {t("adminTournaments.gameLabel")}
                  </label>
                  <select
                    id="create-tournament-game"
                    value={gamePreset}
                    onChange={(e) => setGamePreset(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-blue-500"
                  >
                    {KNOWN_GAME_TYPES.map((code) => (
                      <option key={code} value={code}>
                        {formatGameType(code, locale)}
                      </option>
                    ))}
                    <option value={CUSTOM_GAME_OPTION}>{t("adminTournaments.customGameOption")}</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="create-tournament-platform" className="block text-sm font-medium text-slate-300 mb-1">
                    {t("adminTournaments.platformLabel")}
                  </label>
                  <select
                    id="create-tournament-platform"
                    value={platform}
                    onChange={(e) => setPlatform(e.target.value as TournamentPlatform)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-blue-500"
                  >
                    {TOURNAMENT_PLATFORMS.map((plat) => (
                      <option key={plat} value={plat}>
                        {formatPlatform(plat, locale)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {gamePreset === CUSTOM_GAME_OPTION && (
                <div>
                  <label htmlFor="create-tournament-custom-game" className="block text-sm font-medium text-slate-300 mb-1">
                    {t("adminTournaments.customGameOption")} <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="create-tournament-custom-game"
                    type="text"
                    maxLength={GAME_TYPE_MAX_LENGTH}
                    value={customGame}
                    onChange={(e) => setCustomGame(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-4 py-2 text-white outline-none focus:border-blue-500"
                    placeholder={t("adminTournaments.customGamePlaceholder")}
                  />
                  {formErrors.customGame && <p className="text-red-400 text-xs mt-1">{formErrors.customGame}</p>}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="create-tournament-mode" className="block text-sm font-medium text-slate-300 mb-1">
                    {t("adminTournaments.participationModeLabel")}
                  </label>
                  <select
                    id="create-tournament-mode"
                    value={participationMode}
                    onChange={(e) => setParticipationMode(e.target.value as ParticipationMode)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white outline-none focus:border-blue-500"
                  >
                    <option value="TEAM">{t("adminTournaments.participationModeTeam")}</option>
                    <option value="FFA">{t("adminTournaments.participationModeFfa")}</option>
                  </select>
                </div>

                {participationMode === "TEAM" && (
                  <div>
                    <label htmlFor="create-tournament-team-size" className="block text-sm font-medium text-slate-300 mb-1">
                      {t("adminTournaments.teamSizeLabel")}
                    </label>
                    <input
                      id="create-tournament-team-size"
                      type="number"
                      min={TEAM_SIZE_MIN}
                      max={TEAM_SIZE_MAX}
                      step={1}
                      value={teamSizeInput}
                      onChange={(e) => setTeamSizeInput(e.target.value)}
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-4 py-2 text-white outline-none focus:border-blue-500"
                      placeholder={t("adminTournaments.teamSizePlaceholder")}
                    />
                    {formErrors.teamSize && <p className="text-red-400 text-xs mt-1">{formErrors.teamSize}</p>}
                  </div>
                )}
              </div>

              {participationMode === "TEAM" && (
                <p className="text-xs text-slate-400 -mt-2">{t("adminTournaments.teamSizeHelp")}</p>
              )}

              <div>
                <label htmlFor="create-tournament-format-summary" className="block text-sm font-medium text-slate-300 mb-1">
                  {t("adminTournaments.matchFormatLabel")}
                </label>
                <input
                  id="create-tournament-format-summary"
                  type="text"
                  maxLength={MATCH_FORMAT_SUMMARY_MAX_LENGTH}
                  value={matchFormatSummary}
                  onChange={(e) => setMatchFormatSummary(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-4 py-2 text-white outline-none focus:border-blue-500"
                  placeholder={t("adminTournaments.matchFormatPlaceholder")}
                />
                {formErrors.matchFormatSummary && (
                  <p className="text-red-400 text-xs mt-1">{formErrors.matchFormatSummary}</p>
                )}
              </div>

              <div>
                <label htmlFor="create-tournament-desc" className="block text-sm font-medium text-slate-300 mb-1">
                  {t("adminTournaments.descLabel")}
                </label>
                <textarea
                  id="create-tournament-desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-4 py-2 text-white outline-none focus:border-blue-500 h-24 resize-none"
                  placeholder={t("adminTournaments.descPlaceholder")}
                />
              </div>

              <div className="bg-blue-950/40 border border-blue-800/50 rounded-lg p-4 flex gap-3 text-sm text-blue-400 my-4">
                <AlertTriangle className="w-5 h-5 shrink-0 text-blue-400" />
                <p>{t("adminTournaments.draftWarning")}</p>
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateModal(false);
                    resetForm();
                  }}
                  className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-300 px-4 py-2 rounded-xl font-medium transition-colors"
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="flex-1 bg-blue-600 hover:bg-blue-500 disabled:bg-blue-600/50 disabled:text-white/50 text-white px-4 py-2 rounded-xl font-bold flex items-center justify-center gap-2 transition-colors shadow-lg shadow-blue-900/20"
                >
                  {creating ? <><Loader2 className="w-5 h-5 animate-spin" /> {t("adminTournaments.creating")}</> : t("adminTournaments.createDraftSubmit")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Suppression Tournoi */}
      <ConfirmModal
        isOpen={!!tournamentToDelete}
        onClose={() => setTournamentToDelete(null)}
        onConfirm={handleDelete}
        title={t("adminTournaments.deleteModalTitle")}
        description={tournamentToDelete ? t("adminTournaments.deleteConfirm", { name: tournamentToDelete.name }) : ""}
        confirmText={t("common.deletePermanently")}
        variant="danger"
        icon={Trash2}
        isLoading={deleting}
      />
    </div>
  );
}
