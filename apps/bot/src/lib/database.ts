import type { Database as GeneratedDatabase } from "./database.types";

// #184 : `supabase gen types` ne sait pas qu'un argument de fonction SQL accepte NULL (il le type `string`).
// Les arguments réellement nullables sont redéclarés ici, à partir du type généré, plutôt que castés à l'appel.
// Après `make db-types`, `make lint` échoue si une fonction ou un argument redéclaré disparaît du schéma.

type GeneratedPublic = GeneratedDatabase["public"];
type GeneratedFunctions = GeneratedPublic["Functions"];

type WithNullableArgs<
  Name extends keyof GeneratedFunctions,
  Keys extends keyof GeneratedFunctions[Name]["Args"],
> = Omit<GeneratedFunctions[Name], "Args"> & {
  Args: Omit<GeneratedFunctions[Name]["Args"], Keys> & {
    [K in Keys]: GeneratedFunctions[Name]["Args"][K] | null;
  };
};

type Functions = Omit<GeneratedFunctions, "create_organization_with_owner"> & {
  // SEC-06 : logo et lien d'invitation facultatifs à la création d'une organisation.
  create_organization_with_owner: WithNullableArgs<"create_organization_with_owner", "p_logo_url" | "p_invite_url">;
};

export type Database = Omit<GeneratedDatabase, "public"> & {
  public: Omit<GeneratedPublic, "Functions"> & { Functions: Functions };
};

export type { Json, Tables, TablesInsert, TablesUpdate, Enums } from "./database.types";
