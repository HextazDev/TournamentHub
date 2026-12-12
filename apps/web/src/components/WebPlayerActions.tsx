"use client";

import { Shield } from "lucide-react";
import type { AutomationCheckinMode, ParticipationMode, PlayerIdType } from "@hub/shared";
import { useTranslation } from "@/i18n/LanguageContext";
import type { CaptainTeamInfo, CaptainTeamMember } from "@/lib/webRosterForm";
import { CaptainTeamPanel } from "./player/CaptainTeamPanel";
import { MatchScorePanel, type CaptainMatch } from "./player/MatchScorePanel";
import { buildPlayerFormConfig } from "./player/playerFormConfig";
import { RegistrationForm } from "./player/RegistrationForm";

export type { CaptainMatch, CaptainTeamInfo, CaptainTeamMember };

interface WebPlayerActionsProps {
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
}

/** Actions Web du joueur connecté : inscription, roster et check-in avant le lancement, score pendant le tournoi. */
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
}: WebPlayerActionsProps) {
  const { t } = useTranslation();

  if (!viewerDiscordId) return null;

  const isPreLaunch = status === "DRAFT" || status === "REGISTRATION";
  const showRegistrationBlock = isPreLaunch && (isRegistrationOpen || captainTeam !== null);
  const showScoreBlock = status === "ACTIVE" && captainMatch !== null;
  if (!showRegistrationBlock && !showScoreBlock) return null;

  const config = buildPlayerFormConfig({ participationMode, teamSize, playerIdType, playerIdLabel, playerIdRequired }, t);

  return (
    <div className="bg-[#151722] border border-slate-800/70 rounded-xl p-6 space-y-6">
      <div className="flex items-center gap-2 text-white font-bold text-lg">
        <Shield className="w-5 h-5 text-blue-400" />
        <span>{t(config.isTeamMode ? "playerActions.sectionTitle" : "playerActions.sectionTitleFfa")}</span>
      </div>

      {showRegistrationBlock && (
        <div className="space-y-4">
          {captainTeam ? (
            <CaptainTeamPanel
              tournamentId={tournamentId}
              team={captainTeam}
              config={config}
              automationCheckinMode={automationCheckinMode}
              canCheckinNow={canCheckinNow}
            />
          ) : (
            <RegistrationForm tournamentId={tournamentId} config={config} participationMode={participationMode} teamSize={teamSize} />
          )}
        </div>
      )}

      {showScoreBlock && captainMatch && <MatchScorePanel match={captainMatch} />}
    </div>
  );
}
