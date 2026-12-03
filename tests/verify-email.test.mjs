import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { NextRequest } from "next/server.js";
import { prisma } from "../src/lib/prisma.ts";
import { hashAccountToken } from "../src/lib/account-tokens.ts";
import { handlers } from "../src/lib/auth.ts";

test("verification token signs in a customer once and rejects invalid, expired or mismatched tokens", async () => {
  const keys = ["DATABASE_URL", "AUTH_SECRET", "AUTH_URL", "NEXTAUTH_URL", "AUTH_TRUST_HOST"];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    DATABASE_URL: "postgresql://test:test@localhost:5432/test",
    AUTH_SECRET: "test-secret-for-isolated-login-tests-only",
    AUTH_URL: "http://localhost:3000",
    NEXTAUTH_URL: "http://localhost:3000",
    AUTH_TRUST_HOST: "true"
  });
  const originalTransaction = prisma.$transaction;
  const originalFind = prisma.user.findUnique;
  const token = randomBytes(32).toString("base64url");
  let stored = { id: "token-id", userId: "test-user", purpose: "EMAIL_VERIFICATION", pendingEmail: "test@example.com", expiresAt: new Date(Date.now() + 60000) };
  const user = { id: "test-user", name: "Test", email: "test@example.com", image: null, role: "CUSTOMER", isActive: true, emailVerified: null, passwordHash: "hash", createdAt: new Date(), vendor: null };
  prisma.user.findUnique = async () => user;
  prisma.$transaction = async (fn) => fn({
    accountToken: {
      findUnique: async ({ where }) => stored && where.tokenHash === hashAccountToken(token) ? stored : null,
      deleteMany: async () => { if (!stored) return { count: 0 }; stored = null; return { count: 1 }; }
    },
    user: {
      findUnique: async () => user,
      update: async ({ data }) => { user.emailVerified = data.emailVerified; return user; }
    }
  });
  try {
    async function redeem(value) {
      const csrf = await handlers.GET(new NextRequest("http://localhost:3000/api/auth/csrf"));
      const { csrfToken } = await csrf.json();
      const cookie = csrf.headers.getSetCookie().find((value) => value.startsWith("authjs.csrf-token=")).split(";")[0];
      return handlers.POST(new NextRequest("http://localhost:3000/api/auth/callback/email-verification", {
        method: "POST",
        headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ csrfToken, token: value, callbackUrl: "http://localhost:3000/account?verified=1" })
      }));
    }
    const mismatch = { ...stored, pendingEmail: "other@example.com" };
    const original = stored;
    stored = mismatch;
    assert.match((await redeem(token)).headers.get("location"), /CredentialsSignin/);
    stored = { ...original, expiresAt: new Date(Date.now() - 1000) };
    assert.match((await redeem(token)).headers.get("location"), /CredentialsSignin/);
    stored = { ...original, purpose: "PASSWORD_RESET" };
    assert.match((await redeem(token)).headers.get("location"), /CredentialsSignin/);
    stored = original;
    user.isActive = false;
    assert.match((await redeem(token)).headers.get("location"), /CredentialsSignin/);
    user.isActive = true;
    assert.match((await redeem("invalid")).headers.get("location"), /CredentialsSignin/);
    const verified = await redeem(token);
    assert.equal(verified.headers.get("location"), "http://localhost:3000/account?verified=1");
    assert.ok(user.emailVerified instanceof Date);
    const sessionCookie = verified.headers.getSetCookie().find((value) => value.startsWith("authjs.session-token=")).split(";")[0];
    const session = await handlers.GET(new NextRequest("http://localhost:3000/api/auth/session", { headers: { cookie: sessionCookie } }));
    assert.equal((await session.json()).user.id, user.id);
    assert.match((await redeem(token)).headers.get("location"), /CredentialsSignin/);
  } finally {
    prisma.$transaction = originalTransaction;
    prisma.user.findUnique = originalFind;
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});
