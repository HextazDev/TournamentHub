import { Router } from "express";
import { GroupPointsSettingsSchema, PhaseSeedingSchema, isFinishedMatchStatus, isMatchStarted } from "@hub/shared";
import { supabase } from "../lib/supabase";
import { BracketGeneratorService } from "../services/BracketGeneratorService";
import { RoundRobinGeneratorService } from "../services/RoundRobinGeneratorService";
import { LifecycleService } from "../services/LifecycleService";
import { ScoreService } from "../services/ScoreService";
import { IntegrationBus } from "../services/IntegrationBus";
import { getAuthenticatedGuildId, getTournamentScope, verifyPhaseOrganization, verifyTournamentOrganization, resolveOrganization } from "../utils/tenant";
import { requireTournamentScope, tournamentFrom } from "../middleware/auth";
import { DomainError, sendServerError } from "../utils/serverError";

export const phaseRouter = Router();

// SEC-21 : chaque route déclare sa garde de portée (montage ouvert aux TO de tournoi).
const phaseScope = requireTournamentScope(tournamentFrom.phase("id"));

// Créer une phase
phaseRouter.post("/", requireTournamentScope(tournamentFrom.body("tournament_id")), async (req, res) => {
  try {
    const { name, format, phase_order, bracket_size, settings } = req.body;
    // Le tournoi vient de la garde de portée, jamais directement du corps (SEC-21).
    const tournament_id = getTournamentScope(req);
    const authGuildId = getAuthenticatedGuildId(req);
    if (!authGuildId || !tournament_id || !(await verifyTournamentOrganization(tournament_id, authGuildId))) {
      return res.status(403).json({ error: "Accès refusé : ce tournoi n'appartient pas à votre serveur." });
    }

    const { data: newPhase, error } = await supabase
      .from("phases")
      .insert({
        tournament_id,
        name,
        format: format || "SINGLE_ELIM",
        bracket_size: bracket_size || 8,
        phase_order: phase_order || 1,
        settings: settings || {}
      })
      .select()
      .single();

    if (error) throw error;
    res.status(201).json(newPhase);
  } catch (error: unknown) {
    sendServerError(res, error, "PhaseRouter.create");
  }
});

// Obtenir les phases d'un tournoi
phaseRouter.get("/:tournamentId", requireTournamentScope(tournamentFrom.param("tournamentId")), async (req, res) => {
  try {
    const tournamentId = req.params.tournamentId;
    const authGuildId = getAuthenticatedGuildId(req);
    if (!authGuildId || !(await verifyTournamentOrganization(tournamentId, authGuildId))) {
      return res.status(403).json({ error: "Accès refusé : ce tournoi n'appartient pas à votre serveur." });
    }

    const { data: phases, error } = await supabase
      .from("phases")
      .select("*")
      .eq("tournament_id", tournamentId)
      .order("phase_order", { ascending: true });

    if (error) throw error;
    res.json(phases || []);
  } catch (error: unknown) {
    sendServerError(res, error, "PhaseRouter.list");
  }
});

// Appliquer le seeding et régénérer l'arbre (Live Edit) — transactionnel via RPC
phaseRouter.put("/:id/seeding", phaseScope, async (req, res) => {
  try {
    const phaseId = req.params.id;
    const authGuildId = getAuthenticatedGuildId(req);
    if (!authGuildId || !(await verifyPhaseOrganization(phaseId, authGuildId))) {
      return res.status(403).json({ error: "Accès refusé : cette phase n'appartient pas à votre serveur." });
    }

    // PH-02 : le corps est une entrée externe, validé avant toute lecture ou suppression.
    const parsed = PhaseSeedingSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid payload" });
    }
    const { participants } = parsed.data;

    // SCR-09 : le re-seed supprime les matchs de la phase ; refusé dès qu'un match réel a commencé (même à 0-0).
    const { data: phaseMatches, error: matchCheckErr } = await supabase
      .from('matches')
      .select('id, status, team1_score, team2_score, team1_id, team2_id')
      .eq('phase_id', phaseId);

    if (matchCheckErr) throw matchCheckErr;
    if (phaseMatches.some(isMatchStarted)) {
      return res.status(400).json({ error: 'Impossible de modifier le placement : des matchs ont déjà des scores ou sont terminés.' });
    }

    // Use atomic RPC to delete phase_teams + matches, then insert new seeding
    if (participants.length > 0) {
      // SEC-20 : seules les équipes du tournoi de la phase peuvent y être placées (jamais celles d'un autre tournoi/serveur).
      const { data: phase, error: phaseLookupErr } = await supabase
        .from('phases')
        .select('tournament_id')
        .eq('id', phaseId)
        .single();
      if (phaseLookupErr) throw phaseLookupErr;
      const teamIds = participants.map((p) => p.team_id);
      const { data: ownTeams, error: teamsErr } = await supabase
        .from('teams')
        .select('id')
        .in('id', teamIds)
        .eq('tournament_id', phase.tournament_id);
      if (teamsErr) throw teamsErr;
      if (ownTeams.length !== teamIds.length) {
        throw new DomainError(400, "Le placement contient une équipe qui n'est pas inscrite à ce tournoi.");
      }

      const { error: rpcError } = await supabase.rpc('regenerate_phase_seeding', {
        p_phase_id: phaseId,
        p_participants: participants
      });
      if (rpcError) {
        if (rpcError.code === 'P0001' || rpcError.message?.includes("n'appartient pas au tournoi")) {
          throw new DomainError(400, "Le placement contient une équipe qui n'est pas inscrite à ce tournoi.");
        }
        throw rpcError;
      }
    } else {
      const { error: delMatches } = await supabase.from('matches').delete().eq('phase_id', phaseId);
      if (delMatches) throw delMatches;
      const { error: delTeams } = await supabase.from('phase_teams').delete().eq('phase_id', phaseId);
      if (delTeams) throw delTeams;
    }

    // Generate bracket or round-robin matches
    const { data: phaseData, error: phaseErr } = await supabase.from('phases').select('bracket_size, format, max_groups').eq('id', phaseId).single();
    if (phaseErr) throw phaseErr;

    if (phaseData.format === "ROUND_ROBIN") {
      await RoundRobinGeneratorService.generateGroups(phaseId, phaseData.max_groups || 1);
    } else if (phaseData.format === "SWISS") {
      const { SwissGeneratorService } = require("../services/SwissGeneratorService");
      await SwissGeneratorService.generateFirstRound(phaseId);
    } else {
      await BracketGeneratorService.generateBracket(phaseId, phaseData.bracket_size || 8);
    }

    // Salons Discord d'un tournoi en cours : effet isolé, sans impact sur le placement enregistré (INT-01).
    const { data: phaseWithTourney } = await supabase.from("phases").select("tournaments!inner(organization_id, status)").eq("id", phaseId).single();
    const tourneyInfo = phaseWithTourney?.tournaments as unknown;
    const tourney = (Array.isArray(tourneyInfo) ? tourneyInfo[0] : tourneyInfo) as { organization_id?: string; status?: string } | undefined;
    if (tourney?.status === "ACTIVE" && tourney.organization_id) {
      await IntegrationBus.emit("onPhaseSynced", {
        organizationId: tourney.organization_id,
        phaseId,
        discordClient: req.app.locals.discordClient,
      });
    }
    res.status(200).json({ message: 'Placement et arbre mis à jour avec succès' });
  } catch (error: unknown) {
    sendServerError(res, error, "PhaseRouter.updateSeeding");
  }
});

// Récupérer le seeding actuel
phaseRouter.get("/:id/seeding", phaseScope, async (req, res) => {
  try {
    const phaseId = req.params.id;
    const authGuildId = getAuthenticatedGuildId(req);
    if (!authGuildId || !(await verifyPhaseOrganization(phaseId, authGuildId))) {
      return res.status(403).json({ error: "Accès refusé : cette phase n'appartient pas à votre serveur." });
    }

    const { data: seeded, error: err1 } = await supabase.from('phase_teams').select('team_id, seed, teams(id, name, logo_url)').eq('phase_id', phaseId).order('seed', { ascending: true });
    if (err1) throw err1;
    res.status(200).json(seeded || []);
  } catch (error: unknown) {
    sendServerError(res, error, "PhaseRouter.getSeeding");
  }
});

// DELETE /api/phases/:id — Delete a phase and its matches
phaseRouter.delete("/:id", phaseScope, async (req, res) => {
  try {
    const phaseId = req.params.id;
    const authGuildId = getAuthenticatedGuildId(req);
    if (!authGuildId || !(await verifyPhaseOrganization(phaseId, authGuildId))) {
      return res.status(403).json({ error: "Accès refusé : cette phase n'appartient pas à votre serveur." });
    }

    const { error: matchErr } = await supabase.from("matches").delete().eq("phase_id", phaseId);
    if (matchErr) throw matchErr;

    const { error: ptErr } = await supabase.from("phase_teams").delete().eq("phase_id", phaseId);
    if (ptErr) throw ptErr;

    const { error } = await supabase.from("phases").delete().eq("id", phaseId);
    if (error) throw error;

    res.json({ success: true });
  } catch (error: unknown) {
    sendServerError(res, error, "PhaseRouter.delete");
  }
});

// PUT /api/phases/:id — Update phase config (name, order, bracket_size, max_groups, settings)
phaseRouter.put("/:id", phaseScope, async (req, res) => {
  try {
    const phaseId = req.params.id;
    const authGuildId = getAuthenticatedGuildId(req);
    if (!authGuildId || !(await verifyPhaseOrganization(phaseId, authGuildId))) {
      return res.status(403).json({ error: "Accès refusé : cette phase n'appartient pas à votre serveur." });
    }

    const { name, phase_order, bracket_size, max_groups, settings } = req.body;

    const updatePayload: any = {};
    if (name !== undefined) updatePayload.name = name;
    if (phase_order !== undefined) updatePayload.phase_order = phase_order;
    if (bracket_size !== undefined) updatePayload.bracket_size = bracket_size;
    if (max_groups !== undefined) updatePayload.max_groups = max_groups;
    if (settings !== undefined) {
      const parsedSettings = GroupPointsSettingsSchema.safeParse(settings);
      if (!parsedSettings.success) {
        return res.status(400).json({
          error: "Validation Error",
          details: parsedSettings.error.issues.map((e) => ({
            field: ["settings", ...e.path].join("."),
            message: e.message,
          })),
        });
      }
      updatePayload.settings = parsedSettings.data;
    }

    const { data, error } = await supabase
      .from("phases")
      .update(updatePayload)
      .eq("id", phaseId)
      .select()
      .single();

    if (error) throw error;
    res.json(data);
  } catch (error: unknown) {
    sendServerError(res, error, "PhaseRouter.update");
  }
});

// Synchroniser les salons Discord
phaseRouter.post("/:id/sync", phaseScope, async (req, res) => {
  try {
    const phaseId = req.params.id;
    const authGuildId = getAuthenticatedGuildId(req);
    if (!authGuildId || !(await verifyPhaseOrganization(phaseId, authGuildId))) {
      return res.status(403).json({ error: "Accès refusé : cette phase n'appartient pas à votre serveur." });
    }

    // SEC-25 : le serveur visé est celui lié à l'organisation authentifiée, jamais un guildId du corps.
    const org = await resolveOrganization(authGuildId);
    if (!org?.discordEnabled || !org.discordGuildId) {
      return res.status(409).json({ error: "L'intégration Discord n'est pas active pour cette organisation.", code: "DISCORD_NOT_ACTIVE" });
    }
    await LifecycleService.syncPhaseChannels(phaseId, org.discordGuildId, req.app.locals.discordClient);
    res.status(200).json({ message: 'Salons Discord générés avec succès' });
  } catch (error: unknown) {
    sendServerError(res, error, "PhaseRouter.sync");
  }
});

// AUTO-05 (#21) : Avancement manuel de la phase par un arbitre / TO (bracket_progression = MANUAL ou rattrapage).
phaseRouter.post("/:id/advance", phaseScope, async (req, res) => {
  try {
    const phaseId = req.params.id;
    const authGuildId = getAuthenticatedGuildId(req);
    if (!authGuildId || !(await verifyPhaseOrganization(phaseId, authGuildId))) {
      return res.status(403).json({ error: "Accès refusé : cette phase n'appartient pas à votre serveur." });
    }

    const { data: phase, error: phaseErr } = await supabase
      .from("phases")
      .select("id, tournament_id, format, name, settings, discord_channel_id")
      .eq("id", phaseId)
      .maybeSingle();
    if (phaseErr) throw phaseErr;
    if (!phase) {
      return res.status(404).json({ error: "Phase not found" });
    }

    if (phase.format === "ROUND_ROBIN") {
      return res.status(400).json({
        error: "L'avancement manuel n'est pas applicable aux phases de poules.",
        code: "ADVANCE_NOT_APPLICABLE",
      });
    }

    const org = await resolveOrganization(authGuildId);
    const activeGuildId = org?.discordEnabled ? org.discordGuildId : null;
    const discordClient = activeGuildId ? req.app.locals.discordClient : undefined;

    const { data: matchRows, error: matchesErr } = await supabase
      .from("matches")
      .select(
        "id, phase_id, round_number, match_number, status, team1_id, team2_id, team1_score, team2_score, next_match_winner_id, next_match_loser_id, discord_channel_id, group_id",
      )
      .eq("phase_id", phaseId);
    if (matchesErr) throw matchesErr;

    interface AdvanceMatchRow {
      id: string;
      phase_id: string | null;
      round_number: number | null;
      match_number: number | null;
      status: string;
      team1_id: string | null;
      team2_id: string | null;
      team1_score: number | null;
      team2_score: number | null;
      next_match_winner_id: string | null;
      next_match_loser_id: string | null;
      discord_channel_id?: string | null;
      group_id?: string | null;
    }

    const matches = (matchRows ?? []) as AdvanceMatchRow[];
    if (matches.length === 0) {
      return res.status(400).json({ error: "Aucun match n'existe dans cette phase.", code: "NO_MATCHES" });
    }

    if (phase.format === "SWISS") {
      const currentRound = Math.max(...matches.map((m) => m.round_number ?? 0));
      const currentRoundMatches = matches.filter((m) => (m.round_number ?? 0) === currentRound);
      if (currentRound <= 0 || !currentRoundMatches.every((m) => isFinishedMatchStatus(m.status))) {
        return res.status(400).json({
          error: "La ronde suisse en cours n'est pas encore terminée.",
          code: "ROUND_NOT_FINISHED",
        });
      }

      const maxRounds = (phase.settings as { swiss_rounds_count?: number } | null)?.swiss_rounds_count || 3;
      if (currentRound >= maxRounds) {
        return res.status(400).json({
          error: "Toutes les rondes suisses ont déjà été jouées.",
          code: "SWISS_COMPLETED",
        });
      }

      const sampleMatch = currentRoundMatches[0];
      if (!sampleMatch) {
        return res.status(400).json({ error: "Aucun match dans la ronde courante.", code: "NO_MATCHES" });
      }

      await ScoreService.progressTeams(sampleMatch, undefined, null, null, discordClient, {
        expectedGuildId: activeGuildId,
        manualAdvance: true,
      });

      return res.status(200).json({
        message: "Ronde suisse suivante générée avec succès.",
        advancedCount: 1,
        nextRoundGenerated: true,
        nextRound: currentRound + 1,
      });
    }

    // SINGLE_ELIM / DOUBLE_ELIM : avancer de manière idempotente tous les matchs terminés non encore propagés.
    const matchById = new Map(matches.map((m) => [m.id, { ...m }]));
    const needsSlot = (targetId: string | null, teamId: string): boolean => {
      if (!targetId) return false;
      const target = matchById.get(targetId);
      if (!target) return false;
      if (target.team1_id === teamId || target.team2_id === teamId) return false;
      return !target.team1_id || !target.team2_id;
    };
    const trackAssigned = (targetId: string | null, teamId: string) => {
      if (!targetId) return;
      const target = matchById.get(targetId);
      if (!target || target.team1_id === teamId || target.team2_id === teamId) return;
      if (!target.team1_id) target.team1_id = teamId;
      else if (!target.team2_id) target.team2_id = teamId;
    };

    let advancedCount = 0;
    const sortedMatches = [...matches].sort(
      (a, b) => (a.round_number ?? 0) - (b.round_number ?? 0) || (a.match_number ?? 0) - (b.match_number ?? 0),
    );

    for (const match of sortedMatches) {
      if (match.status !== "COMPLETED" && match.status !== "FF") continue;
      if (!match.team1_id || !match.team2_id) continue;
      const s1 = match.team1_score ?? 0;
      const s2 = match.team2_score ?? 0;
      if (s1 === s2) continue;

      const winnerId = s1 > s2 ? match.team1_id : match.team2_id;
      const loserId = s1 > s2 ? match.team2_id : match.team1_id;

      const advanceWinner = needsSlot(match.next_match_winner_id, winnerId);
      const advanceLoser = needsSlot(match.next_match_loser_id, loserId);
      if (!advanceWinner && !advanceLoser) continue;

      await ScoreService.progressTeams(match, undefined, winnerId, loserId, discordClient, {
        expectedGuildId: activeGuildId,
        manualAdvance: true,
      });
      if (advanceWinner) trackAssigned(match.next_match_winner_id, winnerId);
      if (advanceLoser) trackAssigned(match.next_match_loser_id, loserId);
      advancedCount += 1;
    }

    return res.status(200).json({
      message: "Avancement manuel effectué.",
      advancedCount,
      nextRoundGenerated: false,
    });
  } catch (error: unknown) {
    sendServerError(res, error, "PhaseRouter.advance");
  }
});
