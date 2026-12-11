import { z } from "zod";
import {
  PLAYER_IDENTIFIER_MAX_LENGTH,
  TEAM_MEMBERS_MAX,
  TEAM_NAME_MAX_LENGTH,
  TEAM_SIZE_MIN,
  WEB_TEAM_MEMBERS_MAX,
  type ParticipationMode,
} from "../domain/constants";
import { DiscordSnowflakeSchema } from "../domain/discord";
import { CONTROL_CHAR_REGEX } from "../internal/helpers";

export interface Team {
  id: string;
  tournament_id: string;
  name: string;
  captain_discord_id: string;
  is_checked_in: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * CHK-06 (#20) : Retourne la taille minimale requise au check-in, ou `null` si aucun minimum ne s'applique
 * (mode `FFA` ou `team_size` non défini). Source unique pour éviter la duplication des gardes côté bot.
 */
export function getRequiredTeamSize(
  tournament: { participation_mode?: ParticipationMode | null; team_size?: number | null },
): number | null {
  if (tournament.participation_mode === "FFA") return null;
  return typeof tournament.team_size === "number" && tournament.team_size >= TEAM_SIZE_MIN ? tournament.team_size : null;
}

/**
 * CHK-06 (#20) : Vérifie si le roster d'une équipe atteint le minimum requis pour le check-in.
 * En mode FFA ou sans `team_size` défini, aucun minimum n'est imposé ; les remplaçants au-delà restent autorisés.
 */
export function checkRosterMinimum(
  tournament: { participation_mode?: ParticipationMode | null; team_size?: number | null },
  memberCount: number,
): { ok: true } | { ok: false; required: number; current: number } {
  const required = getRequiredTeamSize(tournament);
  if (required === null) return { ok: true };
  if (memberCount < required) {
    return { ok: false, required, current: memberCount };
  }
  return { ok: true };
}

const SafeTeamNameSchema = z
  .string()
  .trim()
  .min(1, "Le nom de l'équipe est obligatoire")
  .max(TEAM_NAME_MAX_LENGTH, `Le nom de l'équipe ne peut pas dépasser ${TEAM_NAME_MAX_LENGTH} caractères`)
  .refine((value) => !CONTROL_CHAR_REGEX.test(value), "Le nom de l'équipe contient des caractères invalides");

const SafeIngameNameSchema = z
  .string()
  .trim()
  .min(1, "Le pseudo en jeu est obligatoire")
  .max(50, "Le pseudo en jeu ne peut pas dépasser 50 caractères")
  .refine((value) => !CONTROL_CHAR_REGEX.test(value), "Le pseudo en jeu contient des caractères invalides");

const OptionalPlayerIdentifierSchema = z
  .string()
  .trim()
  .max(PLAYER_IDENTIFIER_MAX_LENGTH, `L'identifiant joueur ne peut pas dépasser ${PLAYER_IDENTIFIER_MAX_LENGTH} caractères`)
  .refine((value) => !CONTROL_CHAR_REGEX.test(value), "L'identifiant joueur contient des caractères invalides")
  .default("");

const WebRosterMemberSchema = z.object({
  ingame_name: SafeIngameNameSchema,
  friend_code: OptionalPlayerIdentifierSchema,
});

const WebUpdateRosterMemberSchema = WebRosterMemberSchema.extend({
  /** Identifiant existant du coéquipier (utilisé uniquement pour préserver son user_id Discord côté serveur, AUD-DAT-02). */
  id: z.string().uuid().optional(),
});

/** Inscription autonome d'une équipe ou d'un participant FFA depuis le portail Web (INT-02 / REG-11 / REG-12). */
export const WebRegisterTeamSchema = z.object({
  /** Jeton du lien de partage : donne accès à l'inscription d'un tournoi privé (RFC, décision 3). */
  invite_token: z.string().trim().min(32).max(128).optional(),
  name: SafeTeamNameSchema.optional(),
  captain_ingame_name: SafeIngameNameSchema,
  captain_friend_code: OptionalPlayerIdentifierSchema,
  members: z.array(WebRosterMemberSchema).max(WEB_TEAM_MEMBERS_MAX).default([]),
});
export type WebRegisterTeamInput = z.infer<typeof WebRegisterTeamSchema>;

/** Édition autonome du roster par le capitaine (ou participant FFA) avant le lancement du tournoi (REG-12). */
export const WebUpdateRosterSchema = z.object({
  captain_ingame_name: SafeIngameNameSchema,
  captain_friend_code: OptionalPlayerIdentifierSchema,
  members: z.array(WebUpdateRosterMemberSchema).max(WEB_TEAM_MEMBERS_MAX).default([]),
  confirm_checkin_invalidation: z.boolean().optional().default(false),
});
export type WebUpdateRosterInput = z.infer<typeof WebUpdateRosterSchema>;

export const CreateTeamMemberSchema = z.object({
  user_id: DiscordSnowflakeSchema.nullable().default(null),
  ingame_name: z.string().trim().max(50),
  friend_code: z.string().trim().max(PLAYER_IDENTIFIER_MAX_LENGTH),
  is_captain: z.boolean().default(false),
});

/**
 * Corps de `POST /api/teams` (ajout manuel d'une équipe par un TO, REG-09).
 * `is_checked_in` absent ➜ le bot applique la règle par défaut selon l'état du tournoi.
 */
export const CreateTeamSchema = z.object({
  tournament_id: z.string().uuid(),
  name: z.string().trim().min(1, "Le nom de l'équipe est obligatoire").max(TEAM_NAME_MAX_LENGTH),
  captain_discord_id: DiscordSnowflakeSchema,
  is_checked_in: z.boolean().optional(),
  members: z.array(CreateTeamMemberSchema).max(TEAM_MEMBERS_MAX).default([]),
});
export type CreateTeamInput = z.infer<typeof CreateTeamSchema>;

/**
 * Corps de `PUT /api/teams/:id` (modification d'une équipe par un TO, REG-10).
 * `captain_discord_id` absent ➜ inchangé (jamais `null` : colonne NOT NULL) ;
 * `members` absent ou vide ➜ roster inchangé, sinon il est remplacé en entier.
 */
export const UpdateTeamSchema = z.object({
  name: CreateTeamSchema.shape.name,
  captain_discord_id: DiscordSnowflakeSchema.optional(),
  members: z.array(CreateTeamMemberSchema).max(TEAM_MEMBERS_MAX).optional(),
});
export type UpdateTeamInput = z.infer<typeof UpdateTeamSchema>;

/**
 * Corps de `POST /api/teams/generate-fake` (back-office de test, REG-07). Un `count` au-delà de
 * `MAX_FAKE_TEAMS` reste accepté : la route le plafonne. Les clés inconnues (`guildId`) sont retirées.
 */
export const GenerateFakeTeamsSchema = z.object({
  tournament_id: z.string().uuid(),
  count: z.number().int().positive(),
});
export type GenerateFakeTeamsInput = z.infer<typeof GenerateFakeTeamsSchema>;
