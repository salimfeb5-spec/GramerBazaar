import assert from "node:assert/strict";
import { test } from "node:test";
import bcrypt from "bcryptjs";
import { NextRequest } from "next/server.js";
import { prisma } from "../src/lib/prisma.ts";
import { handlers } from "../src/lib/auth.ts";

test("password login requires verification for customers and administrators", async () => {
  const saved = { ...process.env };
  process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test";
  process.env.AUTH_SECRET = "test-secret-for-isolated-login-tests-only";
  process.env.AUTH_URL = "http://localhost:3000";
  process.env.NEXTAUTH_URL = "http://localhost:3000";
  process.env.AUTH_TRUST_HOST = "true";
  const findUnique = prisma.user.findUnique;
  const passwordHash = await bcrypt.hash("Example12345", 4);
  let role = "CUSTOMER";
  let emailVerified = null;
  prisma.user.findUnique = async () => ({
    id: "test-user", name: "Test", email: "test@example.com", passwordHash,
    role, isActive: true, emailVerified, image: null, createdAt: new Date(), vendor: null
  });
  try {
    async function signIn() {
      const csrf = await handlers.GET(new NextRequest("http://localhost:3000/api/auth/csrf"));
      const { csrfToken } = await csrf.json();
      const cookie = csrf.headers.get("set-cookie").split(";")[0];
      return handlers.POST(new NextRequest("http://localhost:3000/api/auth/callback/credentials", {
        method: "POST",
        headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ csrfToken, email: "test@example.com", password: "Example12345", callbackUrl: "http://localhost:3000/account" })
      }));
    }
    const unverified = await signIn();
    assert.match(unverified.headers.get("location"), /email-verification-required/);
    emailVerified = new Date();
    const customer = await signIn();
    assert.equal(customer.status, 302);
    assert.equal(customer.headers.get("location"), "http://localhost:3000/account");
    assert.match(customer.headers.get("set-cookie"), /authjs\.session-token=/);
    const sessionCookie = customer.headers.getSetCookie().find((value) => value.startsWith("authjs.session-token=")).split(";")[0];
    emailVerified = null;
    const customerSession = await handlers.GET(new NextRequest("http://localhost:3000/api/auth/session", {
      headers: { cookie: sessionCookie }
    }));
    const sessionBody = await customerSession.json();
    assert.equal(sessionBody.user.role, "DISABLED");
    assert.equal(sessionBody.user.id, "");
    role = "ADMIN";
    const adminSession = await handlers.GET(new NextRequest("http://localhost:3000/api/auth/session", {
      headers: { cookie: sessionCookie }
    }));
    assert.equal((await adminSession.json()).user.role, "DISABLED");
    const admin = await signIn();
    assert.match(admin.headers.get("location"), /email-verification-required/);
  } finally {
    prisma.user.findUnique = findUnique;
    for (const key of ["DATABASE_URL", "AUTH_SECRET", "AUTH_URL", "NEXTAUTH_URL", "AUTH_TRUST_HOST"]) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});

test("Google and Facebook remain registered and start OAuth authorization", async () => {
  const keys = ["AUTH_SECRET", "AUTH_URL", "NEXTAUTH_URL", "AUTH_TRUST_HOST", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "FACEBOOK_CLIENT_ID", "FACEBOOK_CLIENT_SECRET"];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    AUTH_SECRET: "test-secret-for-isolated-login-tests-only",
    AUTH_URL: "http://localhost:3000",
    NEXTAUTH_URL: "http://localhost:3000",
    AUTH_TRUST_HOST: "true",
    GOOGLE_CLIENT_ID: "test-google-client",
    GOOGLE_CLIENT_SECRET: "test-google-secret",
    FACEBOOK_CLIENT_ID: "test-facebook-client",
    FACEBOOK_CLIENT_SECRET: "test-facebook-secret"
  });
  try {
    const response = await handlers.GET(new NextRequest("http://localhost:3000/api/auth/providers"));
    const providers = await response.json();
    assert.deepEqual(Object.keys(providers).sort(), ["credentials", "email-verification", "facebook", "google"]);
    for (const [provider, hostname, clientId] of [
      ["google", "accounts.google.com", "test-google-client"],
      ["facebook", "www.facebook.com", "test-facebook-client"]
    ]) {
      const csrf = await handlers.GET(new NextRequest("http://localhost:3000/api/auth/csrf"));
      const { csrfToken } = await csrf.json();
      const cookie = csrf.headers.get("set-cookie").split(";")[0];
      const signIn = await handlers.POST(new NextRequest(`http://localhost:3000/api/auth/signin/${provider}`, {
        method: "POST",
        headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ csrfToken, callbackUrl: "http://localhost:3000/account" })
      }));
      assert.equal(signIn.status, 302);
      const redirect = new URL(signIn.headers.get("location"));
      assert.equal(redirect.hostname, hostname);
      assert.equal(redirect.searchParams.get("client_id"), clientId);
      assert.equal(redirect.searchParams.get("redirect_uri"), `http://localhost:3000/api/auth/callback/${provider}`);
    }
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});
