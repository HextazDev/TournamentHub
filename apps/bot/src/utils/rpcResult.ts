import type { z } from "zod";

/**
 * Validation unique, à la frontière Supabase, du résultat d'une RPC ou d'une lecture (#157).
 * Un résultat hors contrat lève une erreur technique (masquée par `sendServerError`) au lieu d'être
 * coulé dans un cast puis rattrapé par des replis silencieux en aval.
 */
export function parseRpcResult<Schema extends z.ZodType>(schema: Schema, data: unknown, rpcName: string): z.output<Schema> {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new Error(`[${rpcName}] Résultat hors contrat : ${parsed.error.issues.map((i) => `${i.path.join(".") || "<root>"} ${i.message}`).join("; ")}`);
  }
  return parsed.data;
}
