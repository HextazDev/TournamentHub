import type { DefaultSession } from "next-auth";

// Session NextAuth enrichie par les callbacks de `app/api/auth/[...nextauth]/route.ts` :
// l'identifiant Discord de l'utilisateur et son jeton OAuth (lu côté serveur uniquement).
declare module "next-auth" {
  interface Session {
    accessToken?: string;
    user?: DefaultSession["user"] & { id?: string };
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    accessToken?: string;
    id?: string;
  }
}
