import { createClient } from "@supabase/supabase-js";
import { botEnvironment } from "../config/runtime";
import type { Database } from "./database";

// Utilisation de la clé Service Role pour le bot (contourne les RLS).
// Client typé par le schéma généré (#184, `make db-types`) : une migration incompatible casse `make lint`.
export const supabase = createClient<Database>(botEnvironment.SUPABASE_URL, botEnvironment.SUPABASE_SERVICE_ROLE_KEY);
