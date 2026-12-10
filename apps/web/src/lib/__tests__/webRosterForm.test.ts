import { describe, expect, it } from "vitest";
import {
  normalizeTournamentPlayerIdFields,
  resolveTournamentPlayerIdConfig,
  validatePlayerIdentifier,
} from "@hub/shared";
import { t } from "@/i18n";
import {
  buildEditDraftFromTeam,
  buildInitialTeammates,
  countFilledMembers,
  getCurrentRosterCount,
  normalizeTeammates,
  resolvePlayerIdPlaceholder,
  shouldConfirmCheckinInvalidation,
  type CaptainTeamInfo,
} from "../webRosterForm";

describe("webRosterForm (#153 / AUD-ARC-01 / AUD-CLN-01)", () => {
  it("buildInitialTeammates pré-remplit teamSize - 1 en TEAM et [] en FFA", () => {
    expect(buildInitialTeammates("FFA", 4, "init")).toEqual([]);
    expect(buildInitialTeammates("TEAM", null, "init")).toEqual([]);
    expect(buildInitialTeammates("TEAM", 1, "init")).toEqual([]);
    const team4 = buildInitialTeammates("TEAM", 4, "init");
    expect(team4).toHaveLength(3);
    expect(team4.map((m) => m.id)).toEqual(["init-0", "init-1", "init-2"]);
  });

  it("buildEditDraftFromTeam sépare capitaine et coéquipiers et ne conserve persistedId que pour les UUID valides", () => {
    const mateUuid = "11111111-1111-4111-8111-111111111111";
    const team: CaptainTeamInfo = {
      id: "team-1",
      name: "Deep Cut",
      is_checked_in: true,
      members: [
        { id: "00000000-0000-4000-8000-000000000001", ingame_name: "Shiver", friend_code: "SW-1234-5678-9012", is_captain: true },
        { id: mateUuid, ingame_name: "Frye", friend_code: "SW-0000-1111-2222", is_captain: false },
        { id: "member-2", ingame_name: "BigMan", friend_code: "", is_captain: false },
      ],
    };

    const draft = buildEditDraftFromTeam(team);
    expect(draft.captainName).toBe("Shiver");
    expect(draft.captainId).toBe("SW-1234-5678-9012");
    expect(draft.members).toEqual([
      { id: mateUuid, persistedId: mateUuid, ingame_name: "Frye", friend_code: "SW-0000-1111-2222" },
      { id: "member-2", ingame_name: "BigMan", friend_code: "" },
    ]);
  });

  it("normalizeTeammates filtre les lignes vides, vide friend_code en mode NONE et préserve persistedId uniquement sur édition", () => {
    const mateUuid = "11111111-1111-4111-8111-111111111111";
    const drafts = [
      { id: mateUuid, persistedId: mateUuid, ingame_name: "  Frye  ", friend_code: "  Frye#EUW  " },
      { id: "added-1", ingame_name: "   ", friend_code: "   " },
      { id: "added-2", ingame_name: "BigMan", friend_code: "BigMan#EUW" },
    ];

    expect(normalizeTeammates(drafts, { isTeamMode: false, showPlayerIdField: true })).toEqual([]);
    expect(normalizeTeammates(drafts, { isTeamMode: true, showPlayerIdField: false })).toEqual([
      { ingame_name: "Frye", friend_code: "" },
      { ingame_name: "BigMan", friend_code: "" },
    ]);
    expect(normalizeTeammates(drafts, { isTeamMode: true, showPlayerIdField: true, includePersistedId: true })).toEqual([
      { id: mateUuid, ingame_name: "Frye", friend_code: "Frye#EUW" },
      { ingame_name: "BigMan", friend_code: "BigMan#EUW" },
    ]);
  });

  it("getCurrentRosterCount reflète exactement team_members.length sans rustine Math.max(..., 1)", () => {
    expect(getCurrentRosterCount(null)).toBe(0);
    expect(getCurrentRosterCount({ id: "t1", name: "Empty", is_checked_in: false, members: [] })).toBe(0);
    expect(
      getCurrentRosterCount({
        id: "t1",
        name: "Full",
        is_checked_in: true,
        members: [
          { id: "m1", ingame_name: "A", friend_code: "", is_captain: true },
          { id: "m2", ingame_name: "B", friend_code: "", is_captain: false },
        ],
      }),
    ).toBe(2);
  });

  it("countFilledMembers et shouldConfirmCheckinInvalidation respectent les règles CHK-06 / REG-12", () => {
    expect(
      countFilledMembers("Cap", [
        { id: "1", ingame_name: "Mate1", friend_code: "" },
        { id: "2", ingame_name: "   ", friend_code: "" },
      ]),
    ).toBe(2);

    expect(
      shouldConfirmCheckinInvalidation({ isCheckedIn: true, checkinMode: "ENABLED", requiredTeamSize: 4, nextTotal: 3 }),
    ).toBe(true);
    expect(
      shouldConfirmCheckinInvalidation({ isCheckedIn: true, checkinMode: "ENABLED", requiredTeamSize: 4, nextTotal: 4 }),
    ).toBe(false);
    expect(
      shouldConfirmCheckinInvalidation({ isCheckedIn: true, checkinMode: "DISABLED", requiredTeamSize: 4, nextTotal: 2 }),
    ).toBe(false);
    expect(
      shouldConfirmCheckinInvalidation({ isCheckedIn: false, checkinMode: "ENABLED", requiredTeamSize: 4, nextTotal: 2 }),
    ).toBe(false);
  });

  it("resolvePlayerIdPlaceholder génère le libellé adapté FR/EN selon preset, CUSTOM et required", () => {
    const trFr = (key: Parameters<typeof t>[1], vars?: Record<string, string | number>) => t("fr", key, vars);
    expect(resolvePlayerIdPlaceholder("NONE", null, false, trFr)).toBe("");
    expect(resolvePlayerIdPlaceholder("RIOT_ID", null, true, trFr)).toBe("Riot ID (ex: Pseudo#EUW1)");
    expect(resolvePlayerIdPlaceholder("RIOT_ID", null, false, trFr)).toBe("Riot ID (ex: Pseudo#EUW1) (optionnel)");
    expect(resolvePlayerIdPlaceholder("CUSTOM", "BattleTag", true, trFr)).toBe("BattleTag");
    expect(resolvePlayerIdPlaceholder("CUSTOM", "BattleTag", false, trFr)).toBe("BattleTag (optionnel)");
  });
});

describe("@hub/shared player identifier helpers (AUD-SHD-01 / AUD-TST-01)", () => {
  it("validatePlayerIdentifier couvre NONE, SWITCH_FC, presets, PLAYER_ID_REQUIRED et INVALID_PLAYER_ID", () => {
    expect(validatePlayerIdentifier("anything", { type: "NONE", required: true })).toEqual({ ok: true, value: "" });
    expect(validatePlayerIdentifier("", { type: "RIOT_ID", required: true })).toMatchObject({
      ok: false,
      code: "PLAYER_ID_REQUIRED",
    });
    expect(validatePlayerIdentifier("A".repeat(51), { type: "RIOT_ID", required: false })).toMatchObject({
      ok: false,
      code: "INVALID_PLAYER_ID",
    });
    expect(validatePlayerIdentifier("Bad\nTag", { type: "CUSTOM", required: false })).toMatchObject({
      ok: false,
      code: "INVALID_PLAYER_ID",
    });
    expect(validatePlayerIdentifier("sw-1234-5678-9012", { type: "SWITCH_FC", required: true })).toEqual({
      ok: true,
      value: "SW-1234-5678-9012",
    });
    expect(validatePlayerIdentifier("bad-fc", { type: "SWITCH_FC", required: false })).toMatchObject({
      ok: false,
      code: "INVALID_FRIEND_CODE",
    });
  });

  it("resolveTournamentPlayerIdConfig & normalizeTournamentPlayerIdFields appliquent les invariants NONE / CUSTOM", () => {
    expect(resolveTournamentPlayerIdConfig({})).toEqual({ type: "NONE", label: null, required: false });
    expect(
      normalizeTournamentPlayerIdFields({ player_id_type: "NONE", player_id_label: "X", player_id_required: true }),
    ).toEqual({ player_id_type: "NONE", player_id_label: null, player_id_required: false });
    expect(
      normalizeTournamentPlayerIdFields({ player_id_type: "RIOT_ID", player_id_label: "Ignored", player_id_required: true }),
    ).toEqual({ player_id_type: "RIOT_ID", player_id_label: null, player_id_required: true });
    expect(
      normalizeTournamentPlayerIdFields({ player_id_type: "CUSTOM", player_id_label: "  BattleTag  ", player_id_required: false }),
    ).toEqual({ player_id_type: "CUSTOM", player_id_label: "BattleTag", player_id_required: false });
  });
});
