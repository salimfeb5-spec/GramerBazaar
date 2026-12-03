import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server.js";
import { prisma } from "../src/lib/prisma.ts";
import { createVerificationWaitProof, readVerificationWaitProof, verificationWaitCookie } from "../src/lib/verification-wait.ts";
import { GET } from "../src/app/api/auth/verification-status/route.ts";

test("verification waiting proof detects tampering and expires", () => {
  const saved = process.env.AUTH_SECRET;
  const now = Date.now;
  process.env.AUTH_SECRET = "test-secret-for-verification-status";
  try {
    const proof = createVerificationWaitProof("test-user");
    assert.equal(readVerificationWaitProof(proof), "test-user");
    assert.equal(readVerificationWaitProof(proof + "x"), null);
    assert.equal(readVerificationWaitProof(undefined), null);
    Date.now = () => now() + 25 * 60 * 60 * 1000;
    assert.equal(readVerificationWaitProof(proof), null);
  } finally {
    Date.now = now;
    if (saved === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = saved;
  }
});

test("verification status requires a proof and tracks the matching account", async () => {
  const savedSecret = process.env.AUTH_SECRET;
  const savedDatabase = process.env.DATABASE_URL;
  const findUnique = prisma.user.findUnique;
  process.env.AUTH_SECRET = "test-secret-for-verification-status";
  delete process.env.DATABASE_URL;
  let verified = false;
  let lookups = 0;
  prisma.user.findUnique = async ({ where }) => {
    lookups++;
    assert.equal(where.id, "test-user");
    return { email: "test@example.com", emailVerified: verified ? new Date() : null, isActive: true };
  };
  try {
    const missing = await GET(new NextRequest("http://localhost:3000/api/auth/verification-status"));
    assert.equal(missing.status, 401);
    assert.equal(lookups, 0);
    const proof = createVerificationWaitProof("test-user");
    const request = () => new NextRequest("http://localhost:3000/api/auth/verification-status", {
      headers: { cookie: `${verificationWaitCookie}=${proof}` }
    });
    const waiting = await GET(request());
    assert.equal(waiting.headers.get("cache-control"), "no-store");
    assert.deepEqual(await waiting.json(), { email: "test@example.com", verified: false });
    verified = true;
    const finished = await GET(request());
    assert.deepEqual(await finished.json(), { email: "test@example.com", verified: true });
  } finally {
    prisma.user.findUnique = findUnique;
    if (savedSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = savedSecret;
    if (savedDatabase === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = savedDatabase;
  }
});
