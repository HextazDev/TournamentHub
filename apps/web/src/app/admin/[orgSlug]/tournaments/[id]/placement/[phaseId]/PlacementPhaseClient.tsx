"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Maximize2, RotateCcw, Save } from "lucide-react";
import { botApiFetch } from "@/utils/api";
import { useToast } from "@/context/ToastContext";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { useTranslation } from "@/i18n/LanguageContext";
import { getErrorMessage, readApiError } from "@/utils/errors";
import { buildSeedingParticipants, computePlacementSlots } from "@/lib/placementLayout";
import type { PhaseSummary } from "@/types/tournament";
import { BracketPreview } from "./BracketPreview";
import { GroupsPreview } from "./GroupsPreview";
import { SeedRosterPanel } from "./SeedRosterPanel";
import { SwissPreview } from "./SwissPreview";
import { TeamPickerModal } from "./TeamPickerModal";
import type { PlacementPhaseTeam, PlacementTeam } from "./placementTypes";

interface PlacementPhaseClientProps {
  guildId: string;
  phase: PhaseSummary;
  availableTeams: PlacementTeam[];
  initialPhaseTeams: PlacementPhaseTeam[];
}

export function PlacementPhaseClient({ guildId, phase, availableTeams, initialPhaseTeams }: PlacementPhaseClientProps) {
  const router = useRouter();
  const { t } = useTranslation();
  const { toast } = useToast();

  const isGroups = phase.format === "ROUND_ROBIN";
  const isSwiss = phase.format === "SWISS";
  const isDoubleElim = phase.format === "DOUBLE_ELIM";
  const { totalSlots, activeSlots } = computePlacementSlots(phase.format, phase.bracket_size, availableTeams.length);

  // Emplacements : index + 1 = seed. Un seed négatif (départ en loser bracket) occupe l'emplacement |seed|.
  const [seeds, setSeeds] = useState<Array<PlacementTeam | null>>(() => {
    const slots: Array<PlacementTeam | null> = new Array(totalSlots).fill(null);
    for (const pt of initialPhaseTeams) {
      const index = Math.abs(pt.seed) - 1;
      if (index >= 0 && index < slots.length) slots[index] = pt.teams;
    }
    return slots;
  });
  const [loserSeeds, setLoserSeeds] = useState<Record<number, boolean>>(() =>
    Object.fromEntries(initialPhaseTeams.filter((pt) => pt.seed < 0).map((pt) => [Math.abs(pt.seed), true])),
  );
  const [isSaving, setIsSaving] = useState(false);
  const [showResetModal, setShowResetModal] = useState(false);
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [pickerSeed, setPickerSeed] = useState<number | null>(null);

  const placedIds = new Set(seeds.flatMap((team) => (team ? [team.id] : [])));
  const unplacedTeams = availableTeams.filter((team) => !placedIds.has(team.id));

  const setSlot = (seed: number, team: PlacementTeam | null) => {
    setSeeds((prev) => prev.map((current, index) => (index === seed - 1 ? team : current)));
  };

  const handleAutoFill = () => {
    if (unplacedTeams.length === 0) {
      toast.info(t("adminPlacement.noTeamsAvailable"));
      return;
    }
    const queue = [...unplacedTeams];
    setSeeds((prev) => prev.map((current, index) => (current || index >= activeSlots ? current : (queue.shift() ?? null))));
    toast.success(t("adminPlacement.autoFillSuccess"));
  };

  const handleResetSeeding = () => {
    setSeeds(new Array(totalSlots).fill(null));
    setShowResetModal(false);
    toast.success(t("adminPlacement.resetSuccess"));
  };

  const handleSaveSeeding = async () => {
    setIsSaving(true);
    try {
      const res = await botApiFetch(`/api/phases/${phase.id}/seeding`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ participants: buildSeedingParticipants(seeds, loserSeeds), guildId }),
      });
      if (!res.ok) {
        throw new Error((await readApiError(res)) ?? t("adminPlacement.saveFailed"));
      }
      setShowSaveModal(false);
      toast.success(t("adminPlacement.saveSuccess"));
      router.refresh();
    } catch (e: unknown) {
      console.error(e);
      toast.error(t("feedback.genericError", { message: getErrorMessage(e) ?? t("common.unknown") }));
    } finally {
      setIsSaving(false);
    }
  };

  const slotActions = { onAdd: setPickerSeed, onRemove: (seed: number) => setSlot(seed, null) };

  const formatLabel = isGroups
    ? t("adminStructure.roundRobin")
    : isSwiss
      ? t("adminStructure.swiss")
      : isDoubleElim
        ? t("adminStructure.doubleElim")
        : t("adminStructure.singleElim");

  return (
    <div className="flex flex-col lg:grid lg:grid-cols-12 gap-6 flex-1 min-h-0">
      <SeedRosterPanel
        seeds={seeds}
        activeSlots={activeSlots}
        isDoubleElim={isDoubleElim}
        loserSeeds={loserSeeds}
        onToggleLoser={(seed) => setLoserSeeds((prev) => ({ ...prev, [seed]: !prev[seed] }))}
        onAutoFill={handleAutoFill}
        onReset={() => setShowResetModal(true)}
        onSave={() => setShowSaveModal(true)}
        isSaving={isSaving}
        {...slotActions}
      />

      <div className="col-span-12 lg:col-span-8 bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-xl flex flex-col h-[50vh] lg:h-[calc(100vh-12rem)] shrink-0 lg:shrink">
        <div className="px-6 py-4 border-b border-slate-800 bg-slate-800/50 shrink-0 flex justify-between items-center">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Maximize2 className="w-5 h-5 text-slate-400" />
            {t("adminPlacement.previewTitle")} <span className="opacity-50 font-normal">({formatLabel})</span>
          </h2>
        </div>

        <div className="p-6 md:p-8 flex-1 overflow-auto bg-[#0f111a]">
          {isGroups ? (
            <GroupsPreview seeds={seeds} groupCount={phase.max_groups || 1} {...slotActions} />
          ) : isSwiss ? (
            <SwissPreview seeds={seeds} {...slotActions} />
          ) : (
            <BracketPreview seeds={seeds} loserSeeds={loserSeeds} isDoubleElim={isDoubleElim} {...slotActions} />
          )}
        </div>
      </div>

      {pickerSeed !== null && (
        <TeamPickerModal
          seed={pickerSeed}
          teams={unplacedTeams}
          onSelect={(team) => {
            setSlot(pickerSeed, team);
            setPickerSeed(null);
          }}
          onClose={() => setPickerSeed(null)}
        />
      )}

      <ConfirmModal
        isOpen={showResetModal}
        onClose={() => setShowResetModal(false)}
        onConfirm={handleResetSeeding}
        title={t("adminPlacement.resetSeeding")}
        description={t("adminPlacement.resetConfirm")}
        confirmText={t("adminPlacement.resetButton")}
        variant="danger"
        icon={RotateCcw}
      />

      <ConfirmModal
        isOpen={showSaveModal}
        onClose={() => setShowSaveModal(false)}
        onConfirm={handleSaveSeeding}
        title={t("adminPlacement.saveSeeding")}
        description={t("adminPlacement.saveConfirm")}
        confirmText={t("adminPlacement.saveAndGenerate")}
        variant="primary"
        icon={Save}
        isLoading={isSaving}
      />
    </div>
  );
}
