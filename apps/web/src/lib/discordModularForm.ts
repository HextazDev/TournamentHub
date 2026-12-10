import {
  DISCORD_TEMPLATE_KEYS,
  DISCORD_TEMPLATE_MAX_LENGTH,
  DiscordRegistrationModalModeSchema,
  renderAnnouncementTemplate,
  type DiscordModuleKey,
  type DiscordRegistrationModalMode,
  type DiscordTemplateKey,
} from "@hub/shared";
import type { TranslationKey } from "@/i18n/types";

export interface DiscordTemplateSpec {
  key: DiscordTemplateKey;
  moduleKey: DiscordModuleKey;
  labelKey: TranslationKey;
  variables: readonly string[];
}

export const DISCORD_TEMPLATE_SPECS: readonly DiscordTemplateSpec[] = [
  {
    key: "registration_open",
    moduleKey: "announce_registration_open",
    labelKey: "adminSettingsPage.template_registration_open",
    variables: ["{tournamentName}", "{description}", "{url}"],
  },
  {
    key: "team_registered",
    moduleKey: "announce_team_registered",
    labelKey: "adminSettingsPage.template_team_registered",
    variables: ["{tournamentName}", "{teamName}", "{roster}", "{teamCount}"],
  },
  {
    key: "checkin",
    moduleKey: "announce_checkin",
    labelKey: "adminSettingsPage.template_checkin",
    variables: ["{tournamentName}", "{checkinEnd}", "{url}"],
  },
  {
    key: "match_result",
    moduleKey: "announce_match_results",
    labelKey: "adminSettingsPage.template_match_result",
    variables: ["{tournamentName}", "{phaseName}", "{team1}", "{team2}", "{score1}", "{score2}", "{winner}"],
  },
  {
    key: "tournament_end",
    moduleKey: "announce_tournament_end",
    labelKey: "adminSettingsPage.template_tournament_end",
    variables: ["{tournamentName}", "{winner}", "{podium}", "{url}"],
  },
];

export type DiscordTemplatesFormState = Record<DiscordTemplateKey, string>;

function computeAppendedValue(currentValue: string, variable: string): string {
  const needsSpace =
    currentValue.length > 0 && !currentValue.endsWith(" ") && !currentValue.endsWith("\n");
  return `${currentValue}${needsSpace ? " " : ""}${variable}`;
}

/** Indique si l'insertion d'une pilule de variable reste sous la limite `DISCORD_TEMPLATE_MAX_LENGTH`. */
export function canAppendTemplateVariable(
  currentValue: string,
  variable: string,
  maxLength: number = DISCORD_TEMPLATE_MAX_LENGTH,
): boolean {
  return computeAppendedValue(currentValue, variable).length <= maxLength;
}

/** Insère une variable dans un template uniquement si le résultat reste dans la limite maximale. */
export function appendTemplateVariable(
  currentValue: string,
  variable: string,
  maxLength: number = DISCORD_TEMPLATE_MAX_LENGTH,
): string {
  const next = computeAppendedValue(currentValue, variable);
  return next.length <= maxLength ? next : currentValue;
}

/** Vérifie tous les templates (y compris ceux dont le module est masqué) avant soumission HTTP. */
export function findOversizedTemplateKeys(
  templates: DiscordTemplatesFormState,
  maxLength: number = DISCORD_TEMPLATE_MAX_LENGTH,
): DiscordTemplateKey[] {
  return DISCORD_TEMPLATE_KEYS.filter((key) => templates[key].trim().length > maxLength);
}

/** Valide la valeur d'un `<select>` de mode de modale Discord sans cast non vérifié. */
export function parseDiscordModalModeValue(raw: string): DiscordRegistrationModalMode | null {
  const parsed = DiscordRegistrationModalModeSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Construit l'aperçu en direct d'un template (vide ➜ repli i18n par défaut). */
export function buildTemplatePreview(
  template: string,
  sampleVars: Readonly<Record<string, string | number>>,
): string {
  if (!template.trim()) return "";
  return renderAnnouncementTemplate(template, sampleVars);
}
