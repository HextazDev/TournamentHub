import { createHash, randomUUID } from "node:crypto";
import type { Client } from "discord.js";
import {
  getRequiredTeamSize,
  isSyntheticDiscordId,
  isTournamentRegistrationOpen,
  MAX_FAKE_TEAMS,
  readTournamentAutomationSettings,
  resolveTournamentPlayerIdConfig,
  TEAM_NAME_MAX_LENGTH,
  validatePlayerIdentifier,
  type IntegrationWarning,
  type WebRegisterTeamInput,
  type WebUpdateRosterInput,
} from "@hub/shared";
import { supabase } from "../lib/supabase";
import { logger } from "../utils/logger";
import { DomainError } from "../utils/serverError";
import { resolveActiveDiscordGuild } from "../utils/tenant";
import { hasPresenceFailure, removePresence } from "./CaptainPresenceService";
import { IntegrationBus } from "./IntegrationBus";
import type { DiscordClientLike } from "./MemberAccessService";

// Inscription Web autonome d'une équipe par son capitaine (INT-02) : création, édition du roster, désinscription.
// Les refus métier sont levés en `DomainError` (statut 4xx + code stable), relayés tels quels par `PlayerRouter`.

const UNIQUE_VIOLATION = "23505";
const ROSTER_LOCKED_ERRCODE = "P0001";

/** Appelant authentifié d'une route joueur et client Discord éventuel (`app.locals.discordClient`). */
export interface PlayerCaller {
  callerId: string;
  discordClient: Client | undefined;
}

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

/** Membre ou staff de l'organisation, porteur du lien de partage, ou membre du serveur Discord tant que l'intégration est active. */
export async function canJoinPrivateTournament(
  discordClient: DiscordClientLike | undefined,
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
  const client = discordClient;
  if (!guildId || !client) return false;
  const guild = await client.guilds.fetch(guildId).catch(() => null);
  return Boolean(guild && (await guild.members.fetch(callerId).catch(() => null)));
}

/** POST /api/player/tournaments/:tournamentId/register (INT-02). */
export async function registerTeam({ callerId, discordClient }: PlayerCaller, tournamentId: string, input: WebRegisterTeamInput) {
  const { data: tournament, error: tourneyErr } = await supabase
    .from("tournaments")
    .select("*")
    .eq("id", tournamentId)
    .maybeSingle();

  if (tourneyErr) throw tourneyErr;
  const tRow = tournament as Record<string, unknown> | null;
  if (!tRow) {
    throw new DomainError(404, "Tournament not found");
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
    throw new DomainError(400, "Les inscriptions ne sont pas ouvertes pour ce tournoi.", { code: "REGISTRATION_CLOSED" });
  }

  // SEC-10 : mêmes droits que la lecture d'un tournoi privé, sans dépendre de Discord.
  if (tRow.is_public === false && !(await canJoinPrivateTournament(discordClient, tRow, tournamentId, callerId, input.invite_token))) {
    throw new DomainError(403, "Ce tournoi est privé : un lien de partage ou l'appartenance à l'organisation est requis.", { code: "PRIVATE_TOURNAMENT" });
  }

  const isFfa = tRow.participation_mode === "FFA";
  const resolvedTeamName = isFfa ? (input.name ?? input.captain_ingame_name) : input.name;
  if (!resolvedTeamName) {
    throw new DomainError(400, "Le nom de l'équipe est obligatoire");
  }
  if (resolvedTeamName.length > TEAM_NAME_MAX_LENGTH) {
    throw new DomainError(400, `Le nom ne peut pas dépasser ${TEAM_NAME_MAX_LENGTH} caractères.`);
  }

  const rosterValidation = validateWebRosterPayload(tRow, input);
  if (!rosterValidation.ok) {
    throw new DomainError(rosterValidation.status, rosterValidation.error, { code: rosterValidation.code });
  }

  // PERF-02 / DAT-01 / REG-09: contrôles par count() ciblés avec propagation stricte des erreurs DB.
  const { count: teamCount, error: countErr } = await supabase
    .from("teams")
    .select("id", { count: "exact", head: true })
    .eq("tournament_id", tournamentId);
  if (countErr) throw countErr;
  if ((teamCount ?? 0) >= MAX_FAKE_TEAMS) {
    throw new DomainError(400, "La capacité maximale d'équipes pour ce tournoi est atteinte.", { code: "TOURNAMENT_FULL" });
  }

  const captainCountRes = await supabase
    .from("teams")
    .select("id", { count: "exact", head: true })
    .eq("tournament_id", tournamentId)
    .eq("captain_discord_id", callerId);
  if (captainCountRes.error) throw captainCountRes.error;

  const nameTaken = await isTeamNameTaken(tournamentId, resolvedTeamName);

  if ((captainCountRes.count ?? 0) > 0 || nameTaken) {
    throw new DomainError(409, "Vous êtes déjà inscrit comme capitaine ou ce nom d'équipe est déjà pris.", { code: "ALREADY_REGISTERED" });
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
    throw new DomainError(409, "Vous êtes déjà inscrit comme capitaine ou ce nom d'équipe est déjà pris.", { code: "ALREADY_REGISTERED" });
  }
  if (insertTeamErr) throw insertTeamErr;

  const memberRows = [
    {
      id: randomUUID(),
      team_id: teamId,
      user_id: callerId,
      ingame_name: input.captain_ingame_name,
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
          ...(discordClient ? { discordClient } : {}),
        })
      : [];

  return { ...newTeam, team_members: memberRows, integrationWarnings };
}

/** PUT /api/player/tournaments/:tournamentId/register : édition atomique du roster avant lancement (REG-12 / SEC-30). */
export async function updateRoster({ callerId, discordClient }: PlayerCaller, tournamentId: string, input: WebUpdateRosterInput) {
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
    throw new DomainError(404, "Tournament not found");
  }

  const teamRow = teamRes.data as Record<string, unknown> | null;
  if (!teamRow || typeof teamRow.id !== "string") {
    throw new DomainError(404, "Aucune équipe inscrite trouvée pour ce capitaine.", { code: "TEAM_NOT_FOUND" });
  }

  if (tRow.status !== "DRAFT" && tRow.status !== "REGISTRATION") {
    throw new DomainError(400, "Impossible de modifier le roster une fois le tournoi lancé.", { code: "ROSTER_LOCKED" });
  }

  const rosterValidation = validateWebRosterPayload(tRow, input);
  if (!rosterValidation.ok) {
    throw new DomainError(rosterValidation.status, rosterValidation.error, { code: rosterValidation.code });
  }

  // AUD-FUN-01 : en mode FFA, teams.name porte le pseudo du participant dans le bracket et la liste des inscrits.
  const isFfa = tRow.participation_mode === "FFA";
  let nextFfaTeamName: string | null = null;
  if (isFfa) {
    if (input.captain_ingame_name.length > TEAM_NAME_MAX_LENGTH) {
      throw new DomainError(400, `Le nom ne peut pas dépasser ${TEAM_NAME_MAX_LENGTH} caractères.`);
    }
    nextFfaTeamName = input.captain_ingame_name;
    const currentTeamName = typeof teamRow.name === "string" ? teamRow.name : "";
    if (nextFfaTeamName.toLowerCase() !== currentTeamName.toLowerCase()) {
      const nameTaken = await isTeamNameTaken(tournamentId, nextFfaTeamName, teamRow.id);
      if (nameTaken) {
        throw new DomainError(409, "Vous êtes déjà inscrit comme capitaine ou ce nom d'équipe est déjà pris.", { code: "ALREADY_REGISTERED" });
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

  if (needsCheckinInvalidation && !input.confirm_checkin_invalidation) {
    throw new DomainError(409, `Votre équipe est déjà check-in (${totalMembers}/${requiredSize} joueurs) : confirmez l'invalidation du check-in pour enregistrer un effectif incomplet.`, { code: "CHECKIN_INVALIDATION_REQUIRED", current: totalMembers, required: requiredSize });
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
      ingame_name: input.captain_ingame_name,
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
    throw new DomainError(409, "Vous êtes déjà inscrit comme capitaine ou ce nom d'équipe est déjà pris.", { code: "ALREADY_REGISTERED" });
  }
  if (replaceErr?.code === ROSTER_LOCKED_ERRCODE) {
    throw new DomainError(400, "Impossible de modifier le roster une fois le tournoi lancé.", { code: "ROSTER_LOCKED" });
  }
  if (replaceErr) throw replaceErr;

  const nextCheckedIn = needsCheckinInvalidation ? false : Boolean(teamRow.is_checked_in);
  const integrationWarnings: IntegrationWarning[] = [];

  if (needsCheckinInvalidation && !isSyntheticDiscordId(callerId)) {
    const organizationId = typeof tRow.organization_id === "string" ? tRow.organization_id : null;
    const activeGuildId = await resolveActiveDiscordGuild(organizationId);
    const activeClient = activeGuildId ? discordClient : undefined;
    if (activeClient) {
      try {
        const report = await removePresence(activeClient, {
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

  return {
    ...teamRow,
    ...(nextFfaTeamName ? { name: nextFfaTeamName } : {}),
    is_checked_in: nextCheckedIn,
    updated_at: now,
    team_members: replacedMembers ?? memberRows,
    checkin_invalidated: needsCheckinInvalidation,
    integrationWarnings,
  };
}

/** DELETE /api/player/tournaments/:tournamentId/register : désinscription par le capitaine (INT-02). */
export async function unregisterTeam({ callerId }: Pick<PlayerCaller, "callerId">, tournamentId: string) {
  const { data: tournament, error: tourneyErr } = await supabase
    .from("tournaments")
    .select("status")
    .eq("id", tournamentId)
    .maybeSingle();
  if (tourneyErr) throw tourneyErr;
  const tRow = tournament as { status?: string } | null;
  if (!tRow) throw new DomainError(404, "Tournament not found");

  if (tRow.status !== "DRAFT" && tRow.status !== "REGISTRATION") {
    throw new DomainError(400, "Impossible de se désinscrire une fois le tournoi lancé.", { code: "TOURNAMENT_STARTED" });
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
    throw new DomainError(404, "Aucune équipe inscrite trouvée pour ce capitaine.", { code: "TEAM_NOT_FOUND" });
  }

  const { error: memErr } = await supabase.from("team_members").delete().eq("team_id", teamRow.id);
  if (memErr) throw memErr;
  const { error: delErr } = await supabase.from("teams").delete().eq("id", teamRow.id);
  if (delErr) throw delErr;

  return { success: true };
}
