import { describe, expect, it } from "vitest";
import { t } from "@/i18n";
import {
  buildCreateTournamentFormSchema,
  CUSTOM_GAME_OPTION,
  defaultCompetitiveMetadataValues,
  toCompetitiveMetadataPayload,
} from "../competitiveMetadataForm";

const translateFr = (key: Parameters<typeof t>[1]) => t("fr", key);

describe("competitiveMetadataForm (#20) : validation partagée alignée sur @hub/shared", () => {
  const schema = buildCreateTournamentFormSchema(translateFr);

  it("pré-remplit proprement un jeu connu, un jeu personnalisé et les défauts rétrocompatibles", () => {
    expect(defaultCompetitiveMetadataValues()).toEqual({
      game_preset: "GENERIC",
      custom_game_type: "",
      participation_mode: "TEAM",
      team_size: "",
      platform: "CROSSPLAY",
      match_format_summary: "",
    });

    expect(
      defaultCompetitiveMetadataValues({
        game_type: "Tekken 8",
        participation_mode: "FFA",
        team_size: null,
        platform: "PC",
        match_format_summary: "FT3",
      }),
    ).toEqual({
      game_preset: CUSTOM_GAME_OPTION,
      custom_game_type: "Tekken 8",
      participation_mode: "FFA",
      team_size: "",
      platform: "PC",
      match_format_summary: "FT3",
    });
  });

  it("accepte un nom de 2 caractères (aligné sur CreateTournamentSchema) et rejette < 2 ou > 100", () => {
    const base = { description: "", ...defaultCompetitiveMetadataValues() };
    expect(schema.safeParse({ ...base, name: "OK" }).success).toBe(true);
    expect(schema.safeParse({ ...base, name: "A" }).success).toBe(false);
    expect(schema.safeParse({ ...base, name: "A".repeat(101) }).success).toBe(false);
  });

  it("rejette les caractères de contrôle sur le jeu personnalisé et le résumé de format", () => {
    const base = { name: "Cup", description: "", ...defaultCompetitiveMetadataValues() };
    expect(
      schema.safeParse({
        ...base,
        game_preset: CUSTOM_GAME_OPTION,
        custom_game_type: "Tekken\n8",
      }).success,
    ).toBe(false);

    expect(
      schema.safeParse({
        ...base,
        match_format_summary: "Bo3\tBo5",
      }).success,
    ).toBe(false);
  });

  it("force team_size = null en mode FFA lors de la conversion en payload API", () => {
    expect(
      toCompetitiveMetadataPayload({
        game_preset: CUSTOM_GAME_OPTION,
        custom_game_type: "  Tekken 8  ",
        participation_mode: "FFA",
        team_size: "4",
        platform: "PC",
        match_format_summary: "  FT3  ",
      }),
    ).toEqual({
      game_type: "Tekken 8",
      participation_mode: "FFA",
      team_size: null,
      platform: "PC",
      match_format_summary: "FT3",
    });
  });
});
