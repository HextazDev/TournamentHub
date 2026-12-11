import { describe, expect, it } from "vitest";
import { toJson, toJsonObject } from "../lib/json";

// #184 : les colonnes jsonb et arguments RPC sont typés `Json` par le schéma généré.
// `toJson` valide à la frontière au lieu de caster.
describe("toJson", () => {
  it("accepte un objet JSON imbriqué et le renvoie tel quel", () => {
    const value = { a: "x", b: 1, c: true, d: null, e: [1, "2", { f: false }], g: { h: [] } };
    expect(toJson(value)).toBe(value);
  });

  it("ignore une clé d'objet `undefined` (omise par JSON.stringify, comme PostgREST)", () => {
    expect(toJson({ a: undefined, b: 1 })).toEqual({ a: undefined, b: 1 });
  });

  it("refuse une valeur non sérialisable plutôt que de l'écrire corrompue", () => {
    expect(() => toJson({ when: new Date() })).toThrow(TypeError);
    expect(() => toJson({ n: Number.NaN })).toThrow(TypeError);
    expect(() => toJson({ n: Number.POSITIVE_INFINITY })).toThrow(TypeError);
    expect(() => toJson([undefined])).toThrow(TypeError);
    expect(() => toJson({ f: () => 1 })).toThrow(TypeError);
    expect(() => toJson({ big: 1n })).toThrow(TypeError);
    expect(() => toJson(undefined)).toThrow(TypeError);
  });

  it("nomme le chemin de la valeur refusée", () => {
    expect(() => toJson({ modules: { list: [1, new Map()] } })).toThrow(/modules\.list\[1\]/);
  });
});

describe("toJsonObject", () => {
  it("accepte un objet JSON (colonnes jsonb NOT NULL : discord_config, automation_settings)", () => {
    const value = { checkin_mode: "DISABLED", modules: { registration: true } };
    expect(toJsonObject(value)).toBe(value);
  });

  it("refuse null, un tableau ou une valeur scalaire, qui violeraient la forme objet attendue", () => {
    expect(() => toJsonObject(null)).toThrow(TypeError);
    expect(() => toJsonObject([])).toThrow(TypeError);
    expect(() => toJsonObject("x")).toThrow(TypeError);
  });

  it("refuse un objet contenant une valeur non sérialisable", () => {
    expect(() => toJsonObject({ at: new Date() })).toThrow(/\$\.at/);
  });
});
