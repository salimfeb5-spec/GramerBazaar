import "next-auth";
import "next-auth/jwt";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      role: string;
      displayName: string;
      memberSince: string;
      image: string | null;
    } & NonNullable<DefaultSession["user"]>;
    /** UserSession id of this device (Settings → Security). */
    sessionId?: string;
  }
  interface User {
    /** "Remember Me" chosen at sign-in (credentials / passkey providers). */
    rememberMe?: boolean;
  }
}

import type { DefaultSession } from "next-auth";

declare module "next-auth/jwt" {
  interface JWT {
    role?: string;
    disabled?: boolean;
    displayName?: string;
    memberSince?: string;
    authTimeMs?: number;
    /** UserSession id (server-side session row). */
    sid?: string;
  }
}
