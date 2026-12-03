import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { compare, hash } from "bcryptjs";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

test("password reset rejects expired and reused tokens and updates the password once", async () => {
  const previousDatabaseUrl = process.env.DATABASE_URL;
  const previousAuthUrl = process.env.NEXTAUTH_URL;
  const database = new PGlite();
  const server = new PGLiteSocketServer({ db: database, port: 0, host: "127.0.0.1" });
  let prisma: typeof import("@/lib/prisma")["prisma"] | undefined;

  try {
    await server.start();
    const port = Number(server.getServerConn().split(":").at(-1));
    process.env.DATABASE_URL = `postgresql://postgres:postgres@127.0.0.1:${port}/test?schema=public&pgbouncer=true&sslmode=disable`;
    process.env.NEXTAUTH_URL = `http://127.0.0.1:${port}`;
    await database.exec(`
      CREATE TYPE "AccountTokenPurpose" AS ENUM ('EMAIL_VERIFICATION', 'PASSWORD_RESET', 'EMAIL_CHANGE');
      CREATE TABLE "User" (
        "id" TEXT PRIMARY KEY,
        "passwordHash" TEXT,
        "passwordChangedAt" TIMESTAMP(3),
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE "AccountToken" (
        "id" TEXT PRIMARY KEY,
        "userId" TEXT NOT NULL,
        "tokenHash" TEXT NOT NULL UNIQUE,
        "purpose" "AccountTokenPurpose" NOT NULL,
        "expiresAt" TIMESTAMP(3) NOT NULL,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "pendingEmail" TEXT
      );
      CREATE TABLE "RateLimitBucket" (
        "key" TEXT PRIMARY KEY,
        "hits" INTEGER NOT NULL DEFAULT 0,
        "resetAt" TIMESTAMP(3) NOT NULL
      );
    `);

    const route = await import("@/app/api/auth/reset-password/route");
    ({ prisma } = await import("@/lib/prisma"));
    const oldPasswordHash = await hash("OldPassword123!", 4);
    await database.query('INSERT INTO "User" ("id", "passwordHash") VALUES ($1, $2), ($3, $2)', [
      "customer-1",
      oldPasswordHash,
      "vendor-user-1"
    ]);

    const expiredToken = "e".repeat(32);
    const validToken = "v".repeat(32);
    const vendorToken = "w".repeat(32);
    const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
    await database.query(
      'INSERT INTO "AccountToken" ("id", "userId", "tokenHash", "purpose", "expiresAt") VALUES ($1, $2, $3, $4, $5)',
      ["expired-token", "customer-1", tokenHash(expiredToken), "PASSWORD_RESET", new Date(Date.now() - 1000)]
    );
    await database.query(
      'INSERT INTO "AccountToken" ("id", "userId", "tokenHash", "purpose", "expiresAt") VALUES ($1, $2, $3, $4, $5)',
      ["valid-token", "customer-1", tokenHash(validToken), "PASSWORD_RESET", new Date(Date.now() + 60_000)]
    );
    await database.query(
      'INSERT INTO "AccountToken" ("id", "userId", "tokenHash", "purpose", "expiresAt") VALUES ($1, $2, $3, $4, $5)',
      ["verification-token", "customer-1", tokenHash("x".repeat(32)), "EMAIL_VERIFICATION", new Date(Date.now() + 60_000)]
    );
    await database.query(
      'INSERT INTO "AccountToken" ("id", "userId", "tokenHash", "purpose", "expiresAt") VALUES ($1, $2, $3, $4, $5)',
      ["vendor-valid-token", "vendor-user-1", tokenHash(vendorToken), "PASSWORD_RESET", new Date(Date.now() + 60_000)]
    );

    const postReset = (token: string) => route.POST(new Request(`${process.env.NEXTAUTH_URL}/api/auth/reset-password`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: process.env.NEXTAUTH_URL! },
      body: JSON.stringify({ token, password: "NewPassword456!" })
    }));

    const expiredResponse = await postReset(expiredToken);
    assert.equal(expiredResponse.status, 400);
    assert.match((await expiredResponse.json()).error, /invalid or has expired/);

    const resetResponse = await postReset(validToken);
    assert.equal(resetResponse.status, 200);
    assert.deepEqual(await resetResponse.json(), { reset: true });

    const vendorResetResponse = await postReset(vendorToken);
    assert.equal(vendorResetResponse.status, 200);
    assert.deepEqual(await vendorResetResponse.json(), { reset: true });

    const reusedResponse = await postReset(validToken);
    assert.equal(reusedResponse.status, 400);

    const user = await database.query<{ passwordHash: string; passwordChangedAt: Date | null }>(
      'SELECT "passwordHash", "passwordChangedAt" FROM "User" WHERE "id" = $1',
      ["customer-1"]
    );
    assert.equal(await compare("NewPassword456!", user.rows[0].passwordHash), true);
    assert.equal(await compare("OldPassword123!", user.rows[0].passwordHash), false);
    assert.ok(user.rows[0].passwordChangedAt instanceof Date);
    const vendorUser = await database.query<{ passwordHash: string; passwordChangedAt: Date | null }>(
      'SELECT "passwordHash", "passwordChangedAt" FROM "User" WHERE "id" = $1',
      ["vendor-user-1"]
    );
    assert.equal(await compare("NewPassword456!", vendorUser.rows[0].passwordHash), true);
    assert.ok(vendorUser.rows[0].passwordChangedAt instanceof Date);
    const remainingTokens = await database.query<{ count: number }>(
      'SELECT COUNT(*)::int AS "count" FROM "AccountToken" WHERE "userId" = $1',
      ["customer-1"]
    );
    assert.equal(remainingTokens.rows[0].count, 0);
    const remainingVendorTokens = await database.query<{ count: number }>(
      'SELECT COUNT(*)::int AS "count" FROM "AccountToken" WHERE "userId" = $1',
      ["vendor-user-1"]
    );
    assert.equal(remainingVendorTokens.rows[0].count, 0);
  } finally {
    if (prisma) await prisma.$disconnect();
    await server.stop();
    await database.close();
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
    if (previousAuthUrl === undefined) delete process.env.NEXTAUTH_URL;
    else process.env.NEXTAUTH_URL = previousAuthUrl;
  }
});
