import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as shared from "@hub/shared";
import type {
  AccessDeniedCode,
  AccessSource,
  AutomationBracketProgression,
  AutomationCheckinMode,
  AutomationPreset,
  AutomationRegistrationMode,
  AutomationScoreValidation,
  CheckinMode,
  CreateOrganizationInput,
  CreateTeamInput,
  CreateTournamentInput,
  DiscordModuleKey,
  DiscordModulesConfig,
  DiscordModulesPatch,
  DiscordMultilineRosterResult,
  DiscordParsedPlayer,
  DiscordPlayerParseErrorCode,
  DiscordPlayerParseResult,
  DiscordRegistrationModalMode,
  DiscordTemplateKey,
  DiscordTemplatesPatch,
  ForceScoreInput,
  GameType,
  GenerateFakeTeamsInput,
  GroupPoints,
  GroupPointsKey,
  GuildAccess,
  GuildAction,
  GuildAdminReason,
  GuildDirectoryReason,
  IntegrationProvider,
  IntegrationStatus,
  IntegrationWarning,
  IntegrationWarningCode,
  InternalErrorCode,
  KnownGameType,
  LaunchTournamentInput,
  Locale,
  Match,
  NormalizedDiscordTemplatesConfig,
  NormalizedTournamentDiscordConfig,
  Organization,
  OrganizationAccess,
  OrganizationAction,
  OrganizationIntegration,
  OrganizationInvite,
  OrganizationMember,
  OrganizationMemberRole,
  OrganizationRole,
  ParticipationMode,
  PermissionResponse,
  Phase,
  PhaseCompletionInput,
  PhaseCompletionMatch,
  PhaseCompletionState,
  PhaseSeedingInput,
  PhaseType,
  PlayerIdType,
  PlayerIdentifierValidationResult,
  RegistrationOpenTournament,
  ServerSettings,
  StandingsMatch,
  Team,
  TeamStanding,
  TiebreakOptions,
  Tournament,
  TournamentAutomationSettings,
  TournamentAutomationSettingsPatch,
  TournamentDiscordConfig,
  TournamentPlatform,
  TournamentPlayerIdConfig,
  TournamentRegistrationActionInput,
  TournamentStaff,
  TournamentStaffRole,
  TournamentStatus,
  UpdateIntegrationInput,
  UpdateOrganizationInput,
  UpdateTeamInput,
  UpdateTournamentSettingsInput,
  UpsertOrganizationMemberInput,
  UpsertTournamentStaffInput,
  WebRegisterTeamInput,
  WebReportScoreInput,
  WebUpdateRosterInput,
} from "@hub/shared";

// Vérification statique (tsc) de la parité complète des 84 types/interfaces exportés par @hub/shared (#159).
type ExpectedSharedTypeContract = [
  AccessDeniedCode,
  AccessSource,
  AutomationBracketProgression,
  AutomationCheckinMode,
  AutomationPreset,
  AutomationRegistrationMode,
  AutomationScoreValidation,
  CheckinMode,
  CreateOrganizationInput,
  CreateTeamInput,
  CreateTournamentInput,
  DiscordModuleKey,
  DiscordModulesConfig,
  DiscordModulesPatch,
  DiscordMultilineRosterResult,
  DiscordParsedPlayer,
  DiscordPlayerParseErrorCode,
  DiscordPlayerParseResult,
  DiscordRegistrationModalMode,
  DiscordTemplateKey,
  DiscordTemplatesPatch,
  ForceScoreInput,
  GameType,
  GenerateFakeTeamsInput,
  GroupPoints,
  GroupPointsKey,
  GuildAccess,
  GuildAction,
  GuildAdminReason,
  GuildDirectoryReason,
  IntegrationProvider,
  IntegrationStatus,
  IntegrationWarning,
  IntegrationWarningCode,
  InternalErrorCode,
  KnownGameType,
  LaunchTournamentInput,
  Locale,
  Match,
  NormalizedDiscordTemplatesConfig,
  NormalizedTournamentDiscordConfig,
  Organization,
  OrganizationAccess,
  OrganizationAction,
  OrganizationIntegration,
  OrganizationInvite,
  OrganizationMember,
  OrganizationMemberRole,
  OrganizationRole,
  ParticipationMode,
  PermissionResponse,
  Phase,
  PhaseCompletionInput,
  PhaseCompletionMatch,
  PhaseCompletionState,
  PhaseSeedingInput,
  PhaseType,
  PlayerIdType,
  PlayerIdentifierValidationResult,
  RegistrationOpenTournament,
  ServerSettings,
  StandingsMatch,
  Team,
  TeamStanding,
  TiebreakOptions,
  Tournament,
  TournamentAutomationSettings,
  TournamentAutomationSettingsPatch,
  TournamentDiscordConfig,
  TournamentPlatform,
  TournamentPlayerIdConfig,
  TournamentRegistrationActionInput,
  TournamentStaff,
  TournamentStaffRole,
  TournamentStatus,
  UpdateIntegrationInput,
  UpdateOrganizationInput,
  UpdateTeamInput,
  UpdateTournamentSettingsInput,
  UpsertOrganizationMemberInput,
  UpsertTournamentStaffInput,
  WebRegisterTeamInput,
  WebReportScoreInput,
  WebUpdateRosterInput,
];
const _assertTypeCount: ExpectedSharedTypeContract["length"] = 84;

const EXPECTED_RUNTIME_EXPORTS = [
  "AUTOMATION_BRACKET_PROGRESSION_MODES",
  "AUTOMATION_CHECKIN_MODES",
  "AUTOMATION_PRESET_AUTO",
  "AUTOMATION_PRESET_MANUAL",
  "AUTOMATION_REGISTRATION_MODES",
  "AUTOMATION_SCORE_VALIDATION_MODES",
  "AcceptInviteSchema",
  "AccessDeniedCodeSchema",
  "AccessSourceSchema",
  "AiIntegrationConfigSchema",
  "AutomationBracketProgressionSchema",
  "AutomationCheckinModeSchema",
  "AutomationRegistrationModeSchema",
  "AutomationScoreValidationSchema",
  "CheckinModeSchema",
  "CreateInviteSchema",
  "CreateOrganizationSchema",
  "CreateTeamMemberSchema",
  "CreateTeamSchema",
  "CreateTournamentSchema",
  "DEFAULT_DISCORD_MODULES",
  "DEFAULT_TOURNAMENT_AUTOMATION_SETTINGS",
  "DISCORD_INDIVIDUAL_FIELDS_MAX_PLAYERS",
  "DISCORD_MODULE_KEYS",
  "DISCORD_REGISTRATION_MODAL_MODES",
  "DISCORD_TEMPLATE_KEYS",
  "DISCORD_TEMPLATE_MAX_LENGTH",
  "DeleteOrganizationSchema",
  "DiscordIntegrationConfigSchema",
  "DiscordInviteUrlSchema",
  "DiscordModulesConfigSchema",
  "DiscordRegistrationModalModeSchema",
  "DiscordSnowflakeSchema",
  "DiscordTemplatesConfigSchema",
  "FORCE_SCORE_STATUSES",
  "ForceScoreSchema",
  "FriendCodeSchema",
  "GAME_TYPE_MAX_LENGTH",
  "GROUP_POINTS_DEFAULTS",
  "GROUP_POINTS_KEYS",
  "GROUP_POINTS_MAX",
  "GROUP_POINTS_MIN",
  "GUILD_ACTIONS",
  "GameTypeSchema",
  "GenerateFakeTeamsSchema",
  "GroupPointValueSchema",
  "GroupPointsSettingsSchema",
  "GuildAccessSchema",
  "GuildAdminReasonSchema",
  "GuildDirectoryReasonSchema",
  "INTERNAL_ERROR_CODE",
  "INVITE_MAX_HOURS",
  "IntegrationProviderSchema",
  "IntegrationStatusSchema",
  "IntegrationWarningCodeSchema",
  "KNOWN_GAME_TYPES",
  "LaunchTournamentSchema",
  "LocaleSchema",
  "MATCH_FORMAT_SUMMARY_MAX_LENGTH",
  "MATCH_INITIAL_STATUS",
  "MAX_FAKE_TEAMS",
  "MAX_OWNED_ORGANIZATIONS",
  "MAX_PHASE_SEEDS",
  "MatchFormatSummarySchema",
  "ORGANIZATION_ACTIONS",
  "OrganizationAccessSchema",
  "OrganizationMemberRoleSchema",
  "OrganizationRoleSchema",
  "OrganizationSlugSchema",
  "PLAYER_IDENTIFIER_MAX_LENGTH",
  "PLAYER_ID_LABEL_MAX_LENGTH",
  "PLAYER_ID_TYPES",
  "ParticipationModeSchema",
  "PermissionResponseSchema",
  "PhaseSeedingSchema",
  "PlayerIdLabelSchema",
  "PlayerIdTypeSchema",
  "PublicContactUrlSchema",
  "RESERVED_ORGANIZATION_SLUGS",
  "ReportScoreSchema",
  "STANDINGS_MATCH_STATUSES",
  "TEAM_MEMBERS_MAX",
  "TEAM_NAME_MAX_LENGTH",
  "TEAM_SIZE_MAX",
  "TEAM_SIZE_MIN",
  "TOURNAMENT_PLATFORMS",
  "TeamSizeSchema",
  "TournamentAutomationSettingsPatchSchema",
  "TournamentAutomationSettingsSchema",
  "TournamentPlatformSchema",
  "TournamentRegistrationActionSchema",
  "TournamentStaffRoleSchema",
  "TransferOwnershipSchema",
  "TwitchIntegrationConfigSchema",
  "UpdateIntegrationSchema",
  "UpdateOrganizationSchema",
  "UpdateTeamSchema",
  "UpdateTournamentSettingsSchema",
  "UpsertOrganizationMemberSchema",
  "UpsertTournamentStaffSchema",
  "WEB_TEAM_MEMBERS_MAX",
  "WebRegisterTeamSchema",
  "WebReportScoreSchema",
  "WebUpdateRosterSchema",
  "canPerform",
  "checkRosterMinimum",
  "compareStandings",
  "compareStandingsExtended",
  "computeBuchholz",
  "computeHeadToHead",
  "computeStandings",
  "detectAutomationPreset",
  "formatRoundName",
  "generateSyntheticDiscordId",
  "getPhaseCompletionState",
  "getRequiredTeamSize",
  "isDiscordModalModeLocked",
  "isDiscordSnowflake",
  "isFinishedMatchStatus",
  "isMatchStarted",
  "isSyntheticDiscordId",
  "isTournamentRegistrationOpen",
  "mergeTournamentAutomationSettings",
  "mergeTournamentDiscordConfig",
  "normalizeTournamentPlayerIdFields",
  "parseDiscordMultilineRoster",
  "parseDiscordPlayerInput",
  "readDiscordModulesConfig",
  "readDiscordTemplatesConfig",
  "readTournamentAutomationSettings",
  "readTournamentDiscordConfig",
  "renderAnnouncementTemplate",
  "resolveEffectiveDiscordModalMode",
  "resolveGroupPoints",
  "resolveTournamentPlayerIdConfig",
  "sanitizeDiscordMentions",
  "toLegacyCheckinMode",
  "validatePlayerIdentifier",
] as const;

const SHARED_SRC_DIR = path.resolve(__dirname, "../../../../packages/shared/src");
const MAX_LINES_PER_MODULE = 400;

function collectTypeScriptFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTypeScriptFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      files.push(fullPath);
    }
  }
  return files.sort();
}

function extractModuleSpecifiers(content: string): string[] {
  const specifiers: string[] = [];
  const regex = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    const specifier = match[1];
    if (specifier) specifiers.push(specifier);
  }
  return specifiers;
}

describe("@hub/shared modular architecture (#159)", () => {
  it("preserves exact runtime export parity without missing symbols or internal leaks", () => {
    expect(_assertTypeCount).toBe(84);
    const actualExports = Object.keys(shared)
      .filter((key) => key !== "default" && key !== "__esModule")
      .sort();
    expect(actualExports).toEqual([...EXPECTED_RUNTIME_EXPORTS]);
  });

  it("keeps every source module under 400 lines", () => {
    const files = collectTypeScriptFiles(SHARED_SRC_DIR);
    expect(files.length).toBeGreaterThan(1);

    const oversized: string[] = [];
    for (const file of files) {
      const lineCount = fs.readFileSync(file, "utf8").split(/\r?\n/).length;
      if (lineCount >= MAX_LINES_PER_MODULE) {
        oversized.push(`${path.relative(SHARED_SRC_DIR, file)}: ${lineCount} lines`);
      }
    }
    expect(oversized).toEqual([]);
  });

  it("contains zero circular dependencies between internal modules", () => {
    const files = collectTypeScriptFiles(SHARED_SRC_DIR);
    const graph = new Map<string, string[]>();

    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      const deps: string[] = [];
      for (const spec of extractModuleSpecifiers(content)) {
        if (!spec.startsWith(".")) continue;
        const resolvedBase = path.resolve(path.dirname(file), spec);
        const resolved = fs.existsSync(`${resolvedBase}.ts`)
          ? `${resolvedBase}.ts`
          : path.join(resolvedBase, "index.ts");
        deps.push(resolved);
      }
      graph.set(file, deps);
    }

    const visiting = new Set<string>();
    const visited = new Set<string>();
    const cycles: string[] = [];

    function dfs(node: string, stack: string[]): void {
      visiting.add(node);
      for (const dep of graph.get(node) ?? []) {
        if (visiting.has(dep)) {
          const cycleStart = stack.indexOf(dep);
          const cyclePath = [...stack.slice(cycleStart), dep].map((p) => path.relative(SHARED_SRC_DIR, p));
          cycles.push(cyclePath.join(" -> "));
          continue;
        }
        if (!visited.has(dep)) {
          dfs(dep, [...stack, dep]);
        }
      }
      visiting.delete(node);
      visited.add(node);
    }

    for (const file of files) {
      if (!visited.has(file)) {
        dfs(file, [file]);
      }
    }

    expect(cycles).toEqual([]);
  });

  it("has zero dependencies toward apps/bot or apps/web", () => {
    const files = collectTypeScriptFiles(SHARED_SRC_DIR);
    const forbidden: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      for (const spec of extractModuleSpecifiers(content)) {
        if (
          spec.includes("@hub/bot") ||
          spec.includes("@hub/web") ||
          spec.includes("apps/bot") ||
          spec.includes("apps/web")
        ) {
          forbidden.push(`${path.relative(SHARED_SRC_DIR, file)} -> ${spec}`);
        }
      }
    }

    expect(forbidden).toEqual([]);
  });
});
