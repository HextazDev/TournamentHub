import schedule from "node-schedule";
import type { Client, TextChannel } from "discord.js";
import type { Tables } from "../lib/database";
import { supabase } from "../lib/supabase";
import { logger } from "../utils/logger";
import { parseRpcResult } from "../utils/rpcResult";
import { resolveActiveDiscordGuild } from "../utils/tenant";
import { IntegrationBus } from "./IntegrationBus";
import { CheckinDiscordPublisher } from "./CheckinDiscordPublisher";
import {
  PurgeAbsentTeamsResultSchema,
  readTournamentAutomationSettings,
  readTournamentDiscordConfig,
} from "@hub/shared";

/** Colonnes `tournaments` lues pour planifier le check-in (#184 : typées par le schéma généré). */
export type SchedulableTournament = Pick<Tables<"tournaments">, "id"> &
  Partial<Pick<Tables<"tournaments">, "checkin_mode" | "automation_settings" | "checkin_start_at" | "checkin_end_at">>;

export class SchedulerService {
  private static activeJobs: Map<string, schedule.Job> = new Map();
  private static client: Client;

  public static async init(client: Client) {
    this.client = client;
    logger.info("[Scheduler] Initializing SchedulerService...");

    const { data: tournaments, error } = await supabase
      .from("tournaments")
      .select("*")
      .in("status", ["REGISTRATION", "ACTIVE"])
      .gte("checkin_end_at", new Date().toISOString())
      .abortSignal(AbortSignal.timeout(10_000));

    if (error) {
      throw new Error("Failed to load active tournaments", { cause: error });
    }

    if (tournaments && tournaments.length > 0) {
      logger.info(`[Scheduler] Found ${tournaments.length} active tournaments to schedule.`);
      for (const t of tournaments) {
        if (t.checkin_start_at && t.checkin_end_at) {
          await this.scheduleTournament(t);
        }
      }
    }
  }

  public static async scheduleTournament(tournament: SchedulableTournament) {
    this.cancelTournamentJobs(tournament.id);

    const automation = readTournamentAutomationSettings(tournament);

    // CHK-05 / AUTO-03 (#15, #21) : si checkin_mode === "DISABLED", aucun job de check-in et toutes les équipes sont prêtes
    if (automation.checkin_mode === "DISABLED") {
      const { error } = await supabase
        .from("teams")
        .update({ is_checked_in: true })
        .eq("tournament_id", tournament.id)
        .eq("is_checked_in", false);

      if (error) {
        logger.error(`[Scheduler] Failed to auto-checkin teams for tournament ${tournament.id}:`, error);
      } else {
        logger.info(`[Scheduler] Tournament ${tournament.id} has checkin DISABLED, all registered teams marked checked in.`);
      }
      return;
    }

    // AUTO-03 (#21) : en mode REQUIRED_MANUAL, le check-in est entièrement piloté par le TO (aucun cron ni auto-validation).
    if (automation.checkin_mode === "REQUIRED_MANUAL") {
      logger.info(`[Scheduler] Tournament ${tournament.id} has checkin REQUIRED_MANUAL, skipping automated check-in jobs.`);
      return;
    }

    if (!tournament.checkin_start_at || !tournament.checkin_end_at) {
      return;
    }

    const now = new Date();
    const startAt = new Date(tournament.checkin_start_at);
    const endAt = new Date(tournament.checkin_end_at);

    // --- Open Check-in ---
    if (now < startAt) {
      const openJob = schedule.scheduleJob(startAt, async () => {
        await this.handleOpenCheckin(tournament.id);
      });
      this.activeJobs.set(`${tournament.id}_open`, openJob);
    } else if (now >= startAt && now < endAt) {
      // Catch-up: check-in window already started
      // Refresh from DB to get the latest checkin_message_id
      this.catchUpCheckin(tournament.id).catch((err) =>
        logger.error(`[Scheduler] Catch-up failed for ${tournament.id}:`, err)
      );
    }

    // --- Reminders ---
    const diffMs = endAt.getTime() - startAt.getTime();
    const durationMin = Math.floor(diffMs / 60000);

    if (durationMin >= 30) {
      const remind30Time = new Date(endAt.getTime() - 30 * 60000);
      if (now < remind30Time) {
        const remind30Job = schedule.scheduleJob(remind30Time, async () => {
          await this.handleReminders(tournament.id, 30);
        });
        this.activeJobs.set(`${tournament.id}_remind30`, remind30Job);
      }
    }

    if (durationMin >= 10) {
      const remind10Time = new Date(endAt.getTime() - 10 * 60000);
      if (now < remind10Time) {
        const remind10Job = schedule.scheduleJob(remind10Time, async () => {
          await this.handleReminders(tournament.id, 10);
        });
        this.activeJobs.set(`${tournament.id}_remind10`, remind10Job);
      }
    }

    // --- Close Check-in ---
    if (now < endAt) {
      const closeJob = schedule.scheduleJob(endAt, async () => {
        await this.handleCloseCheckin(tournament.id, { purgeAbsent: true });
      });
      this.activeJobs.set(`${tournament.id}_close`, closeJob);
    }

    logger.info(
      `[Scheduler] Programmed check-in jobs for tournament ${tournament.id} (Open: ${startAt.toISOString()}, Close: ${endAt.toISOString()})`,
    );
  }

  public static cancelTournamentJobs(tournamentId: string) {
    const jobKeys = [
      `${tournamentId}_open`,
      `${tournamentId}_remind30`,
      `${tournamentId}_remind10`,
      `${tournamentId}_close`,
    ];
    for (const key of jobKeys) {
      const job = this.activeJobs.get(key);
      if (job) {
        job.cancel();
        this.activeJobs.delete(key);
      }
    }
  }

  public static cancelAllJobs() {
    for (const [key, job] of this.activeJobs.entries()) {
      job.cancel();
      this.activeJobs.delete(key);
    }
    logger.info("[Scheduler] All jobs cancelled.");
  }

  // ============== HANDLERS ==============

  private static async catchUpCheckin(tournamentId: string) {
    const { data: tournament } = await supabase
      .from("tournaments")
      .select("id, organization_id, checkin_message_id, discord_config")
      .eq("id", tournamentId)
      .single();

    if (!tournament) return;
    const discordCfg = readTournamentDiscordConfig(tournament.discord_config);
    if (!discordCfg.modules.announce_checkin) return;
    if (!(await resolveActiveDiscordGuild(tournament.organization_id))) return;

    // Already has a message ID — the embed was published, skip
    if (tournament.checkin_message_id) {
      logger.info(`[Scheduler] Check-in already triggered for ${tournamentId}, resuming reminders and close jobs.`);
      return;
    }

    // No message ID — but maybe the message was sent and the ID wasn't saved (crash before DB write).
    // Check if the bot already sent a recent message in the check-in channel.
    const checkinChannelId = discordCfg.checkin_channel_id;
    if (checkinChannelId) {
      const alreadySent = await this.botAlreadySentCheckinMessage(checkinChannelId, tournamentId);
      if (alreadySent) {
        logger.info(`[Scheduler] Catch-up: bot already sent a check-in message in channel ${checkinChannelId}. Updating DB and skipping.`);
        // Save the message ID so future restarts won't re-trigger
        await supabase
          .from("tournaments")
          .update({ checkin_message_id: alreadySent })
          .eq("id", tournamentId);
        return;
      }
    }

    // No message found — genuinely missed, send it now
    logger.info(`[Scheduler] Catch-up: Starting missed check-in for tournament ${tournamentId} immediately.`);
    await this.handleOpenCheckin(tournamentId);
  }

  private static async botAlreadySentCheckinMessage(channelId: string, _tournamentId: string): Promise<string | null> {
    try {
      const channel = (await this.client.channels.fetch(channelId)) as TextChannel | null;
      if (!channel || !channel.isTextBased()) return null;

      const messages = await channel.messages.fetch({ limit: 10 });
      const botId = this.client.user?.id;
      if (!botId) return null;

      for (const [msgId, msg] of messages) {
        if (msg.author.id !== botId) continue;
        if (!msg.components || msg.components.length === 0) continue;

        for (const row of msg.components) {
          if (!row || !("components" in row)) continue;
          for (const component of row.components) {
            if ("customId" in component && component.customId === "btn_checkin") {
              return msgId;
            }
          }
        }
      }
    } catch (err) {
      logger.warn(`[Scheduler] Failed to check existing messages in channel ${channelId}:`, err);
    }
    return null;
  }

  private static async handleOpenCheckin(tournamentId: string) {
    try {
      logger.info(`[Scheduler] Executing Check-in Open for tournament ${tournamentId}`);

      const { data: tournament } = await supabase
        .from("tournaments")
        .select("id, organization_id")
        .eq("id", tournamentId)
        .single();

      if (!tournament?.organization_id) return;

      await IntegrationBus.emit("onCheckinOpened", {
        organizationId: tournament.organization_id,
        tournamentId,
        ...(this.client ? { discordClient: this.client } : {}),
      });
    } catch (e) {
      logger.error("[Scheduler] Failed opening checkin:", e);
    }
  }

  /** Effet Discord de l'ouverture du check-in, appelé par DiscordIntegrationPlugin.onCheckinOpened (CHK-01). */
  public static publishDiscordCheckinOpen(tournamentId: string, guildId: string, client: Client): Promise<void> {
    return CheckinDiscordPublisher.publishOpen(tournamentId, guildId, client);
  }

  private static async handleReminders(tournamentId: string, minutesLeft: number) {
    if (!this.client) return;
    await this.sendCheckinReminders(tournamentId, minutesLeft, this.client);
  }

  /** Rappels Discord de check-in (J-30 / J-10) : voir CheckinDiscordPublisher.sendReminders. */
  public static sendCheckinReminders(tournamentId: string, minutesLeft: number, client: Client): Promise<void> {
    return CheckinDiscordPublisher.sendReminders(tournamentId, minutesLeft, client);
  }

  public static async handleCloseCheckin(tournamentId: string, options: { purgeAbsent?: boolean } = {}) {
    try {
      logger.info(`[Scheduler] Closing checkin for tournament ${tournamentId}`);

      const { data: latestTournament } = await supabase
        .from("tournaments")
        .select("organization_id, status, checkin_mode, automation_settings")
        .eq("id", tournamentId)
        .single();

      if (!latestTournament?.organization_id) return;

      await IntegrationBus.emit("onCheckinClosed", {
        organizationId: latestTournament.organization_id,
        tournamentId,
        ...(this.client ? { discordClient: this.client } : {}),
      });

      const automation = readTournamentAutomationSettings(latestTournament);
      const shouldPurgeAbsent =
        options.purgeAbsent === true &&
        latestTournament.status === "REGISTRATION" &&
        automation.checkin_mode === "REQUIRED_AUTO";

      if (shouldPurgeAbsent) {
        await this.purgeAbsentTeams(tournamentId);
      }
    } catch (e) {
      logger.error("[Scheduler] Failed closing checkin:", e);
    }
  }

  /**
   * AUTO-03 / LCH-04 (#21, #157) : En mode `REQUIRED_AUTO`, purge atomiquement via RPC SQL les équipes
   * n'ayant pas fait leur check-in (`COALESCE(is_checked_in, false) = false`) et absentes de `phase_teams`,
   * sous verrou `FOR UPDATE` sur le tournoi (statut `REGISTRATION` requis).
   */
  private static async purgeAbsentTeams(tournamentId: string): Promise<void> {
    const { data, error } = await supabase.rpc("purge_absent_teams", {
      p_tournament_id: tournamentId,
    });

    if (error) {
      logger.error(`[Scheduler] Failed purging absent teams via RPC for tournament ${tournamentId}:`, error);
      return;
    }

    const { purged_count: purgedCount, skipped_placed_count: skippedPlacedCount } = parseRpcResult(
      PurgeAbsentTeamsResultSchema,
      data,
      "purge_absent_teams",
    );

    if (skippedPlacedCount > 0) {
      logger.warn(
        `[Scheduler] Skipped purging ${skippedPlacedCount} absent team(s) already placed in phase_teams for tournament ${tournamentId}.`,
      );
    }
    if (purgedCount > 0) {
      logger.info(`[Scheduler] Purged ${purgedCount} absent team(s) after check-in closure for tournament ${tournamentId}.`);
    }
  }

  /** Effet Discord de la fermeture du check-in, appelé par DiscordIntegrationPlugin.onCheckinClosed (CHK-01). */
  public static publishDiscordCheckinClose(tournamentId: string, guildId: string, client: Client): Promise<void> {
    return CheckinDiscordPublisher.publishClose(tournamentId, guildId, client);
  }
}
