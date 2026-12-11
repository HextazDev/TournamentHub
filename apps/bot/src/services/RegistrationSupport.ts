import {
  isTournamentRegistrationOpen,
  readTournamentDiscordConfig,
  renderAnnouncementTemplate,
  resolveTournamentPlayerIdConfig,
  sanitizeDiscordMentions,
  type TournamentPlayerIdConfig,
} from '@hub/shared';
import { tBot, type BotLocale } from '../i18n';
import { resolveOrganization } from '../utils/tenant';
import { truncateDiscordText } from '../utils/discordText';
import { DISCORD_EMBED_DESCRIPTION_MAX_LENGTH, DISCORD_EMBED_TITLE_MAX_LENGTH } from '../utils/discordAnnouncement';

// Lecture de tournoi, cache de session d'inscription et rendus (embeds, libellés) partagés par le flux d'inscription Discord.

export const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const MAX_DISCORD_LABEL_LENGTH = 45;

export interface CachedRegistration {
  teamName: string;
  players: { name: string; fc: string }[];
  captainDiscordId: string;
  isFfa: boolean;
  timer: NodeJS.Timeout;
}

export interface RegistrationTournamentRow {
  id: string;
  organization_id?: string | null;
  name?: string | null;
  description?: string | null;
  status?: string | null;
  is_registration_open?: boolean | null;
  start_at?: string | null;
  start_date?: string | null;
  checkin_start_at?: string | null;
  checkin_mode?: string | null;
  automation_settings?: unknown;
  participation_mode?: "TEAM" | "FFA" | null;
  team_size?: number | null;
  player_id_type?: unknown;
  player_id_label?: unknown;
  player_id_required?: unknown;
  discord_config?: unknown;
}

export function toRegistrationTournamentRow(raw: unknown): RegistrationTournamentRow {
  const rec = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const str = (key: string): string | null => (typeof rec[key] === "string" ? rec[key] : null);
  return {
    id: typeof rec.id === "string" ? rec.id : "",
    organization_id: str("organization_id"),
    name: str("name"),
    description: str("description"),
    status: str("status"),
    is_registration_open: typeof rec.is_registration_open === "boolean" ? rec.is_registration_open : null,
    start_at: str("start_at"),
    start_date: str("start_date"),
    checkin_start_at: str("checkin_start_at"),
    checkin_mode: str("checkin_mode"),
    automation_settings: rec.automation_settings,
    participation_mode: rec.participation_mode === "FFA" ? "FFA" : rec.participation_mode === "TEAM" ? "TEAM" : null,
    team_size: typeof rec.team_size === "number" ? rec.team_size : null,
    player_id_type: rec.player_id_type,
    player_id_label: rec.player_id_label,
    player_id_required: rec.player_id_required,
    discord_config: rec.discord_config,
  };
}

export const registrationCache = new Map<string, CachedRegistration>();

export function setCacheWithTTL(key: string, data: Omit<CachedRegistration, 'timer'>) {
  const existing = registrationCache.get(key);
  if (existing) clearTimeout(existing.timer);

  const timer = setTimeout(() => {
    registrationCache.delete(key);
  }, CACHE_TTL_MS);

  registrationCache.set(key, { ...data, timer });
}

export function getPlayerIdDisplay(
  lang: BotLocale,
  cfg: TournamentPlayerIdConfig,
): { label: string; example: string } | null {
  switch (cfg.type) {
    case "NONE":
      return null;
    case "SWITCH_FC":
      return { label: tBot(lang, "registration.idLabelSwitchFc"), example: tBot(lang, "registration.idExampleSwitchFc") };
    case "RIOT_ID":
      return { label: tBot(lang, "registration.idLabelRiotId"), example: tBot(lang, "registration.idExampleRiotId") };
    case "EPIC_ID":
      return { label: tBot(lang, "registration.idLabelEpicId"), example: tBot(lang, "registration.idExampleEpicId") };
    case "STEAM_ID":
      return { label: tBot(lang, "registration.idLabelSteamId"), example: tBot(lang, "registration.idExampleSteamId") };
    case "PSN":
      return { label: tBot(lang, "registration.idLabelPsn"), example: tBot(lang, "registration.idExamplePsn") };
    case "XBOX_GT":
      return { label: tBot(lang, "registration.idLabelXboxGt"), example: tBot(lang, "registration.idExampleXboxGt") };
    case "CUSTOM":
      return {
        label: cfg.label || tBot(lang, "registration.idLabelCustom"),
        example: tBot(lang, "registration.idExampleCustom"),
      };
  }
}

export function formatPlayerInputHint(lang: BotLocale, cfg: TournamentPlayerIdConfig): string {
  const display = getPlayerIdDisplay(lang, cfg);
  if (!display) return tBot(lang, "registration.playerPlaceholderNameOnly");
  if (cfg.type === "SWITCH_FC") return tBot(lang, "registration.playerPlaceholder");
  return tBot(lang, "registration.playerPlaceholderWithId", { example: display.example });
}

export function buildRegistrationEmbed(lang: BotLocale, tournament: RegistrationTournamentRow, url: string) {
  const discordCfg = readTournamentDiscordConfig(tournament.discord_config);
  const playerIdCfg = resolveTournamentPlayerIdConfig(tournament);
  const isFfa = tournament.participation_mode === "FFA";
  const tournamentName = tournament.name ?? "";

  const defaultDesc =
    tournament.description ||
    (isFfa
      ? tBot(lang, 'registration.embedDescriptionFfa')
      : playerIdCfg.type === "SWITCH_FC"
        ? tBot(lang, 'registration.embedDescription')
        : tBot(lang, 'registration.embedDescriptionGeneric'));

  const description = discordCfg.templates.registration_open
    ? renderAnnouncementTemplate(discordCfg.templates.registration_open, {
        tournamentName,
        description: tournament.description ?? "",
        url,
      })
    : sanitizeDiscordMentions(defaultDesc);

  const fields: { name: string; value: string }[] = [];
  const idDisplay = getPlayerIdDisplay(lang, playerIdCfg);
  if (idDisplay) {
    if (playerIdCfg.type === "SWITCH_FC" && playerIdCfg.required) {
      fields.push({
        name: tBot(lang, 'registration.friendCodeRuleTitle'),
        value: tBot(lang, 'registration.friendCodeRuleValue'),
      });
    } else {
      fields.push({
        name: tBot(lang, 'registration.playerIdRuleTitle', { label: sanitizeDiscordMentions(idDisplay.label) }),
        value: playerIdCfg.required
          ? tBot(lang, 'registration.playerIdRuleRequired', { example: idDisplay.example })
          : tBot(lang, 'registration.playerIdRuleOptional', { example: idDisplay.example }),
      });
    }
  }

  return {
    title: truncateDiscordText(
      tBot(lang, 'registration.embedTitle', { name: sanitizeDiscordMentions(tournamentName) }),
      DISCORD_EMBED_TITLE_MAX_LENGTH,
    ),
    description: truncateDiscordText(description, DISCORD_EMBED_DESCRIPTION_MAX_LENGTH),
    color: 0x5865F2,
    ...(fields.length > 0 ? { fields } : {}),
    footer: {
      text: tBot(lang, 'registration.tournamentIdFooter', { id: tournament.id }),
    },
  };
}

export function buildTeamRegisteredEmbed(
  lang: BotLocale,
  tournament: Pick<RegistrationTournamentRow, "name" | "discord_config">,
  teamName: string,
  rosterStr: string,
  subsStr: string,
  teamCount: number,
) {
  const discordCfg = readTournamentDiscordConfig(tournament.discord_config);
  const safeTeamName = sanitizeDiscordMentions(teamName);
  const description = discordCfg.templates.team_registered
    ? renderAnnouncementTemplate(discordCfg.templates.team_registered, {
        tournamentName: tournament.name ?? "",
        teamName,
        roster: rosterStr,
        teamCount,
      })
    : tBot(lang, "registration.newRegistrationAnnouncementDesc", {
        teamName: safeTeamName,
        roster: sanitizeDiscordMentions(rosterStr),
        subs: sanitizeDiscordMentions(subsStr),
      });

  return {
    title: truncateDiscordText(
      tBot(lang, "registration.newRegistrationAnnouncementTitle", { teamName: safeTeamName }),
      DISCORD_EMBED_TITLE_MAX_LENGTH,
    ),
    description: truncateDiscordText(description, DISCORD_EMBED_DESCRIPTION_MAX_LENGTH),
    color: 0x57f287,
    timestamp: new Date().toISOString(),
  };
}

/** SEC-01 / SEC-26 : vérifie que le tournoi appartient à l'organisation liée au serveur Discord actif. */
export async function isTournamentAuthorizedForGuild(
  guildId: string | null,
  tournamentOrgId: string | null | undefined,
): Promise<boolean> {
  if (!guildId || !tournamentOrgId) return false;
  const org = await resolveOrganization(guildId);
  return Boolean(org && org.discordEnabled && org.id === tournamentOrgId);
}

export function isRegistrationClosed(
  tournament: Pick<
    RegistrationTournamentRow,
    "status" | "is_registration_open" | "start_at" | "start_date" | "checkin_start_at" | "checkin_mode" | "automation_settings"
  >,
): boolean {
  return !isTournamentRegistrationOpen(tournament);
}
