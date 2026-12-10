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
      player_id_type: "NONE",
      player_id_label: "",
      player_id_required: false,
    });

    expect(
      defaultCompetitiveMetadataValues({
        game_type: "Tekken 8",
        participation_mode: "FFA",
        team_size: null,
        platform: "PC",
        match_format_summary: "FT3",
        player_id_type: "CUSTOM",
        player_id_label: "Tekken ID",
        player_id_required: true,
      }),
    ).toEqual({
      game_preset: CUSTOM_GAME_OPTION,
      custom_game_type: "Tekken 8",
      participation_mode: "FFA",
      team_size: "",
      platform: "PC",
      match_format_summary: "FT3",
      player_id_type: "CUSTOM",
      player_id_label: "Tekken ID",
      player_id_required: true,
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

  it("valide le libellé personnalisé d'identifiant joueur uniquement en mode CUSTOM", () => {
    const base = { name: "Cup", description: "", ...defaultCompetitiveMetadataValues() };
    expect(
      schema.safeParse({
        ...base,
        player_id_type: "CUSTOM",
        player_id_label: "   ",
      }).success,
    ).toBe(false);
    expect(
      schema.safeParse({
        ...base,
        player_id_type: "CUSTOM",
        player_id_label: "Battle\nTag",
      }).success,
    ).toBe(false);
    expect(
      schema.safeParse({
        ...base,
        player_id_type: "CUSTOM",
        player_id_label: "BattleTag",
        player_id_required: true,
      }).success,
    ).toBe(true);
  });

  it("force team_size = null en mode FFA et normalise player_id_* lors de la conversion en payload API", () => {
    expect(
      toCompetitiveMetadataPayload({
        game_preset: CUSTOM_GAME_OPTION,
        custom_game_type: "  Tekken 8  ",
        participation_mode: "FFA",
        team_size: "4",
        platform: "PC",
        match_format_summary: "  FT3  ",
        player_id_type: "NONE",
        player_id_label: "Ignored",
        player_id_required: true,
      }),
    ).toEqual({
      game_type: "Tekken 8",
      participation_mode: "FFA",
      team_size: null,
      platform: "PC",
      match_format_summary: "FT3",
      player_id_type: "NONE",
      player_id_label: null,
      player_id_required: false,
    });
  });
});
