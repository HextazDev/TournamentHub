import Link from "next/link";
import { Calendar, Gamepad2, Lock, Monitor, Users } from "lucide-react";
import type { ServerSettings, Tournament } from "@hub/shared";
import { OrganizerCard } from "@/components/OrganizerCard";
import { LocalizedDate } from "@/components/ui/LocalizedDate";
import { formatGameType, formatPlatform, formatTeamSizeBadge } from "@/lib/gameType";
import { t } from "@/i18n";
import type { Locale } from "@/i18n/types";
import type { TranslationKey } from "@/i18n/types";

const STATUS_KEYS: Record<Tournament["status"], TranslationKey> = {
  DRAFT: "tournaments.statusDraft",
  REGISTRATION: "tournaments.statusRegistrationOpen",
  ACTIVE: "tournaments.statusActive",
  COMPLETED: "tournaments.statusCompleted",
  ARCHIVED: "tournaments.statusArchived",
};

export function TournamentCard({
  tournament,
  profile,
  locale,
  showOrganizer,
}: {
  tournament: Tournament;
  profile: ServerSettings | null;
  locale: Locale;
  showOrganizer: boolean;
}) {
  const date = tournament.start_at ?? tournament.checkin_start_at;
  const routeOrgSlug = profile?.slug || tournament.organization_id;
  const sizeBadge = formatTeamSizeBadge(tournament.participation_mode, tournament.team_size, locale);

  return (
    <div className="bg-[#151722] border border-slate-800/50 p-6 rounded-xl hover:border-slate-700 transition-colors h-full flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
        <span className="px-2 py-1 rounded bg-slate-800 text-slate-300">{t(locale, STATUS_KEYS[tournament.status])}</span>
        {!tournament.is_public && (
          <span className="px-2 py-1 rounded bg-amber-500/10 text-amber-400 flex items-center gap-1">
            <Lock className="w-3 h-3" /> {t(locale, "discover.privateBadge")}
          </span>
        )}
      </div>
      <Link href={`/${routeOrgSlug}/tournaments/${tournament.id}`} className="group">
        <h2 className="text-2xl font-bold text-white group-hover:text-blue-400 transition-colors">{tournament.name}</h2>
      </Link>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-500/10 text-blue-300 border border-blue-500/20">
          <Gamepad2 className="w-3.5 h-3.5" />
          {formatGameType(tournament.game_type, locale)}
        </span>
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 text-slate-300">
          <Monitor className="w-3.5 h-3.5" />
          {formatPlatform(tournament.platform, locale)}
        </span>
        {sizeBadge && (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-purple-500/10 text-purple-300 border border-purple-500/20">
            <Users className="w-3.5 h-3.5" />
            {sizeBadge}
          </span>
        )}
      </div>
      {tournament.match_format_summary && (
        <p className="text-xs text-slate-400 font-medium">{tournament.match_format_summary}</p>
      )}
      <p className="text-slate-400 flex-grow line-clamp-3">
        {tournament.description || t(locale, "tournaments.noDescription")}
      </p>
      {showOrganizer && <OrganizerCard guildId={routeOrgSlug} profile={profile} locale={locale} compact />}
      <div className="flex items-center text-sm text-slate-500">
        <Calendar className="w-4 h-4 mr-2" />
        <LocalizedDate
          value={date}
          locale={locale}
          options={{ dateStyle: "long" }}
          fallback={t(locale, "common.dateNotSet")}
        />
      </div>
    </div>
  );
}
