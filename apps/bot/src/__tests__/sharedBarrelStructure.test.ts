import fs from "node:fs";
import path from "node:path";
import * as ts from "typescript";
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

// Vérification statique (tsc) de la rétrocompatibilité des 84 types/interfaces historiques de @hub/shared (#159).
type LegacySharedTypeContract = [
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
type AssertExact<T extends 84> = T;
export type _LegacySharedTypeCountCheck = AssertExact<LegacySharedTypeContract["length"]>;

// Contrat minimal des 138 exports runtime historiques (rétrocompatibilité sans bloquer les futurs ajouts).
const REQUIRED_LEGACY_RUNTIME_EXPORTS = [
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

const SHARED_PKG_DIR = path.resolve(__dirname, "../../../../packages/shared");
const SHARED_SRC_DIR = path.join(SHARED_PKG_DIR, "src");
const SHARED_INTERNAL_DIR = path.join(SHARED_SRC_DIR, "internal");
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

function countRealLines(content: string): number {
  const normalized = content.replace(/\r?\n$/, "");
  return normalized.length === 0 ? 0 : normalized.split(/\r?\n/).length;
}

/** Extrait tous les spécificateurs de modules (import/export statiques, import() dynamique, require()) via l'AST TS. */
function extractModuleSpecifiers(filePath: string, content: string): string[] {
  const sourceFile = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true);
  const specifiers: string[] = [];

  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      specifiers.push(node.moduleReference.expression.text);
    } else if (ts.isCallExpression(node)) {
      const firstArg = node.arguments[0];
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require";
      if ((isDynamicImport || isRequire) && firstArg && ts.isStringLiteral(firstArg)) {
        specifiers.push(firstArg.text);
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return specifiers;
}

function hasExportModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  return (ts.getModifiers(node) ?? []).some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword);
}

/** Extrait dynamiquement les noms runtime exportés par un module source TypeScript. */
function extractExportedRuntimeNames(filePath: string, content: string): string[] {
  const sourceFile = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true);
  const names: string[] = [];

  for (const stmt of sourceFile.statements) {
    if (ts.isVariableStatement(stmt) && hasExportModifier(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) names.push(decl.name.text);
      }
    } else if (
      (ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isEnumDeclaration(stmt)) &&
      hasExportModifier(stmt) &&
      stmt.name
    ) {
      names.push(stmt.name.text);
    } else if (ts.isExportDeclaration(stmt) && !stmt.isTypeOnly && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
      for (const spec of stmt.exportClause.elements) {
        if (!spec.isTypeOnly) names.push(spec.name.text);
      }
    }
  }

  return names;
}

function resolveRelativeTsFile(fromFile: string, specifier: string): string | null {
  const resolvedBase = path.resolve(path.dirname(fromFile), specifier);
  if (fs.existsSync(`${resolvedBase}.ts`)) return `${resolvedBase}.ts`;
  const indexCandidate = path.join(resolvedBase, "index.ts");
  if (fs.existsSync(indexCandidate)) return indexCandidate;
  return null;
}

function toPosixRelative(fromDir: string, target: string): string {
  return path.relative(fromDir, target).split(path.sep).join("/");
}

describe("@hub/shared modular architecture (#159)", () => {
  it("preserves backwards compatibility for all legacy runtime exports", () => {
    const actualExports = Object.keys(shared).filter((key) => key !== "default" && key !== "__esModule");
    expect(actualExports).toEqual(expect.arrayContaining([...REQUIRED_LEGACY_RUNTIME_EXPORTS]));
  });

  it("never leaks internal/* helpers through the public barrel or package exports", () => {
    const internalFiles = collectTypeScriptFiles(SHARED_INTERNAL_DIR);
    expect(internalFiles.length).toBeGreaterThan(0);

    const internalExportNames = internalFiles.flatMap((file) =>
      extractExportedRuntimeNames(file, fs.readFileSync(file, "utf8")),
    );
    expect(internalExportNames.length).toBeGreaterThan(0);

    const publicExports = new Set(Object.keys(shared));
    const leaked = internalExportNames.filter((name) => publicExports.has(name));
    expect(leaked).toEqual([]);

    const barrelPath = path.join(SHARED_SRC_DIR, "index.ts");
    const barrelSpecs = extractModuleSpecifiers(barrelPath, fs.readFileSync(barrelPath, "utf8"));
    const internalReexports = barrelSpecs.filter((spec) => spec.includes("/internal/") || spec.startsWith("./internal"));
    expect(internalReexports).toEqual([]);

    const pkgJson = JSON.parse(fs.readFileSync(path.join(SHARED_PKG_DIR, "package.json"), "utf8")) as {
      exports?: Record<string, unknown>;
    };
    expect(pkgJson.exports).toBeDefined();
    expect(Object.keys(pkgJson.exports ?? {})).toEqual(["."]);
  });

  it("keeps every source module strictly under 400 lines", () => {
    const files = collectTypeScriptFiles(SHARED_SRC_DIR);
    expect(files.length).toBeGreaterThan(1);

    const oversized: string[] = [];
    for (const file of files) {
      const lineCount = countRealLines(fs.readFileSync(file, "utf8"));
      if (lineCount >= MAX_LINES_PER_MODULE) {
        oversized.push(`${toPosixRelative(SHARED_SRC_DIR, file)}: ${lineCount} lines`);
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
      for (const spec of extractModuleSpecifiers(file, content)) {
        if (!spec.startsWith(".")) continue;
        const resolved = resolveRelativeTsFile(file, spec);
        if (resolved) deps.push(resolved);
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
          const cyclePath = [...stack.slice(cycleStart), dep].map((p) => toPosixRelative(SHARED_SRC_DIR, p));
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

  it("enforces strict dependency allowlist and unidirectional layering (internal <- domain <- schemas <- index)", () => {
    const pkgJson = JSON.parse(fs.readFileSync(path.join(SHARED_PKG_DIR, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    const allowedExternalDeps = new Set(Object.keys(pkgJson.dependencies ?? {}));
    const files = collectTypeScriptFiles(SHARED_SRC_DIR);
    const violations: string[] = [];

    for (const file of files) {
      const relFile = toPosixRelative(SHARED_SRC_DIR, file);
      const content = fs.readFileSync(file, "utf8");

      for (const spec of extractModuleSpecifiers(file, content)) {
        if (!spec.startsWith(".")) {
          const packageName = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : (spec.split("/")[0] ?? spec);
          if (!allowedExternalDeps.has(packageName)) {
            violations.push(`${relFile} -> disallowed external dependency "${spec}"`);
          }
          continue;
        }

        const resolved = resolveRelativeTsFile(file, spec);
        if (!resolved) {
          violations.push(`${relFile} -> unresolved relative import "${spec}"`);
          continue;
        }

        const relTarget = toPosixRelative(SHARED_SRC_DIR, resolved);
        if (relTarget.startsWith("..") || path.isAbsolute(relTarget)) {
          violations.push(`${relFile} -> escapes packages/shared/src via "${spec}"`);
          continue;
        }

        if (relFile.startsWith("internal/") && !relTarget.startsWith("internal/")) {
          violations.push(`${relFile} -> forbidden upward dependency to "${relTarget}"`);
        } else if (relFile.startsWith("domain/") && (relTarget.startsWith("schemas/") || relTarget === "index.ts")) {
          violations.push(`${relFile} -> forbidden upward dependency to "${relTarget}"`);
        } else if (relFile.startsWith("schemas/") && relTarget === "index.ts") {
          violations.push(`${relFile} -> forbidden barrel self-import "${relTarget}"`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
