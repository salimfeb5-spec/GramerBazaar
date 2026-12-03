import { PrismaAdapter } from "@auth/prisma-adapter";
import { compare } from "bcryptjs";
import NextAuth, { CredentialsSignin, type NextAuthConfig } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import FacebookProvider from "next-auth/providers/facebook";
import GoogleProvider from "next-auth/providers/google";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { logAuthEnvironmentDiagnostics } from "@/lib/auth-environment";
import { verifyEmailToken } from "@/lib/account-tokens";
import { getAuthSecret } from "@/lib/auth-secret";
import { resolveSessionTime, wasSessionRevokedByPasswordReset } from "@/lib/auth-session-time";
import { logSecurityEvent, requestContextFrom, currentRequestContext } from "@/lib/security-audit";
import { checkUserSession, createUserSession, revokeUserSession, SESSION_COOKIE_MAX_AGE_SECONDS, type SessionMethod } from "@/lib/user-sessions";
import { consumeVendorJoinSignInToken } from "@/lib/vendor-join-auth";
import { parseAuthenticationResponse, verifyAuthentication, WebAuthnError } from "@/lib/webauthn";
import { isAdminRole } from "@/lib/admin-roles";

const credentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  rememberMe: z.string().optional()
});

const passkeySchema = z.object({
  challengeId: z.string().min(10).max(64),
  response: z.string().min(10).max(40000),
  rememberMe: z.string().optional()
});

const providerMethods: Record<string, SessionMethod> = {
  credentials: "PASSWORD",
  passkey: "PASSKEY",
  "email-verification": "EMAIL_LINK",
  "vendor-join": "PASSWORD",
  google: "GOOGLE",
  facebook: "FACEBOOK"
};

class InvalidCredentialsError extends CredentialsSignin {
  code = "invalid-credentials";
}

class EmailVerificationRequiredError extends CredentialsSignin {
  code = "email-verification-required";
}

class AccountSuspendedError extends CredentialsSignin {
  code = "account-suspended";
}

class VendorPendingApprovalError extends CredentialsSignin {
  code = "vendor-pending-approval";
}

class AuthenticationUnavailableError extends CredentialsSignin {
  code = "authentication-unavailable";
}

function authConfig(): NextAuthConfig {
  logAuthEnvironmentDiagnostics(process.env);
  const providers: NextAuthConfig["providers"] = [
    CredentialsProvider({
      name: "Email and password",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
        rememberMe: { label: "Remember me", type: "text" }
      },
      async authorize(credentials, request) {
        const parsed = credentialsSchema.safeParse(credentials);
        if (!parsed.success) return null;
        if (!process.env.DATABASE_URL) throw new AuthenticationUnavailableError();
        const context = requestContextFrom(request.headers);

        const user = await prisma.user.findUnique({
          where: { email: parsed.data.email.toLowerCase() },
          include: { vendor: { select: { isApproved: true } } }
        });
        if (!user?.passwordHash || !(await compare(parsed.data.password, user.passwordHash))) {
          await logSecurityEvent("LOGIN_FAILED", { userId: user?.id ?? null, context, detail: `Wrong email or password (${parsed.data.email.toLowerCase().slice(0, 120)})` });
          throw new InvalidCredentialsError();
        }
        if (!user.isActive) {
          await logSecurityEvent("LOGIN_FAILED", { userId: user.id, context, detail: "Account suspended" });
          throw new AccountSuspendedError();
        }
        if (!user.emailVerified) throw new EmailVerificationRequiredError();
        if (user.role === "VENDOR" && !user.vendor?.isApproved) {
          throw new VendorPendingApprovalError();
        }
        return { id: user.id, name: user.name, email: user.email, image: user.image, rememberMe: parsed.data.rememberMe === "true" };
      }
    }),
    CredentialsProvider({
      // Face ID / Touch ID / fingerprint / Windows Hello (WebAuthn passkey). Fallback: email + password.
      id: "passkey",
      name: "Face ID / Fingerprint",
      credentials: {
        challengeId: { label: "Challenge", type: "text" },
        response: { label: "Passkey response", type: "text" },
        rememberMe: { label: "Remember me", type: "text" }
      },
      async authorize(credentials, request) {
        const parsed = passkeySchema.safeParse(credentials);
        if (!parsed.success) return null;
        const context = requestContextFrom(request.headers);
        try {
          const result = await verifyAuthentication(parsed.data.challengeId, parseAuthenticationResponse(JSON.parse(parsed.data.response)));
          const user = await prisma.user.findUnique({ where: { id: result.userId }, include: { vendor: { select: { isApproved: true } } } });
          if (!user) throw new InvalidCredentialsError();
          if (!user.isActive) throw new AccountSuspendedError();
          if (user.passwordHash && !user.emailVerified) throw new EmailVerificationRequiredError();
          if (user.role === "VENDOR" && !user.vendor?.isApproved) throw new VendorPendingApprovalError();
          return { id: user.id, name: user.name, email: user.email, image: user.image, rememberMe: parsed.data.rememberMe === "true" };
        } catch (error) {
          if (error instanceof CredentialsSignin) throw error;
          await logSecurityEvent("LOGIN_PASSKEY_FAILED", { context, detail: error instanceof WebAuthnError || error instanceof Error ? error.message.slice(0, 300) : "Passkey verification failed" });
          throw new InvalidCredentialsError();
        }
      }
    }),
    CredentialsProvider({
      // /vendor/join: signs the new vendor in right after the account (email verified by code) is created.
      // Uses a one-time token from that request, valid 10 minutes. Vendors still awaiting approval can only
      // get a session this way; the normal login keeps rejecting them until an admin approves the shop.
      id: "vendor-join",
      name: "Vendor join",
      credentials: { token: { label: "Sign-in token", type: "text" } },
      async authorize(credentials) {
        if (typeof credentials.token !== "string") return null;
        const user = await consumeVendorJoinSignInToken(credentials.token);
        return user ? { id: user.id, name: user.name, email: user.email, image: user.image } : null;
      }
    }),
    CredentialsProvider({
      id: "email-verification",
      name: "Email verification",
      credentials: { token: { label: "Verification token", type: "text" } },
      async authorize(credentials) {
        if (typeof credentials.token !== "string") return null;
        const user = await verifyEmailToken(credentials.token);
        if (!user || (user.role !== "CUSTOMER" && user.role !== "AFFILIATE")) return null;
        return { id: user.id, name: user.name, email: user.email, image: user.image };
      }
    })
  ];

  const authSecret = getAuthSecret();

  const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (googleClientId && googleClientSecret) {
    providers.push(
      GoogleProvider({
        clientId: googleClientId,
        clientSecret: googleClientSecret
      })
    );
  }

  const facebookClientId = process.env.FACEBOOK_CLIENT_ID?.trim();
  const facebookClientSecret = process.env.FACEBOOK_CLIENT_SECRET?.trim();
  if (facebookClientId && facebookClientSecret) {
    providers.push(
      FacebookProvider({
        clientId: facebookClientId,
        clientSecret: facebookClientSecret
      })
    );
  }

  return {
    adapter: PrismaAdapter(prisma),
    providers,
    secret: authSecret,
    trustHost: process.env.AUTH_TRUST_HOST === "true" || process.env.NODE_ENV === "development",
    // Cookie lifetime = Remember Me maximum (30 days). Each session's real end is its UserSession row:
    // 8 h idle / 24 h max without Remember Me, 30 days with it; revoked rows sign the device out.
    session: { strategy: "jwt", maxAge: SESSION_COOKIE_MAX_AGE_SECONDS },
    pages: { signIn: "/login" },
    events: {
      async signIn({ user }) {
        if (user?.id) await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() }, select: { id: true } }).catch(() => undefined);
      },
      async signOut(message) {
        const token = "token" in message ? message.token : null;
        if (token?.sub && typeof token.sid === "string") {
          await revokeUserSession(token.sub, token.sid, "Signed out");
          await logSecurityEvent("LOGOUT", { userId: token.sub });
        }
      }
    },
    callbacks: {
      async jwt({ token, user, account }) {
        if (user?.id) token.sub = user.id;
        const sessionTime = resolveSessionTime(token, Boolean(user?.id));
        token.authTimeMs = sessionTime.authTimeMs;
        // Server-side session row: Remember Me lifetime and remote sign-out (Settings → Security).
        let sessionRevoked = false;
        if (user?.id) {
          try {
            const method = providerMethods[account?.provider ?? ""] ?? "OTHER";
            token.sid = await createUserSession(user.id, method, user.rememberMe === true, await currentRequestContext());
          } catch (error) {
            console.error("Could not record the sign-in session.", error);
          }
        } else if (token.sub && typeof token.sid === "string") {
          sessionRevoked = (await checkUserSession(token.sid, token.sub)) !== "active";
        }
        if (token.sub) {
          const account = await prisma.user.findUnique({
            where: { id: token.sub },
            select: {
              role: true,
              isActive: true,
              emailVerified: true,
              passwordHash: true,
              name: true,
              email: true,
              image: true,
              createdAt: true,
              passwordChangedAt: true,
              vendor: { select: { name: true } }
            }
          });
          if (account) {
            token.role = account.role;
            const passwordChangedAfterSignIn = wasSessionRevokedByPasswordReset(
              account.passwordChangedAt,
              sessionTime
            );
            token.disabled = !account.isActive || (Boolean(account.passwordHash) && !account.emailVerified) || passwordChangedAfterSignIn || sessionRevoked;
            token.name = account.name;
            token.email = account.email;
            token.picture = account.image;
            token.displayName = isAdminRole(account.role)
              ? account.name ?? "Administrator"
              : account.role === "VENDOR"
                ? account.vendor?.name ?? account.name ?? "Vendor"
                : account.role === "AFFILIATE"
                  ? account.name ?? "Affiliate"
                : account.name ?? "Customer";
            token.memberSince = account.createdAt.toISOString();
          } else {
            token.disabled = true;
          }
        }
        return token;
      },
      async session({ session, token }) {
        if (session.user && token.sub && token.disabled !== true) {
          session.user.id = token.sub;
          session.user.role = typeof token.role === "string" ? token.role : "CUSTOMER";
          session.user.displayName = typeof token.displayName === "string" ? token.displayName : session.user.name ?? "Account";
          session.user.image = typeof token.picture === "string" ? token.picture : null;
          session.user.memberSince = typeof token.memberSince === "string" ? token.memberSince : "";
          session.sessionId = typeof token.sid === "string" ? token.sid : undefined;
        } else if (session.user && token.disabled === true) {
          session.user.id = "";
          session.user.role = "DISABLED";
        }
        return session;
      }
    }
  };
}

export const { handlers, auth, signIn, signOut } = NextAuth(() => authConfig());
