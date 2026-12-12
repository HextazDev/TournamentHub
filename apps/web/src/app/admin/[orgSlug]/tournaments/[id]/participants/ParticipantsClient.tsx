"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Sparkles, UserPlus } from "lucide-react";
import { MAX_FAKE_TEAMS, generateSyntheticDiscordId, isDiscordSnowflake, isSyntheticDiscordId } from "@hub/shared";
import { botApiFetch } from "@/utils/api";
import { discordListQuery } from "@/lib/accessRules";
import { adminRosterPayload } from "@/lib/adminRosterForm";
import { useToast } from "@/context/ToastContext";
import { PromptModal } from "@/components/ui/PromptModal";
import { useTranslation } from "@/i18n/LanguageContext";
import { getErrorMessage, readApiError } from "@/utils/errors";
import { DeleteTeamModal, ParticipantsTable } from "./ParticipantsTable";
import { TeamFormModal, type TeamFormValues } from "./TeamFormModal";
import type { AdminTeam, DiscordGuildMember } from "./participantTypes";

interface ParticipantsClientProps {
  tournamentId: string;
  guildId: string;
  initialTeams: AdminTeam[];
}

/** Formulaire ouvert : ajout manuel ou édition d'une équipe existante. */
type TeamForm = { mode: "add" } | { mode: "edit"; team: AdminTeam };

export function ParticipantsClient({ tournamentId, guildId, initialTeams }: ParticipantsClientProps) {
  const router = useRouter();
  const { toast } = useToast();
  const { t } = useTranslation();
  const [teams, setTeams] = useState<AdminTeam[]>(initialTeams);
  const [form, setForm] = useState<TeamForm | null>(null);
  const [teamToDelete, setTeamToDelete] = useState<AdminTeam | null>(null);
  const [showFakeModal, setShowFakeModal] = useState(false);
  const [isGeneratingFake, setIsGeneratingFake] = useState(false);
  const [members, setMembers] = useState<DiscordGuildMember[]>([]);

  /** Membres du serveur Discord (capitaine), chargés une fois à la première ouverture d'un formulaire. */
  const loadMembersOnce = () => {
    if (members.length > 0 || !isDiscordSnowflake(guildId)) return;
    botApiFetch(`/api/discord/members?${discordListQuery(guildId, tournamentId)}`)
      .then((res) => res.json())
      .then((data: unknown) => {
        if (Array.isArray(data)) setMembers(data);
      })
      .catch((err: unknown) => console.error(err));
  };

  const openForm = (next: TeamForm) => {
    loadMembersOnce();
    setForm(next);
  };

  const failMessage = (err: unknown) => getErrorMessage(err) ?? t("common.unknown");

  const submitTeam = async (current: TeamForm, { name, captainId, roster }: TeamFormValues) => {
    const membersPayload = adminRosterPayload(roster, captainId);
    try {
      if (current.mode === "add") {
        const res = await botApiFetch("/api/teams", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tournament_id: tournamentId,
            guildId,
            name,
            captain_discord_id: captainId ?? generateSyntheticDiscordId(),
            members: membersPayload,
          }),
        });
        if (!res.ok) throw new Error((await readApiError(res)) ?? t("common.unknown"));
        const created: AdminTeam = await res.json();
        setTeams((prev) => [...prev, created]);
        toast.success(t("feedback.teamAdded"));
        if (created.presence_warning === true) toast.warning(t("feedback.teamAddedPresenceWarning"));
      } else {
        const { team } = current;
        // Sans capitaine Discord, une équipe garde son identifiant synthétique (jamais celui d'un vrai compte).
        const captainDiscordId =
          captainId ?? (isSyntheticDiscordId(team.captain_discord_id) ? team.captain_discord_id : generateSyntheticDiscordId());
        const res = await botApiFetch(`/api/teams/${team.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, captain_discord_id: captainDiscordId, guildId, members: membersPayload }),
        });
        if (!res.ok) throw new Error((await readApiError(res)) ?? t("common.unknown"));
        const updated: Partial<AdminTeam> = await res.json();
        setTeams((prev) =>
          prev.map((item) =>
            item.id === team.id
              ? { ...item, name, captain_discord_id: captainDiscordId, team_members: updated.team_members ?? [] }
              : item,
          ),
        );
        toast.success(t("feedback.teamUpdated"));
      }
      setForm(null);
      router.refresh();
    } catch (err: unknown) {
      console.error(err);
      const key = current.mode === "add" ? "feedback.addTeamFailed" : "feedback.editTeamFailed";
      toast.error(t(key, { message: failMessage(err) }));
    }
  };

  const handleGenerateFakeTeams = async (input: string) => {
    const count = parseInt(input, 10);
    if (isNaN(count) || count < 1 || count > MAX_FAKE_TEAMS) {
      toast.warning(t("feedback.fakeTeamsInvalidCount", { min: 1, max: MAX_FAKE_TEAMS }));
      return;
    }

    setIsGeneratingFake(true);
    try {
      const res = await botApiFetch("/api/teams/generate-fake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tournament_id: tournamentId, guildId, count }),
      });
      if (!res.ok) throw new Error((await readApiError(res)) ?? t("common.unknown"));
      const newTeams: AdminTeam[] = await res.json();
      setTeams((prev) => [...prev, ...newTeams]);
      setShowFakeModal(false);
      // Nombre réellement créé par le bot (qui plafonne à MAX_FAKE_TEAMS), pas le nombre demandé.
      toast.success(t("feedback.fakeTeamsAdded", { count: newTeams.length }));
      router.refresh();
    } catch (err: unknown) {
      console.error(err);
      toast.error(t("feedback.fakeTeamsFailed", { message: failMessage(err) }));
    } finally {
      setIsGeneratingFake(false);
    }
  };

  const handleToggleCheckIn = async (team: AdminTeam) => {
    const nextStatus = !team.is_checked_in;
    try {
      const res = await botApiFetch(`/api/teams/${team.id}/checkin`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_checked_in: nextStatus, guildId }),
      });
      if (!res.ok) throw new Error((await readApiError(res)) ?? t("common.unknown"));
      setTeams((prev) => prev.map((item) => (item.id === team.id ? { ...item, is_checked_in: nextStatus } : item)));
      toast.success(nextStatus ? t("feedback.teamCheckedIn") : t("feedback.teamCheckinCancelled"));
      router.refresh();
    } catch (err: unknown) {
      console.error(err);
      toast.error(t("feedback.updateFailed", { message: failMessage(err) }));
    }
  };

  const handleDeleteTeam = async () => {
    if (!teamToDelete) return;
    try {
      const res = await botApiFetch(`/api/teams/${teamToDelete.id}?guildId=${guildId}`, { method: "DELETE" });
      if (!res.ok) throw new Error((await readApiError(res)) ?? t("common.unknown"));
      setTeams((prev) => prev.filter((item) => item.id !== teamToDelete.id));
      setTeamToDelete(null);
      toast.success(t("feedback.teamDeleted"));
      router.refresh();
    } catch (err: unknown) {
      console.error(err);
      toast.error(t("feedback.deleteTeamFailed", { message: failMessage(err) }));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center bg-slate-800/50 p-4 rounded-xl border border-slate-700/50">
        <h2 className="text-xl font-bold text-white flex items-center gap-2">
          {t("adminParticipants.title")}
          <span className="text-sm font-normal px-2.5 py-0.5 rounded-full bg-slate-700 text-slate-300">
            {t("adminParticipants.registeredCount", { count: teams.length })}
          </span>
        </h2>
        <div className="flex gap-2">
          <button
            onClick={() => openForm({ mode: "add" })}
            className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg font-bold transition-colors shadow-lg shadow-blue-500/20"
          >
            <UserPlus className="w-4 h-4" />
            {t("adminParticipants.addManual")}
          </button>
          <button
            onClick={() => setShowFakeModal(true)}
            className="flex items-center gap-2 bg-yellow-600 hover:bg-yellow-700 text-white px-4 py-2 rounded-lg font-bold transition-colors shadow-lg shadow-yellow-500/20 cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            {t("adminParticipants.generateFake")}
          </button>
        </div>
      </div>

      <ParticipantsTable
        teams={teams}
        onToggleCheckIn={handleToggleCheckIn}
        onEdit={(team) => openForm({ mode: "edit", team })}
        onDelete={setTeamToDelete}
      />

      {form && (
        <TeamFormModal
          key={form.mode === "edit" ? form.team.id : "add"}
          {...(form.mode === "edit" ? { team: form.team } : {})}
          members={members}
          onSubmit={(values) => submitTeam(form, values)}
          onClose={() => setForm(null)}
        />
      )}

      {teamToDelete && <DeleteTeamModal team={teamToDelete} onConfirm={handleDeleteTeam} onClose={() => setTeamToDelete(null)} />}

      <PromptModal
        isOpen={showFakeModal}
        onClose={() => setShowFakeModal(false)}
        onSubmit={handleGenerateFakeTeams}
        title={t("adminParticipants.fakeTeamsTitle")}
        description={t("feedback.fakeTeamsPrompt")}
        defaultValue="8"
        inputType="number"
        min={1}
        max={MAX_FAKE_TEAMS}
        placeholder={t("adminParticipants.fakeTeamsPlaceholder")}
        confirmText={t("adminParticipants.fakeTeamsConfirm")}
        isLoading={isGeneratingFake}
      />
    </div>
  );
}
