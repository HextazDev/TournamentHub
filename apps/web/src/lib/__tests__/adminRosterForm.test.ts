import { describe, expect, it } from "vitest";
import { ADMIN_ROSTER_SLOTS, adminRosterFromMembers, adminRosterPayload, emptyAdminRoster } from "../adminRosterForm";

describe("emptyAdminRoster", () => {
  it("prépare 6 lignes vides dont la première est le capitaine", () => {
    const rows = emptyAdminRoster();
    expect(rows).toHaveLength(ADMIN_ROSTER_SLOTS);
    expect(rows.map((r) => r.is_captain)).toEqual([true, false, false, false, false, false]);
    expect(rows.every((r) => r.ingame_name === "" && r.friend_code === "")).toBe(true);
  });

  it("retourne des lignes indépendantes à chaque appel", () => {
    const a = emptyAdminRoster();
    const b = emptyAdminRoster();
    expect(a[0]).not.toBe(b[0]);
  });
});

describe("adminRosterFromMembers", () => {
  it("place le capitaine en première ligne et complète jusqu'à 6 lignes", () => {
    const rows = adminRosterFromMembers([
      { id: "m2", ingame_name: "Bob", friend_code: "SW-2", is_captain: false, user_id: null },
      { id: "m1", ingame_name: "Alice", friend_code: "SW-1", is_captain: true, user_id: "u1" },
    ]);
    expect(rows).toHaveLength(ADMIN_ROSTER_SLOTS);
    expect(rows[0]).toMatchObject({ id: "m1", ingame_name: "Alice", is_captain: true, user_id: "u1" });
    expect(rows[1]).toMatchObject({ id: "m2", ingame_name: "Bob", is_captain: false });
    expect(rows[2]).toMatchObject({ ingame_name: "", is_captain: false });
  });

  it("désigne la première ligne capitaine même si aucun membre ne l'est (roster incohérent)", () => {
    const rows = adminRosterFromMembers([
      { id: "a", ingame_name: "A", friend_code: "", is_captain: false, user_id: null },
      { id: "b", ingame_name: "B", friend_code: "", is_captain: null, user_id: null },
    ]);
    expect(rows.map((r) => r.is_captain)).toEqual([true, false, false, false, false, false]);
  });

  it("tronque un roster de plus de 6 membres", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ id: `m${i}`, ingame_name: `P${i}`, friend_code: "", is_captain: i === 0, user_id: null }));
    expect(adminRosterFromMembers(many)).toHaveLength(ADMIN_ROSTER_SLOTS);
  });
});

describe("adminRosterPayload", () => {
  it("ne garde que le capitaine et les lignes remplies, valeurs rognées", () => {
    const rows = emptyAdminRoster();
    rows[2] = { ...rows[2]!, ingame_name: "  Carol ", friend_code: " SW-3 " };
    expect(adminRosterPayload(rows, null)).toEqual([
      { user_id: null, ingame_name: "", friend_code: "", is_captain: true },
      { user_id: null, ingame_name: "Carol", friend_code: "SW-3", is_captain: false },
    ]);
  });

  it("rattache le compte Discord choisi au seul capitaine", () => {
    const rows = emptyAdminRoster();
    rows[1] = { ...rows[1]!, ingame_name: "Dan" };
    const payload = adminRosterPayload(rows, "123456789012345678");
    expect(payload.map((m) => m.user_id)).toEqual(["123456789012345678", null]);
  });
});
