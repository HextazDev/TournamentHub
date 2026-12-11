import { z } from "zod";
import { OrganizationMemberRoleSchema, TournamentStaffRoleSchema } from "../domain/access";
import { INVITE_MAX_HOURS, LocaleSchema, OrganizationSlugSchema, PublicContactUrlSchema } from "../domain/constants";
import { DiscordModulesConfigSchema, DiscordSnowflakeSchema } from "../domain/discord";
import { NullableSnowflake } from "../internal/schemas";

export const CreateOrganizationSchema = z.object({
  name: z.string().trim().min(2, "Le nom de l'organisation doit comporter au moins 2 caractères").max(100),
  slug: OrganizationSlugSchema,
  language: LocaleSchema.optional().default("fr"),
  logo_url: z.string().url().optional().nullable(),
  invite_url: z
    .union([PublicContactUrlSchema, z.literal(""), z.null()])
    .optional()
    .transform((v) => (v === undefined ? undefined : v || null)),
});
export type CreateOrganizationInput = z.infer<typeof CreateOrganizationSchema>;

export const UpdateOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  slug: OrganizationSlugSchema.optional(),
  language: LocaleSchema.optional(),
  logo_url: z.string().url().optional().nullable(),
  invite_url: z
    .union([PublicContactUrlSchema, z.literal(""), z.null()])
    .optional()
    .transform((v) => (v === undefined ? undefined : v || null)),
});
export type UpdateOrganizationInput = z.infer<typeof UpdateOrganizationSchema>;

export const UpsertOrganizationMemberSchema = z.object({
  user_id: z.string().trim().min(1),
  role: OrganizationMemberRoleSchema,
});
export type UpsertOrganizationMemberInput = z.infer<typeof UpsertOrganizationMemberSchema>;

export const UpsertTournamentStaffSchema = z.object({
  user_id: z.string().trim().min(1),
  role: TournamentStaffRoleSchema,
});
export type UpsertTournamentStaffInput = z.infer<typeof UpsertTournamentStaffSchema>;

/** Paramètres non secrets par intégration (RFC 5.2) : toute clé inconnue, donc tout secret mal rangé, est refusée (SEC-08). */
export const DiscordIntegrationConfigSchema = z
  .object({
    to_role_id: NullableSnowflake,
    captain_role_id: NullableSnowflake,
    registration_channel_id: NullableSnowflake,
    announcement_channel_id: NullableSnowflake,
    checkin_channel_id: NullableSnowflake,
    modules: DiscordModulesConfigSchema,
  })
  .partial()
  .strict();
export const TwitchIntegrationConfigSchema = z
  .object({ channel_login: z.string().trim().min(1).max(50) })
  .partial()
  .strict();
export const AiIntegrationConfigSchema = z
  .object({ model: z.string().trim().min(1).max(100) })
  .partial()
  .strict();

const IntegrationEnvelope = {
  enabled: z.boolean().optional(),
  secret_payload: z.string().trim().min(1).optional(),
  cleanupExternalResources: z.boolean().optional().default(false),
};

export const UpdateIntegrationSchema = z.discriminatedUnion("provider", [
  z.object({
    ...IntegrationEnvelope,
    provider: z.literal("DISCORD"),
    external_id: DiscordSnowflakeSchema.optional().nullable(),
    config: DiscordIntegrationConfigSchema.optional(),
  }),
  z.object({
    ...IntegrationEnvelope,
    provider: z.literal("TWITCH"),
    external_id: z.string().trim().min(1).optional().nullable(),
    config: TwitchIntegrationConfigSchema.optional(),
  }),
  z.object({
    ...IntegrationEnvelope,
    provider: z.literal("AI"),
    external_id: z.string().trim().min(1).optional().nullable(),
    config: AiIntegrationConfigSchema.optional(),
  }),
]);
export type UpdateIntegrationInput = z.infer<typeof UpdateIntegrationSchema>;

export const TransferOwnershipSchema = z.object({
  new_owner_id: z.string().trim().min(1),
  demote_self: z.boolean().default(false),
});

/** Le slug retapé confirme une suppression irréversible (cascade sur tous les tournois). */
export const DeleteOrganizationSchema = z.object({ confirm_slug: z.string().trim().min(1) });

/** Invitation à l'organisation (sans tournoi) ou au staff d'un tournoi. Jamais ORG_OWNER : la propriété se transfère. */
export const CreateInviteSchema = z
  .object({
    role: z.enum(["ORG_ADMIN", "ORG_TO", "CASTER", "STATISTICIAN", "MEMBER", "TOURNAMENT_TO"]),
    tournament_id: z.string().uuid().optional(),
    expires_in_hours: z.number().int().min(1).max(INVITE_MAX_HOURS).default(72),
  })
  .refine(
    (invite) =>
      invite.tournament_id
        ? ["TOURNAMENT_TO", "CASTER", "STATISTICIAN"].includes(invite.role)
        : invite.role !== "TOURNAMENT_TO",
    "Rôle incompatible avec la portée de l'invitation",
  );

export const AcceptInviteSchema = z.object({ token: z.string().trim().min(32).max(128) });
