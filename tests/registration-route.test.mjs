import assert from "node:assert/strict";
import { test } from "node:test";
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/prisma.ts";
import { POST } from "../src/app/api/register/route.ts";
import { readVerificationWaitProof, verificationWaitCookie } from "../src/lib/verification-wait.ts";

test("registration creates an unverified customer when email is unconfigured", async () => {
  const saved = { database: process.env.DATABASE_URL, smtp: process.env.SMTP_HOST, authUrl: process.env.NEXTAUTH_URL, secret: process.env.AUTH_SECRET };
  delete process.env.DATABASE_URL;
  delete process.env.SMTP_HOST;
  process.env.NEXTAUTH_URL = "http://localhost:3000";
  process.env.AUTH_SECRET = "test-secret-for-registration";
  let created;
  const findUnique = prisma.user.findUnique;
  const create = prisma.user.create;
  prisma.user.findUnique = async () => null;
  prisma.user.create = async ({ data }) => {
    created = data;
    return { id: "test-user", ...data };
  };
  try {
    const response = await POST(new Request("http://localhost:3000/api/register", {
      method: "POST",
      headers: { origin: "http://localhost:3000", "content-type": "application/json" },
      body: JSON.stringify({ name: "Test User", email: "Test@example.com", password: "Example12345", confirmPassword: "Example12345" })
    }));
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { created: true, verificationEmailSent: false });
    assert.equal(created.email, "test@example.com");
    assert.equal(created.emailVerified, undefined);
    assert.equal(await bcrypt.compare("Example12345", created.passwordHash), true);
    const cookie = response.cookies.get(verificationWaitCookie);
    assert.ok(cookie?.httpOnly);
    assert.equal(readVerificationWaitProof(cookie.value), "test-user");
  } finally {
    prisma.user.findUnique = findUnique;
    prisma.user.create = create;
    for (const [key, value] of Object.entries({ DATABASE_URL: saved.database, SMTP_HOST: saved.smtp, NEXTAUTH_URL: saved.authUrl, AUTH_SECRET: saved.secret })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
