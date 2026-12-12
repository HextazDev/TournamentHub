import type { DefaultSession } from "next-auth";

// Session NextAuth enrichie par les callbacks de `app/api/auth/[...nextauth]/route.ts` :
// l'identifiant Discord de l'utilisateur et son jeton OAuth. Attention : la session est aussi servie au
// navigateur (`/api/auth/session`), le jeton y est donc lisible tant qu'il reste dans le callback `session`.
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
