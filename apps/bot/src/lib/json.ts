import type { Json } from "./database";

function isPlainObject(value: object): boolean {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isJsonAt(value: unknown, path: string): value is Json {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") {
    if (Number.isFinite(value)) return true;
    throw new TypeError(`Valeur non sérialisable en JSON à ${path} : nombre non fini`);
  }
  if (Array.isArray(value)) {
    value.forEach((item: unknown, index) => {
      const itemPath = `${path}[${index}]`;
      if (item === undefined) throw new TypeError(`Valeur non sérialisable en JSON à ${itemPath} : undefined`);
      isJsonAt(item, itemPath);
    });
    return true;
  }
  if (typeof value === "object" && isPlainObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) isJsonAt(item, `${path}.${key}`);
    }
    return true;
  }
  throw new TypeError(`Valeur non sérialisable en JSON à ${path} : ${typeof value}`);
}

/**
 * #184 : convertit une valeur métier en `Json` (colonne jsonb, argument RPC) en la validant à la frontière,
 * plutôt qu'en la castant. Une valeur non sérialisable (Date, NaN, fonction, undefined dans un tableau…)
 * lève une `TypeError` qui nomme son chemin, au lieu d'être écrite corrompue ou silencieusement omise.
 */
export function toJson(value: unknown): Json {
  if (value !== undefined && isJsonAt(value, "$")) return value;
  throw new TypeError("Valeur non sérialisable en JSON à $ : undefined");
}

/** Objet JSON : forme des colonnes jsonb NOT NULL (`discord_config`, `automation_settings`…). */
export type JsonObject = { [key: string]: Json | undefined };

/** #184 : comme `toJson`, mais exige un objet (ni null, ni tableau, ni scalaire). */
export function toJsonObject(value: unknown): JsonObject {
  const json = toJson(value);
  if (json === null || typeof json !== "object" || Array.isArray(json)) {
    throw new TypeError("Objet JSON attendu à $");
  }
  return json;
}
