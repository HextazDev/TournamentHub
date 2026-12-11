export const dynamic = 'force-dynamic';

import { supabaseAdmin } from "@/lib/supabase-admin";
import { getReadableTournament, getViewerSession } from "@/lib/viewer";
import { formatGameType, formatPlatform, formatTeamCount } from "@/lib/gameType";
import { WebPlayerActions } from "@/components/WebPlayerActions";
import { notFound } from "next/navigation";
import { Calendar, Gamepad2, Monitor, Users } from "lucide-react";
import { formatRoundName, isTournamentRegistrationOpen, readTournamentAutomationSettings } from "@hub/shared";
import { t } from "@/i18n";
import { getServerLocale } from "@/i18n/server";
import { LocalizedDate } from "@/components/ui/LocalizedDate";

export default async function PublicTournamentOverview({
  params,
}: {
  params: Promise<{ orgSlug: string; id: string }>;
}) {
  const { orgSlug: guildId, id } = await params;
  const [tournament, viewer, locale] = await Promise.all([
    getReadableTournament(guildId, id),
    getViewerSession(),
    getServerLocale(),
  ]);
  if (!tournament) notFound();

  // Parallel fetching
  const [
    { data: phases },
    { data: teams },
    { data: captainTeamRow },
  ] = await Promise.all([
    supabaseAdmin.from("phases").select("id").eq("tournament_id", id),
    supabaseAdmin.from("teams").select("id").eq("tournament_id", id).eq("is_checked_in", true),
    viewer.discordId
      ? supabaseAdmin
          .from("teams")
          .select("id, name, is_checked_in, team_members(id, ingame_name, friend_code, is_captain, created_at)")
          .eq("tournament_id", id)
          .eq("captain_discord_id", viewer.discordId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const totalTeams = teams?.length || 0;

  // Manual fetching of matches
  let matches: any[] = [];
  if (phases && phases.length > 0) {
    const phaseIds = phases.map(p => p.id);
    const { data } = await supabaseAdmin
      .from("matches")
      .select("*, team1:team1_id(*), team2:team2_id(*), phase:phase_id(name, phase_order, format)")
      .in("phase_id", phaseIds);
    if (data) matches = data;
  }

  // Split into recent and upcoming and limit to 4
  const recentMatches = matches
    .filter(m => m.status === 'COMPLETED' || m.status === 'FF' || m.status === 'BYE')
    .sort((a, b) => {
      const orderA = a.phase?.phase_order || 0;
      const orderB = b.phase?.phase_order || 0;
      if (orderB !== orderA) return orderB - orderA;
      
      const dateA = new Date(a.updated_at || a.created_at).getTime();
      const dateB = new Date(b.updated_at || b.created_at).getTime();
      return dateB - dateA;
    })
    .slice(0, 4);

  const upcomingMatches = matches
    .filter(m => m.status !== 'COMPLETED' && m.status !== 'FF' && m.status !== 'BYE')
    .sort((a, b) => {
      const orderA = a.phase?.phase_order || 0;
      const orderB = b.phase?.phase_order || 0;
      if (orderA !== orderB) return orderA - orderB;
      
      const roundA = a.round_number || 0;
      const roundB = b.round_number || 0;
      if (roundA !== roundB) return roundA - roundB;
      
      return (a.match_number || 0) - (b.match_number || 0);
    })
    .slice(0, 4);

  const automation = readTournamentAutomationSettings(tournament);
  const now = new Date();
  const checkinStart = tournament.checkin_start_at ? new Date(tournament.checkin_start_at) : null;
  const checkinEnd = tournament.checkin_end_at ? new Date(tournament.checkin_end_at) : null;
  const canCheckinNow =
    tournament.status === "REGISTRATION" &&
    automation.checkin_mode === "REQUIRED_AUTO" &&
    (!checkinStart || now >= checkinStart) &&
    (!checkinEnd || now <= checkinEnd);

  const rawCaptainMembers = Array.isArray(captainTeamRow?.team_members)
    ? (captainTeamRow.team_members as Array<{
        id?: unknown;
        ingame_name?: unknown;
        friend_code?: unknown;
        is_captain?: unknown;
        created_at?: unknown;
      }>)
    : [];
  const sortedCaptainMembers = [...rawCaptainMembers]
    .sort((a, b) => {
      const capA = a.is_captain === true ? 0 : 1;
      const capB = b.is_captain === true ? 0 : 1;
      if (capA !== capB) return capA - capB;
      return String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""));
    })
    .map((m, idx) => ({
      id: typeof m.id === "string" && m.id.length > 0 ? m.id : `member-${idx}`,
      ingame_name: typeof m.ingame_name === "string" ? m.ingame_name : "",
      friend_code: typeof m.friend_code === "string" ? m.friend_code : "",
      is_captain: m.is_captain === true,
    }));

  // UX-01 : le prochain match du capitaine, quel que soit son état, pour ne jamais faire disparaître son action.
  const captainMatchRaw = captainTeamRow
    ? [...matches]
        .sort((a, b) => (a.round_number || 0) - (b.round_number || 0))
        .find(
          (m) =>
            ["PENDING", "IN_PROGRESS", "WAITING_VALIDATION", "CONTESTED"].includes(m.status) &&
            (m.team1_id === captainTeamRow.id || m.team2_id === captainTeamRow.id) &&
            m.team1_id &&
            m.team2_id,
        )
    : null;
  return (
    <div className="space-y-12 animate-in fade-in duration-300">
      <WebPlayerActions
        tournamentId={id}
        status={tournament.status}
        isRegistrationOpen={isTournamentRegistrationOpen(tournament, now)}
        canCheckinNow={canCheckinNow}
        automationCheckinMode={automation.checkin_mode}
        participationMode={tournament.participation_mode ?? "TEAM"}
        teamSize={tournament.team_size ?? null}
        playerIdType={tournament.player_id_type ?? "NONE"}
        playerIdLabel={tournament.player_id_label ?? null}
        playerIdRequired={Boolean(tournament.player_id_required)}
        viewerDiscordId={viewer.discordId}
        captainTeam={
          captainTeamRow
            ? {
                id: String(captainTeamRow.id),
                name: String(captainTeamRow.name),
                is_checked_in: Boolean(captainTeamRow.is_checked_in),
                members: sortedCaptainMembers,
              }
            : null
        }
        captainMatch={
          captainMatchRaw
            ? {
                id: String(captainMatchRaw.id),
                state:
                  captainMatchRaw.status === "CONTESTED"
                    ? "CONTESTED"
                    : captainMatchRaw.status !== "WAITING_VALIDATION"
                      ? "TO_REPORT"
                      : automation.score_validation === "TO_APPROVAL_ONLY"
                        ? "WAITING_TO_APPROVAL"
                        : captainMatchRaw.reported_by_team_id === captainTeamRow?.id
                          ? "WAITING_OPPONENT"
                          : "TO_VALIDATE",
                team1_name: String(captainMatchRaw.team1?.name ?? t(locale, "common.tbd")),
                team2_name: String(captainMatchRaw.team2?.name ?? t(locale, "common.tbd")),
                team1_score: Number(captainMatchRaw.team1_score ?? 0),
                team2_score: Number(captainMatchRaw.team2_score ?? 0),
              }
            : null
        }
      />

      {/* Recent Matches Section - Split into two columns like Toornament overview */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div>
          <div className="flex text-sm text-slate-400 border-b border-slate-800/50 mb-4 pb-2">
            <span className="font-semibold text-slate-200 border-b-2 border-slate-200 px-2 pb-[10px] -mb-[10px]">
              {t(locale, "tournaments.recentResults")}
            </span>
          </div>
          <div className="space-y-3">
            {recentMatches.length === 0 ? (
              <p className="text-slate-500 py-4 text-center bg-[#151722] rounded-lg border border-slate-800/30">
                {t(locale, "tournaments.noCompletedMatches")}
              </p>
            ) : (
              recentMatches.map(match => {
                const s1 = match.team1_score || 0;
                const s2 = match.team2_score || 0;
                const isBye = match.status === 'BYE';
                const team1Wins = s1 > s2 || isBye;
                const team2Wins = s2 > s1 && !isBye;

                return (
                  <div key={match.id} className="bg-[#151722] border border-slate-800/50 hover:bg-[#1a1d2d] transition-colors rounded overflow-hidden flex flex-col font-mono text-sm shadow-sm cursor-pointer group">
                    <div className="text-xs text-slate-500 px-3 py-1.5 border-b border-slate-800/50 bg-[#12141d]">
                      {match.phase?.name || t(locale, 'common.match')} • {match.round_number ? formatRoundName(match.round_number, match.phase?.format, locale) : 'Round ?'}
                    </div>
                    <div className="flex flex-col p-2">
                      <div className="flex justify-between items-center py-1.5 px-2 hover:bg-slate-800/20 rounded">
                        <span className={`font-semibold ${team1Wins ? 'text-slate-200' : 'text-slate-400'}`}>
                          {match.team1?.name || t(locale, "common.tbd")}
                        </span>
                        <div className="flex items-center gap-3">
                          {!isBye && <span className="text-slate-300 font-bold">{s1}</span>}
                          {isBye && <span className="text-green-500 font-bold text-xs uppercase">{t(locale, "common.auto")}</span>}
                          {team1Wins ? (
                            <span className="w-5 h-5 flex items-center justify-center bg-green-500/20 text-green-400 rounded text-[10px] font-bold">{t(locale, "common.win")}</span>
                          ) : (
                            <span className="w-5 h-5 flex items-center justify-center bg-slate-800 text-slate-500 rounded text-[10px] font-bold">{t(locale, "common.loss")}</span>
                          )}
                        </div>
                      </div>
                      <div className="flex justify-between items-center py-1.5 px-2 hover:bg-slate-800/20 rounded">
                        <span className={`font-semibold ${team2Wins ? 'text-slate-200' : 'text-slate-400'}`}>
                          {isBye ? t(locale, "common.bye") : (match.team2?.name || t(locale, "common.tbd"))}
                        </span>
                        <div className="flex items-center gap-3">
                          {!isBye && <span className="text-slate-300 font-bold">{s2}</span>}
                          {team2Wins ? (
                            <span className="w-5 h-5 flex items-center justify-center bg-green-500/20 text-green-400 rounded text-[10px] font-bold">{t(locale, "common.win")}</span>
                          ) : (
                            <span className="w-5 h-5 flex items-center justify-center bg-slate-800 text-slate-500 rounded text-[10px] font-bold">{t(locale, "common.loss")}</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div>
          <div className="flex text-sm text-slate-400 border-b border-slate-800/50 mb-4 pb-2">
            <span className="font-semibold text-slate-200 border-b-2 border-slate-200 px-2 pb-[10px] -mb-[10px]">
              {t(locale, "tournaments.upcoming")}
            </span>
          </div>
          <div className="space-y-3">
            {upcomingMatches.length === 0 ? (
              <p className="text-slate-500 py-4 text-center bg-[#151722] rounded-lg border border-slate-800/30">
                {t(locale, "tournaments.noUpcomingMatches")}
              </p>
            ) : (
              upcomingMatches.map(match => (
                <div key={match.id} className="bg-[#151722] border border-slate-800/50 hover:bg-[#1a1d2d] transition-colors rounded overflow-hidden flex flex-col font-mono text-sm shadow-sm cursor-pointer group">
                  <div className="text-xs text-slate-500 px-3 py-1.5 border-b border-slate-800/50 bg-[#12141d]">
                    {match.phase?.name || t(locale, 'common.match')} • {match.round_number ? formatRoundName(match.round_number, match.phase?.format, locale) : 'Round ?'}
                  </div>
                  <div className="flex flex-col p-2 text-slate-300">
                    <div className="flex justify-between items-center py-1.5 px-2 hover:bg-slate-800/20 rounded">
                      <span>{match.team1?.name || t(locale, "common.tbd")}</span>
                      <span className="text-slate-500">-</span>
                    </div>
                    <div className="flex justify-between items-center py-1.5 px-2 hover:bg-slate-800/20 rounded">
                      <span>{match.team2?.name || t(locale, "common.tbd")}</span>
                      <span className="text-slate-500">-</span>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Information Cards section */}
      <div>
        <h2 className="text-xl font-bold text-slate-200 mb-6">{t(locale, "tournaments.information")}</h2>
        
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="bg-[#151722] border border-slate-800/50 p-5 rounded-lg flex items-start gap-4 hover:border-slate-700 transition-colors">
            <div className="w-10 h-10 bg-slate-800 rounded flex items-center justify-center shrink-0">
              <Gamepad2 className="w-5 h-5 text-blue-400" />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-200">{formatGameType(tournament.game_type, locale)}</p>
              <p className="text-xs text-slate-500 mt-1">{formatPlatform(tournament.platform, locale)}</p>
            </div>
          </div>
          
          <div className="bg-[#151722] border border-slate-800/50 p-5 rounded-lg flex items-start gap-4 hover:border-slate-700 transition-colors">
            <div className="w-10 h-10 bg-slate-800 rounded flex items-center justify-center shrink-0">
              <Users className="w-5 h-5 text-blue-400" />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-200">{t(locale, "tournaments.size")}</p>
              <p className="text-xs text-slate-500 mt-1">
                {formatTeamCount(totalTeams, tournament.participation_mode, tournament.team_size, locale)}
              </p>
            </div>
          </div>

          <div className="bg-[#151722] border border-slate-800/50 p-5 rounded-lg flex items-start gap-4 hover:border-slate-700 transition-colors">
            <div className="w-10 h-10 bg-slate-800 rounded flex items-center justify-center shrink-0">
              <Monitor className="w-5 h-5 text-purple-400" />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-200">{t(locale, "tournaments.format")}</p>
              <p className="text-xs text-slate-500 mt-1">
                {tournament.match_format_summary || t(locale, "tournaments.online")}
              </p>
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-[#151722] border border-slate-800/50 p-5 rounded-lg flex items-start gap-4 hover:border-slate-700 transition-colors">
            <div className="w-10 h-10 bg-slate-800 rounded flex items-center justify-center shrink-0 mt-1">
              <Calendar className="w-5 h-5 text-slate-400" />
            </div>
            <div className="w-full">
              <p className="text-sm font-semibold text-slate-200 mb-3">{t(locale, "tournaments.schedule")}</p>
                <div className="flex flex-col gap-1 bg-slate-800/40 p-3 rounded text-sm text-slate-400 font-mono">
                  <span className="text-xs text-slate-500 uppercase tracking-widest font-sans">{t(locale, "tournaments.tournamentDates")}</span>
                  <span className="text-slate-200">
                  <LocalizedDate
                    value={tournament.start_at}
                    locale={locale}
                    options={{ dateStyle: "short", timeStyle: "short" }}
                    showTimeZone
                    fallback={t(locale, "common.tbd")}
                  />
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

    </div>
  );
}

