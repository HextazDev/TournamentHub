import { createHash, randomUUID } from "node:crypto";
import type { Client } from "discord.js";
import { Router, type Request } from "express";
import {
  BRACKET_PROGRESSION_FAILED,
  canPerform,
  getRequiredTeamSize,
  isSyntheticDiscordId,
  isTournamentRegistrationOpen,
  MAX_FAKE_TEAMS,
  readTournamentAutomationSettings,
  resolveTournamentPlayerIdConfig,
  TEAM_NAME_MAX_LENGTH,
  validatePlayerIdentifier,
  WebRegisterTeamSchema,
  WebReportScoreSchema,
  WebUpdateRosterSchema,
  type IntegrationWarning,
} from "@hub/shared";
import { supabase } from "../lib/supabase";
import { logger } from "../utils/logger";
import { sendServerError } from "../utils/serverError";
import { hasPresenceFailure, removePresence } from "../services/CaptainPresenceService";
import { IntegrationBus } from "../services/IntegrationBus";
import { LeaderboardService } from "../services/LeaderboardService";
import { ScoreService, type MatchCompletionSource } from "../services/ScoreService";
import { resolveMemberAccess, type DiscordClientLike } from "../services/MemberAccessService";
import { verifyTeamRosterForCheckin } from "../services/RosterCheckinService";
import { isCheckinWindowOpen } from "../utils/manualTeamCheckin";
import { resolveActiveDiscordGuild } from "../utils/tenant";

const UNIQUE_VIOLATION = "23505";
const ROSTER_LOCKED_ERRCODE = "P0001";

export const playerRouter = Router();

interface NormalizedRosterMember {
  id?: string;
  ingame_name: string;
  friend_code: string;
}

type RosterValidationResult =
  | { ok: true; captainFriendCode: string; members: NormalizedRosterMember[] }
  | { ok: false; status: 400; code: string; error: string };

/** REG-11 / REG-12 : valide le mode FFA/TEAM et les identifiants joueur selon la config opt-in du tournoi. */
function validateWebRosterPayload(
  tournament: Record<string, unknown>,
  input: {
    captain_friend_code: string;
    members: readonly { id?: string | undefined; ingame_name: string; friend_code: string }[];
  },
): RosterValidationResult {
  if (tournament.participation_mode === "FFA" && input.members.length > 0) {
    return {
      ok: false,
      status: 400,
      code: "FFA_NO_TEAMMATES",
      error: "Ce tournoi est en mode solo (FFA) : aucun coéquipier n'est autorisé.",
    };
  }

  const playerIdConfig = resolveTournamentPlayerIdConfig(tournament);
  const captainIdCheck = validatePlayerIdentifier(input.captain_friend_code, playerIdConfig);
  if (!captainIdCheck.ok) {
    return { ok: false, status: 400, code: captainIdCheck.code, error: captainIdCheck.message };
  }

  const normalizedMembers: NormalizedRosterMember[] = [];
  for (const member of input.members) {
    const memberIdCheck = validatePlayerIdentifier(member.friend_code, playerIdConfig);
    if (!memberIdCheck.ok) {
      return { ok: false, status: 400, code: memberIdCheck.code, error: memberIdCheck.message };
    }
    normalizedMembers.push({
      ...(member.id ? { id: member.id } : {}),
      ingame_name: member.ingame_name,
      friend_code: memberIdCheck.value,
    });
  }

  return {
    ok: true,
    captainFriendCode: captainIdCheck.value,
    members: normalizedMembers,
  };
}

/**
 * REG-10 : vérifie l'unicité insensible à la casse d'un nom d'équipe/participant dans un tournoi.
 * PostgREST traduit `*` en joker `%` dans `ilike` : si le nom contient `*`, la comparaison est faite en mémoire.
 */
async function isTeamNameTaken(
  tournamentId: string,
  candidateName: string,
  excludeTeamId?: string,
): Promise<boolean> {
  if (candidateName.includes("*")) {
    const { data: existingNames, error: namesErr } = await supabase
      .from("teams")
      .select("id, name")
      .eq("tournament_id", tournamentId);
    if (namesErr) throw namesErr;
    const needle = candidateName.toLowerCase();
    return ((existingNames ?? []) as { id?: string; name?: string }[]).some(
      (row) => row.id !== excludeTeamId && row.name?.toLowerCase() === needle,
    );
  }

  const escapedName = candidateName.replace(/[\\%_]/g, (c) => `\\${c}`);
  let query = supabase
    .from("teams")
    .select("id", { count: "exact", head: true })
    .eq("tournament_id", tournamentId)
    .ilike("name", escapedName);
  if (excludeTeamId) {
    query = query.neq("id", excludeTeamId);
  }
  const nameCountRes = await query;
  if (nameCountRes.error) throw nameCountRes.error;
  return (nameCountRes.count ?? 0) > 0;
}

/**
 * Identité de l'appelant. CLN-05 : la confiance en `x-discord-user-id` ne tient QUE parce que
 * `authMiddleware` exige le Bearer BOT_API_SECRET sur tout `/api` et que ce header est injecté
 * côté serveur par le proxy Next.js — jamais par le client. Ne jamais monter ces routes sans ce middleware.
 */
function getCallerId(req: Request): string | null {
  const fromHeader = req.headers["x-discord-user-id"];
  if (typeof fromHeader === "string" && fromHeader.length > 0) return fromHeader;
  return req.adminCheck?.discordId ?? null;
}

type MatchRecord = Record<string, unknown>;

const FALLBACK_DISCORD_CLIENT: DiscordClientLike = {
  guilds: {
    fetch: () => Promise.reject(new Error("Unknown Guild")),
  },
};

/** Membre ou staff de l'organisation, porteur du lien de partage, ou membre du serveur Discord tant que l'intégration est active. */
async function canJoinPrivateTournament(
  req: Request,
  tournament: Record<string, unknown>,
  tournamentId: string,
  callerId: string,
  inviteToken: string | undefined,
): Promise<boolean> {
  const organizationId = typeof tournament.organization_id === "string" ? tournament.organization_id : null;
  if (!organizationId) return false;

  const [memberRes, staffRes] = await Promise.all([
    supabase.from("organization_members").select("role").eq("organization_id", organizationId).eq("user_id", callerId).maybeSingle(),
    supabase.from("tournament_staff").select("role").eq("tournament_id", tournamentId).eq("user_id", callerId).maybeSingle(),
  ]);
  if (memberRes.error) throw memberRes.error;
  if (staffRes.error) throw staffRes.error;
  if (memberRes.data || staffRes.data) return true;

  if (inviteToken) {
    const { data, error } = await supabase
      .from("tournament_invite_tokens")
      .select("tournament_id")
      .eq("tournament_id", tournamentId)
      .eq("token_hash", createHash("sha256").update(inviteToken).digest("hex"))
      .maybeSingle();
    if (error) throw error;
    if (data) return true;
  }

  const guildId = await resolveActiveDiscordGuild(organizationId);
  const client = req.app?.locals?.discordClient as DiscordClientLike | undefined;
  if (!guildId || !client) return false;
  const guild = await client.guilds.fetch(guildId).catch(() => null);
  return Boolean(guild && (await guild.members.fetch(callerId).catch(() => null)));
}

/** Effets communs d'un match terminé : classement de poule, annonce Discord fail-safe puis progression. */
async function completeMatch(
  req: Request,
  organizationId: string | null | undefined,
  match: MatchRecord,
  team1Score: number,
  team2Score: number,
  source: MatchCompletionSource,
): Promise<{ integrationWarnings: IntegrationWarning[]; progressionWarning?: typeof BRACKET_PROGRESSION_FAILED }> {
  const team1 = typeof match.team1_id === "string" ? match.team1_id : null;
  const team2 = typeof match.team2_id === "string" ? match.team2_id : null;
  const team1Won = team1Score > team2Score;
  const isDraw = team1Score === team2Score;

  if (typeof match.group_id === "string") {
    await LeaderboardService.calculateGroupStandings(match.group_id);
  }

  // SEC-26 : la progression reste 100 % en base quand l'intégration Discord est coupée.
  const activeGuildId = await resolveActiveDiscordGuild(organizationId);
  const discordClient = activeGuildId ? req.app?.locals?.discordClient : undefined;

  const integrationWarnings =
    typeof organizationId === "string" && typeof match.id === "string"
      ? await IntegrationBus.emit("onMatchCompleted", {
          organizationId,
          ...(typeof match.phase_id === "string" ? { phaseId: match.phase_id } : {}),
          matchId: match.id,
          ...(activeGuildId ? { guildId: activeGuildId } : {}),
          ...(discordClient ? { discordClient } : {}),
          data: {
            source,
            status: "COMPLETED",
            team1_score: team1Score,
            team2_score: team2Score,
            match,
          },
        })
      : [];

  // SCR-07 : le score est persisté ; un échec de progression est signalé au client, jamais transformé en 500.
  const progression = await ScoreService.progressTeamsAfterScore(
    match,
    undefined,
    isDraw ? null : team1Won ? team1 : team2,
    isDraw ? null : team1Won ? team2 : team1,
    discordClient,
    { expectedGuildId: activeGuildId },
  );

  return progression === BRACKET_PROGRESSION_FAILED
    ? { integrationWarnings, progressionWarning: BRACKET_PROGRESSION_FAILED }
    : { integrationWarnings };
}

// POST /api/player/tournaments/:tournamentId/register — Inscription autonome d'une équipe sur le Web (INT-02)
playerRouter.post("/tournaments/:tournamentId/register", async (req, res) => {
  try {
    const callerId = getCallerId(req);
    if (!callerId) {
      return res.status(401).json({ error: "User identity required", code: "NOT_LOGGED_IN" });
    }

    const parsed = WebRegisterTeamSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" });
    }

    const { tournamentId } = req.params;
    const { data: tournament, error: tourneyErr } = await supabase
      .from("tournaments")
      .select("*")
      .eq("id", tournamentId)
      .maybeSingle();

    if (tourneyErr) throw tourneyErr;
    const tRow = tournament as Record<string, unknown> | null;
    if (!tRow) {
      return res.status(404).json({ error: "Tournament not found" });
    }

    const registrationOpen = isTournamentRegistrationOpen({
      status: typeof tRow.status === "string" ? tRow.status : null,
      is_registration_open: typeof tRow.is_registration_open === "boolean" ? tRow.is_registration_open : null,
      start_at: typeof tRow.start_at === "string" ? tRow.start_at : null,
      start_date: typeof tRow.start_date === "string" ? tRow.start_date : null,
      checkin_start_at: typeof tRow.checkin_start_at === "string" ? tRow.checkin_start_at : null,
      checkin_mode: tRow.checkin_mode,
      automation_settings: tRow.automation_settings,
    });
    if (!registrationOpen) {
      return res.status(400).json({ error: "Les inscriptions ne sont pas ouvertes pour ce tournoi.", code: "REGISTRATION_CLOSED" });
    }

    // SEC-10 : mêmes droits que la lecture d'un tournoi privé, sans dépendre de Discord.
    if (tRow.is_public === false && !(await canJoinPrivateTournament(req, tRow, tournamentId, callerId, parsed.data.invite_token))) {
      return res.status(403).json({
        error: "Ce tournoi est privé : un lien de partage ou l'appartenance à l'organisation est requis.",
        code: "PRIVATE_TOURNAMENT",
      });
    }

    const isFfa = tRow.participation_mode === "FFA";
    const resolvedTeamName = isFfa ? (parsed.data.name ?? parsed.data.captain_ingame_name) : parsed.data.name;
    if (!resolvedTeamName) {
      return res.status(400).json({ error: "Le nom de l'équipe est obligatoire" });
    }
    if (resolvedTeamName.length > TEAM_NAME_MAX_LENGTH) {
      return res.status(400).json({ error: `Le nom ne peut pas dépasser ${TEAM_NAME_MAX_LENGTH} caractères.` });
    }

    const rosterValidation = validateWebRosterPayload(tRow, parsed.data);
    if (!rosterValidation.ok) {
      return res.status(rosterValidation.status).json({ error: rosterValidation.error, code: rosterValidation.code });
    }

    // PERF-02 / DAT-01 / REG-09: contrôles par count() ciblés avec propagation stricte des erreurs DB.
    const { count: teamCount, error: countErr } = await supabase
      .from("teams")
      .select("id", { count: "exact", head: true })
      .eq("tournament_id", tournamentId);
    if (countErr) throw countErr;
    if ((teamCount ?? 0) >= MAX_FAKE_TEAMS) {
      return res.status(400).json({ error: "La capacité maximale d'équipes pour ce tournoi est atteinte.", code: "TOURNAMENT_FULL" });
    }

    const captainCountRes = await supabase
      .from("teams")
      .select("id", { count: "exact", head: true })
      .eq("tournament_id", tournamentId)
      .eq("captain_discord_id", callerId);
    if (captainCountRes.error) throw captainCountRes.error;

    const nameTaken = await isTeamNameTaken(tournamentId, resolvedTeamName);

    if ((captainCountRes.count ?? 0) > 0 || nameTaken) {
      return res.status(409).json({
        error: "Vous êtes déjà inscrit comme capitaine ou ce nom d'équipe est déjà pris.",
        code: "ALREADY_REGISTERED",
      });
    }

    const teamId = randomUUID();
    const now = new Date().toISOString();
    const isCheckedIn = readTournamentAutomationSettings(tRow).checkin_mode === "DISABLED";

    const newTeam = {
      id: teamId,
      tournament_id: tournamentId,
      name: resolvedTeamName,
      captain_discord_id: callerId,
      is_checked_in: isCheckedIn,
      created_at: now,
      updated_at: now,
    };

    const { error: insertTeamErr } = await supabase.from("teams").insert(newTeam);
    if (insertTeamErr?.code === UNIQUE_VIOLATION) {
      return res.status(409).json({
        error: "Vous êtes déjà inscrit comme capitaine ou ce nom d'équipe est déjà pris.",
        code: "ALREADY_REGISTERED",
      });
    }
    if (insertTeamErr) throw insertTeamErr;

    const memberRows = [
      {
        id: randomUUID(),
        team_id: teamId,
        user_id: callerId,
        ingame_name: parsed.data.captain_ingame_name,
        friend_code: rosterValidation.captainFriendCode,
        is_captain: true,
        created_at: now,
      },
      ...rosterValidation.members.map((m) => ({
        id: randomUUID(),
        team_id: teamId,
        user_id: null,
        ingame_name: m.ingame_name,
        friend_code: m.friend_code,
        is_captain: false,
        created_at: now,
      })),
    ];

    // DAT-01: Si l'insertion des membres échoue, rollback immédiat de l'équipe pour éviter les orphelins
    const { error: membersErr } = await supabase.from("team_members").insert(memberRows);
    if (membersErr) {
      await supabase.from("teams").delete().eq("id", teamId);
      throw membersErr;
    }

    const integrationWarnings =
      typeof tRow.organization_id === "string"
        ? await IntegrationBus.emit("onTeamRegistered", {
            organizationId: tRow.organization_id,
            tournamentId,
            teamId,
            discordClient: req.app?.locals?.discordClient,
          })
        : [];

    return res.status(201).json({ ...newTeam, team_members: memberRows, integrationWarnings });
  } catch (error: unknown) {
    return sendServerError(res, error, "PlayerRouter.registerTeam");
  }
});

// PUT /api/player/tournaments/:tournamentId/register — Édition atomique du roster par le capitaine avant lancement (REG-12 / SEC-30)
playerRouter.put("/tournaments/:tournamentId/register", async (req, res) => {
  try {
    const callerId = getCallerId(req);
    if (!callerId) {
      return res.status(401).json({ error: "User identity required", code: "NOT_LOGGED_IN" });
    }

    const parsed = WebUpdateRosterSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" });
    }

    const { tournamentId } = req.params;
    // AUD-SEC-01 / SEC-30 : charger tournoi et équipe du capitaine ensemble et vérifier l'appartenance capitaine
    // AVANT toute règle métier (statut, mode FFA, player_id_*), afin d'éviter un oracle sur un tournoi privé.
    const [tourneyRes, teamRes] = await Promise.all([
      supabase.from("tournaments").select("*").eq("id", tournamentId).maybeSingle(),
      supabase
        .from("teams")
        .select("*")
        .eq("tournament_id", tournamentId)
        .eq("captain_discord_id", callerId)
        .maybeSingle(),
    ]);
    if (tourneyRes.error) throw tourneyRes.error;
    if (teamRes.error) throw teamRes.error;

    const tRow = tourneyRes.data as Record<string, unknown> | null;
    if (!tRow) {
      return res.status(404).json({ error: "Tournament not found" });
    }

    const teamRow = teamRes.data as Record<string, unknown> | null;
    if (!teamRow || typeof teamRow.id !== "string") {
      return res.status(404).json({ error: "Aucune équipe inscrite trouvée pour ce capitaine.", code: "TEAM_NOT_FOUND" });
    }

    if (tRow.status !== "DRAFT" && tRow.status !== "REGISTRATION") {
      return res.status(400).json({
        error: "Impossible de modifier le roster une fois le tournoi lancé.",
        code: "ROSTER_LOCKED",
      });
    }

    const rosterValidation = validateWebRosterPayload(tRow, parsed.data);
    if (!rosterValidation.ok) {
      return res.status(rosterValidation.status).json({ error: rosterValidation.error, code: rosterValidation.code });
    }

    // AUD-FUN-01 : en mode FFA, teams.name porte le pseudo du participant dans le bracket et la liste des inscrits.
    const isFfa = tRow.participation_mode === "FFA";
    let nextFfaTeamName: string | null = null;
    if (isFfa) {
      if (parsed.data.captain_ingame_name.length > TEAM_NAME_MAX_LENGTH) {
        return res.status(400).json({ error: `Le nom ne peut pas dépasser ${TEAM_NAME_MAX_LENGTH} caractères.` });
      }
      nextFfaTeamName = parsed.data.captain_ingame_name;
      const currentTeamName = typeof teamRow.name === "string" ? teamRow.name : "";
      if (nextFfaTeamName.toLowerCase() !== currentTeamName.toLowerCase()) {
        const nameTaken = await isTeamNameTaken(tournamentId, nextFfaTeamName, teamRow.id);
        if (nameTaken) {
          return res.status(409).json({
            error: "Vous êtes déjà inscrit comme capitaine ou ce nom d'équipe est déjà pris.",
            code: "ALREADY_REGISTERED",
          });
        }
      }
    }

    const totalMembers = 1 + rosterValidation.members.length;
    const requiredSize = getRequiredTeamSize({
      participation_mode: isFfa ? "FFA" : "TEAM",
      team_size: typeof tRow.team_size === "number" ? tRow.team_size : null,
    });
    const needsCheckinInvalidation =
      teamRow.is_checked_in === true &&
      readTournamentAutomationSettings(tRow).checkin_mode !== "DISABLED" &&
      requiredSize !== null &&
      totalMembers < requiredSize;

    if (needsCheckinInvalidation && !parsed.data.confirm_checkin_invalidation) {
      return res.status(409).json({
        error: `Votre équipe est déjà check-in (${totalMembers}/${requiredSize} joueurs) : confirmez l'invalidation du check-in pour enregistrer un effectif incomplet.`,
        code: "CHECKIN_INVALIDATION_REQUIRED",
        current: totalMembers,
        required: requiredSize,
      });
    }

    // AUD-DAT-02 : préserver le user_id Discord des coéquipiers déjà persistés pour cette équipe
    // (uniquement par correspondance d'id sur teamRow.id, jamais depuis une valeur fournie par le client).
    const existingUserIdByMemberId = new Map<string, string | null>();
    if (rosterValidation.members.some((m) => Boolean(m.id))) {
      const { data: existingMembers, error: existingMembersErr } = await supabase
        .from("team_members")
        .select("id, user_id, is_captain")
        .eq("team_id", teamRow.id);
      if (existingMembersErr) throw existingMembersErr;
      for (const row of (existingMembers ?? []) as Array<{ id?: unknown; user_id?: unknown; is_captain?: unknown }>) {
        if (typeof row.id === "string" && row.is_captain !== true) {
          existingUserIdByMemberId.set(row.id, typeof row.user_id === "string" && row.user_id.length > 0 ? row.user_id : null);
        }
      }
    }

    const now = new Date().toISOString();
    const memberRows = [
      {
        id: randomUUID(),
        team_id: teamRow.id,
        user_id: callerId,
        ingame_name: parsed.data.captain_ingame_name,
        friend_code: rosterValidation.captainFriendCode,
        is_captain: true,
        created_at: now,
      },
      ...rosterValidation.members.map((m) => {
        const matchedExisting = m.id !== undefined && existingUserIdByMemberId.has(m.id);
        return {
          id: matchedExisting && m.id ? m.id : randomUUID(),
          team_id: teamRow.id,
          user_id: matchedExisting && m.id ? (existingUserIdByMemberId.get(m.id) ?? null) : null,
          ingame_name: m.ingame_name,
          friend_code: m.friend_code,
          is_captain: false,
          created_at: now,
        };
      }),
    ];

    // REG-12 / AUD-DAT-01 : remplacement transactionnel sous verrou FOR UPDATE (membres + invalidation check-in + nom FFA atomiques)
    const { data: replacedMembers, error: replaceErr } = await supabase.rpc("replace_team_members", {
      p_team_id: teamRow.id,
      p_members: memberRows,
      p_invalidate_checkin: needsCheckinInvalidation,
      p_team_name: nextFfaTeamName,
    });
    if (replaceErr?.code === UNIQUE_VIOLATION) {
      return res.status(409).json({
        error: "Vous êtes déjà inscrit comme capitaine ou ce nom d'équipe est déjà pris.",
        code: "ALREADY_REGISTERED",
      });
    }
    if (replaceErr?.code === ROSTER_LOCKED_ERRCODE) {
      return res.status(400).json({
        error: "Impossible de modifier le roster une fois le tournoi lancé.",
        code: "ROSTER_LOCKED",
      });
    }
    if (replaceErr) throw replaceErr;

    const nextCheckedIn = needsCheckinInvalidation ? false : Boolean(teamRow.is_checked_in);
    const integrationWarnings: IntegrationWarning[] = [];

    if (needsCheckinInvalidation && !isSyntheticDiscordId(callerId)) {
      const organizationId = typeof tRow.organization_id === "string" ? tRow.organization_id : null;
      const activeGuildId = await resolveActiveDiscordGuild(organizationId);
      const discordClient = activeGuildId ? (req.app?.locals?.discordClient as Client | undefined) : undefined;
      if (discordClient) {
        try {
          const report = await removePresence(discordClient, {
            id: teamRow.id,
            tournament_id: tournamentId,
            name: typeof teamRow.name === "string" ? teamRow.name : "",
            captain_discord_id: callerId,
          });
          if (report && hasPresenceFailure(report)) {
            integrationWarnings.push({ provider: "DISCORD", code: "INTEGRATION_FAILED" });
          }
        } catch (presenceErr: unknown) {
          logger.warn("[PlayerRouter.updateRoster] Failed to remove Discord captain presence:", presenceErr);
          integrationWarnings.push({ provider: "DISCORD", code: "INTEGRATION_FAILED" });
        }
      }
    }

    return res.status(200).json({
      ...teamRow,
      ...(nextFfaTeamName ? { name: nextFfaTeamName } : {}),
      is_checked_in: nextCheckedIn,
      updated_at: now,
      team_members: replacedMembers ?? memberRows,
      checkin_invalidated: needsCheckinInvalidation,
      integrationWarnings,
    });
  } catch (error: unknown) {
    return sendServerError(res, error, "PlayerRouter.updateRoster");
  }
});

// DELETE /api/player/tournaments/:tournamentId/register — Désinscription par le capitaine (INT-02)
playerRouter.delete("/tournaments/:tournamentId/register", async (req, res) => {
  try {
    const callerId = getCallerId(req);
    if (!callerId) {
      return res.status(401).json({ error: "User identity required", code: "NOT_LOGGED_IN" });
    }

    const { tournamentId } = req.params;
    const { data: tournament, error: tourneyErr } = await supabase
      .from("tournaments")
      .select("status")
      .eq("id", tournamentId)
      .maybeSingle();
    if (tourneyErr) throw tourneyErr;
    const tRow = tournament as { status?: string } | null;
    if (!tRow) return res.status(404).json({ error: "Tournament not found" });

    if (tRow.status !== "DRAFT" && tRow.status !== "REGISTRATION") {
      return res.status(400).json({ error: "Impossible de se désinscrire une fois le tournoi lancé.", code: "TOURNAMENT_STARTED" });
    }

    const { data: team, error: teamErr } = await supabase
      .from("teams")
      .select("id")
      .eq("tournament_id", tournamentId)
      .eq("captain_discord_id", callerId)
      .maybeSingle();
    if (teamErr) throw teamErr;
    const teamRow = team as { id?: string } | null;
    if (!teamRow?.id) {
      return res.status(404).json({ error: "Aucune équipe inscrite trouvée pour ce capitaine.", code: "TEAM_NOT_FOUND" });
    }

    const { error: memErr } = await supabase.from("team_members").delete().eq("team_id", teamRow.id);
    if (memErr) throw memErr;
    const { error: delErr } = await supabase.from("teams").delete().eq("id", teamRow.id);
    if (delErr) throw delErr;

    return res.status(200).json({ success: true });
  } catch (error: unknown) {
    return sendServerError(res, error, "PlayerRouter.unregisterTeam");
  }
});

// POST /api/player/tournaments/:tournamentId/checkin — Check-in autonome par le capitaine sur le Web (SEC-30 / INT-02)
playerRouter.post("/tournaments/:tournamentId/checkin", async (req, res) => {
  try {
    const callerId = getCallerId(req);
    if (!callerId) {
      return res.status(401).json({ error: "User identity required", code: "NOT_LOGGED_IN" });
    }

    const { tournamentId } = req.params;
    const { data: tournament, error: tourneyErr } = await supabase
      .from("tournaments")
      .select("*")
      .eq("id", tournamentId)
      .maybeSingle();
    if (tourneyErr) throw tourneyErr;
    const tRow = tournament as Record<string, unknown> | null;
    if (!tRow) return res.status(404).json({ error: "Tournament not found" });

    // ARC-01 / AUTO-03: Validation stricte de la fenêtre de check-in (parité Web & Discord)
    const windowCheck = isCheckinWindowOpen({
      status: typeof tRow.status === "string" ? tRow.status : "",
      checkin_mode: tRow.checkin_mode === "ENABLED" || tRow.checkin_mode === "DISABLED" ? tRow.checkin_mode : null,
      automation_settings: tRow.automation_settings,
      checkin_start_at: typeof tRow.checkin_start_at === "string" ? tRow.checkin_start_at : null,
      checkin_end_at: typeof tRow.checkin_end_at === "string" ? tRow.checkin_end_at : null,
    });

    if (!windowCheck.open) {
      if (windowCheck.reason === "DISABLED") {
        return res.status(400).json({ error: "Le check-in est désactivé pour ce tournoi.", code: "CHECKIN_DISABLED" });
      }
      if (windowCheck.reason === "MANUAL_ONLY") {
        return res.status(400).json({
          error: "Le check-in est contrôlé manuellement par les organisateurs pour ce tournoi.",
          code: "CHECKIN_MANUAL_ONLY",
        });
      }
      if (windowCheck.reason === "NOT_STARTED") {
        return res.status(400).json({ error: "La fenêtre de check-in n'est pas encore ouverte.", code: "CHECKIN_NOT_STARTED" });
      }
      if (windowCheck.reason === "ENDED") {
        return res.status(400).json({ error: "La fenêtre de check-in est terminée.", code: "CHECKIN_ENDED" });
      }
      return res.status(400).json({ error: "Le check-in n'est pas ouvert pour ce tournoi.", code: "CHECKIN_NOT_OPEN" });
    }

    // SEC-30 : seul le capitaine inscrit pour ce tournoi peut valider son check-in
    const { data: team, error: teamErr } = await supabase
      .from("teams")
      .select("*")
      .eq("tournament_id", tournamentId)
      .eq("captain_discord_id", callerId)
      .maybeSingle();
    if (teamErr) throw teamErr;
    const teamRow = team as Record<string, unknown> | null;
    if (!teamRow || typeof teamRow.id !== "string") {
      return res.status(403).json({
        error: "Seul le capitaine d'une équipe inscrite peut effectuer le check-in.",
        code: "NOT_CAPTAIN",
      });
    }

    // CHK-06 (#20) : en mode TEAM avec taille minimale définie, bloquer le check-in si l'effectif est incomplet (remplaçants autorisés au-delà).
    const rosterCheck = await verifyTeamRosterForCheckin(tRow, teamRow.id);
    if (!rosterCheck.ok) {
      return res.status(400).json({
        error: `Effectif incomplet : ${rosterCheck.current}/${rosterCheck.required} joueurs minimum requis pour le check-in.`,
        code: "ROSTER_TOO_SMALL",
        required: rosterCheck.required,
        current: rosterCheck.current,
      });
    }

    const { error: updateErr } = await supabase
      .from("teams")
      .update({ is_checked_in: true, updated_at: new Date().toISOString() })
      .eq("id", teamRow.id);
    if (updateErr) throw updateErr;

    const integrationWarnings =
      typeof tRow.organization_id === "string"
        ? await IntegrationBus.emit("onCheckinCompleted", {
            organizationId: tRow.organization_id,
            tournamentId,
            teamId: teamRow.id,
            discordClient: req.app?.locals?.discordClient,
          })
        : [];

    return res.status(200).json({ ...teamRow, is_checked_in: true, integrationWarnings });
  } catch (error: unknown) {
    return sendServerError(res, error, "PlayerRouter.checkin");
  }
});

// POST /api/player/matches/:matchId/report-score — Saisie de score Web par un capitaine ou un arbitre (SEC-30 / INT-02)
playerRouter.post("/matches/:matchId/report-score", async (req, res) => {
  try {
    const callerId = getCallerId(req);
    if (!callerId) {
      return res.status(401).json({ error: "User identity required", code: "NOT_LOGGED_IN" });
    }

    const parsed = WebReportScoreSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" });
    }

    const { matchId } = req.params;
    const { data: matchData, error: matchErr } = await supabase
      .from("matches")
      .select("*")
      .eq("id", matchId)
      .maybeSingle();
    if (matchErr) throw matchErr;
    const match = matchData as Record<string, unknown> | null;
    if (!match || typeof match.phase_id !== "string") {
      return res.status(404).json({ error: "Match not found" });
    }

    if (match.status === "COMPLETED" || match.status === "FF" || match.status === "BYE") {
      return res.status(400).json({ error: "Ce match est déjà terminé.", code: "MATCH_FINISHED" });
    }

    const { data: phaseData, error: phaseErr } = await supabase
      .from("phases")
      .select("tournament_id, format")
      .eq("id", match.phase_id)
      .maybeSingle();
    if (phaseErr) throw phaseErr;
    const phase = phaseData as { tournament_id?: string; format?: string } | null;
    if (!phase?.tournament_id) {
      return res.status(404).json({ error: "Phase not found" });
    }

    // SEC-02: Contrôle obligatoire que le tournoi est ACTIVE
    const { data: tourney, error: tourneyErr } = await supabase
      .from("tournaments")
      .select("status, organization_id, checkin_mode, automation_settings")
      .eq("id", phase.tournament_id)
      .maybeSingle();
    if (tourneyErr) throw tourneyErr;
    const tObj = tourney as {
      status?: string;
      organization_id?: string | null;
      checkin_mode?: string | null;
      automation_settings?: unknown;
    } | null;
    if (!tObj || tObj.status !== "ACTIVE") {
      return res.status(400).json({ error: "Le tournoi n'est pas actif.", code: "TOURNAMENT_NOT_ACTIVE" });
    }
    const automation = readTournamentAutomationSettings(tObj);

    // SEC-30 : vérifier que l'appelant est capitaine de team1 ou team2, ou staff autorisé (SCORE_MATCH)
    const teamIds = [match.team1_id, match.team2_id].filter((id): id is string => typeof id === "string");
    const teamsRes =
      teamIds.length > 0
        ? await supabase.from("teams").select("id, captain_discord_id").in("id", teamIds)
        : { data: [], error: null };
    if (teamsRes.error) throw teamsRes.error;
    const matchTeams = (teamsRes.data ?? []) as { id: string; captain_discord_id: string }[];
    const callerTeam = matchTeams.find((t) => t.captain_discord_id === callerId);

    let isStaff = false;
    const tenantKey = tObj.organization_id;
    if (tenantKey) {
      const client = (req.app?.locals?.discordClient as DiscordClientLike | undefined) ?? FALLBACK_DISCORD_CLIENT;
      const decision = await resolveMemberAccess(client, tenantKey, callerId);
      if (decision.allowed && canPerform(decision.access, "SCORE_MATCH", phase.tournament_id)) {
        isStaff = true;
      }
    }

    if (!callerTeam && !isStaff) {
      return res.status(403).json({
        error: "Seul un capitaine participant au match ou un membre du staff peut déclarer le score.",
        code: "NOT_MATCH_PARTICIPANT",
      });
    }

    // SEC-31 : un score ne se saisit que sur une affiche complète (ni TBD, ni BYE).
    if (typeof match.team1_id !== "string" || typeof match.team2_id !== "string") {
      return res.status(400).json({ error: "Ce match n'a pas encore ses deux équipes.", code: "MATCH_NOT_READY" });
    }

    const { team1_score, team2_score } = parsed.data;
    if (
      team1_score === team2_score &&
      (phase.format === "SINGLE_ELIM" || phase.format === "DOUBLE_ELIM")
    ) {
      return res.status(400).json({ error: "Une égalité n'est pas autorisée en phase à élimination.", code: "DRAW_NOT_ALLOWED" });
    }

    // 1. Staff arbitre (SCORE_MATCH) : validation directe, y compris pour résoudre une contestation (SEC-31)
    if (isStaff && !callerTeam) {
      const { data: updated, error: updateErr } = await supabase
        .from("matches")
        .update({
          team1_score,
          team2_score,
          status: "COMPLETED",
          reported_by_team_id: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", matchId)
        .in("status", ["PENDING", "IN_PROGRESS", "WAITING_VALIDATION", "CONTESTED"])
        .select();

      if (updateErr) throw updateErr;
      if (!updated || updated.length === 0) {
        return res.status(400).json({ error: "Ce match est déjà terminé.", code: "MATCH_FINISHED" });
      }

      const completion = await completeMatch(
        req,
        tObj.organization_id,
        { ...match, team1_score, team2_score, status: "COMPLETED" },
        team1_score,
        team2_score,
        "WEB_STAFF",
      );
      return res.status(200).json({ message: "Score validé par le staff", match: updated[0], ...completion });
    }

    if (!callerTeam) {
      return res.status(403).json({ error: "Accès refusé", code: "NO_RIGHTS" });
    }

    // 2. Capitaine déclarant : passage en WAITING_VALIDATION atomique si PENDING / IN_PROGRESS
    if (match.status === "PENDING" || match.status === "IN_PROGRESS") {
      const { data: updated, error: updateErr } = await supabase
        .from("matches")
        .update({
          team1_score,
          team2_score,
          status: "WAITING_VALIDATION",
          reported_by_team_id: callerTeam.id,
          updated_at: new Date().toISOString(),
        })
        .eq("id", matchId)
        .in("status", ["PENDING", "IN_PROGRESS"])
        .select();

      if (updateErr) throw updateErr;
      if (!updated || updated.length === 0) {
        return res.status(400).json({ error: "Ce match est déjà en cours de validation ou terminé.", code: "MATCH_ALREADY_REPORTED" });
      }

      return res.status(200).json({
        message:
          automation.score_validation === "TO_APPROVAL_ONLY"
            ? "Score soumis, en attente de validation par un arbitre / TO."
            : "Score soumis, en attente de validation par le capitaine adverse.",
        match: updated[0],
      });
    }

    // 3. Match déjà en WAITING_VALIDATION
    if (match.status === "WAITING_VALIDATION") {
      // AUTO-04 (#21) : en mode TO_APPROVAL_ONLY, les capitaines ne peuvent jamais valider directement le match.
      if (automation.score_validation === "TO_APPROVAL_ONLY") {
        return res.status(403).json({
          error: "La validation des scores est réservée aux arbitres / TO pour ce tournoi.",
          code: "TO_APPROVAL_ONLY",
        });
      }

      // Interdiction de s'auto-valider son propre score
      if (callerTeam.id === match.reported_by_team_id) {
        return res.status(400).json({
          error: "En attente de confirmation par le capitaine adverse.",
          code: "AWAITING_OPPONENT",
        });
      }

      // SCR-11 : le capitaine adverse valide le score enregistré ; tout autre score relève de la contestation.
      if (match.team1_score !== team1_score || match.team2_score !== team2_score) {
        return res.status(409).json({
          error: "Ce score diffère de celui déclaré par l'adversaire : validez-le tel quel ou contestez-le.",
          code: "SCORE_MISMATCH",
        });
      }

      // Transition atomique WAITING_VALIDATION ➜ COMPLETED (SCR-05)
      const { data: updated, error: updateErr } = await supabase
        .from("matches")
        .update({
          status: "COMPLETED",
          updated_at: new Date().toISOString(),
        })
        .eq("id", matchId)
        .eq("status", "WAITING_VALIDATION")
        .select();

      if (updateErr) throw updateErr;
      if (!updated || updated.length === 0) {
        return res.status(400).json({ error: "Ce match est déjà terminé.", code: "MATCH_FINISHED" });
      }

      const completedMatch = { ...match, status: "COMPLETED" };
      const completion = await completeMatch(req, tObj.organization_id, completedMatch, team1_score, team2_score, "WEB_CAPTAIN");
      return res.status(200).json({ message: "Score validé avec succès", match: completedMatch, ...completion });
    }

    // 4. Match contesté : seul le staff peut encore trancher (branche 1).
    if (match.status === "CONTESTED") {
      return res.status(409).json({ error: "Ce match est contesté : un organisateur doit trancher.", code: "MATCH_CONTESTED" });
    }

    return res.status(400).json({ error: "Ce match est déjà terminé.", code: "MATCH_FINISHED" });
  } catch (error: unknown) {
    return sendServerError(res, error, "PlayerRouter.reportScore");
  }
});

// POST /api/player/matches/:matchId/contest-score — Le capitaine adverse conteste le score déclaré (SCR-12)
playerRouter.post("/matches/:matchId/contest-score", async (req, res) => {
  try {
    const callerId = getCallerId(req);
    if (!callerId) {
      return res.status(401).json({ error: "User identity required", code: "NOT_LOGGED_IN" });
    }

    const { matchId } = req.params;
    const { data: matchData, error: matchErr } = await supabase
      .from("matches")
      .select("id, phase_id, status, team1_id, team2_id, reported_by_team_id")
      .eq("id", matchId)
      .maybeSingle();
    if (matchErr) throw matchErr;
    const match = matchData as {
      phase_id?: string | null;
      status: string;
      team1_id: string | null;
      team2_id: string | null;
      reported_by_team_id: string | null;
    } | null;
    if (!match) return res.status(404).json({ error: "Match not found" });

    // AUTO-04 (#21) : parité Discord/Web — en mode TO_APPROVAL_ONLY, aucun bouton/action capitaine sur un score en attente.
    if (typeof match.phase_id === "string") {
      const { data: phaseData, error: phaseErr } = await supabase
        .from("phases")
        .select("tournament_id")
        .eq("id", match.phase_id)
        .maybeSingle();
      if (phaseErr) throw phaseErr;
      const tournamentId = (phaseData as { tournament_id?: string } | null)?.tournament_id;
      if (tournamentId) {
        const { data: tourneyData, error: tourneyErr } = await supabase
          .from("tournaments")
          .select("checkin_mode, automation_settings")
          .eq("id", tournamentId)
          .maybeSingle();
        if (tourneyErr) throw tourneyErr;
        if (tourneyData && readTournamentAutomationSettings(tourneyData).score_validation === "TO_APPROVAL_ONLY") {
          return res.status(403).json({
            error: "La validation des scores est réservée aux arbitres / TO pour ce tournoi.",
            code: "TO_APPROVAL_ONLY",
          });
        }
      }
    }

    const opponentTeamId = match.team1_id === match.reported_by_team_id ? match.team2_id : match.team1_id;
    const { data: opponent, error: opponentErr } = opponentTeamId
      ? await supabase.from("teams").select("captain_discord_id").eq("id", opponentTeamId).maybeSingle()
      : { data: null, error: null };
    if (opponentErr) throw opponentErr;
    if ((opponent as { captain_discord_id?: string } | null)?.captain_discord_id !== callerId) {
      return res.status(403).json({ error: "Seul le capitaine adverse peut contester ce score.", code: "NOT_OPPONENT" });
    }

    const { data: updated, error: updateErr } = await supabase
      .from("matches")
      .update({ status: "CONTESTED", updated_at: new Date().toISOString() })
      .eq("id", matchId)
      .eq("status", "WAITING_VALIDATION")
      .select();
    if (updateErr) throw updateErr;
    if (!updated || updated.length === 0) {
      return res.status(400).json({ error: "Aucun score en attente de validation sur ce match.", code: "NOT_WAITING_VALIDATION" });
    }

    return res.status(200).json({ message: "Score contesté : un organisateur va trancher.", match: updated[0] });
  } catch (error: unknown) {
    return sendServerError(res, error, "PlayerRouter.contestScore");
  }
});
