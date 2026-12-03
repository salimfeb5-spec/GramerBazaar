import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { registrationSchema } from "./registration-schema";

test("public registration permits affiliate and customer only", () => {
  const account = { name: "Test User", email: "test@example.com", password: "Password123", confirmPassword: "Password123" };
  assert.equal(registrationSchema.parse(account).accountType, "CUSTOMER");
  assert.equal(registrationSchema.parse({ ...account, accountType: "AFFILIATE" }).accountType, "AFFILIATE");
  assert.equal(registrationSchema.safeParse({ ...account, accountType: "ADMIN" }).success, false);
  assert.equal(registrationSchema.safeParse({ ...account, accountType: "VENDOR" }).success, false);
});

test("affiliate role migration preserves existing roles", async () => {
  const db = await PGlite.create();
  try {
    await db.exec(`CREATE TYPE "Role" AS ENUM ('CUSTOMER', 'VENDOR', 'ADMIN');
      CREATE TABLE "User" ("id" text PRIMARY KEY, "role" "Role" NOT NULL);
      INSERT INTO "User" VALUES ('customer', 'CUSTOMER'), ('vendor', 'VENDOR'), ('admin', 'ADMIN');`);
    await db.exec(await readFile("prisma/migrations/20261110210000_affiliate_role/migration.sql", "utf8"));
    await db.exec(`INSERT INTO "User" VALUES ('affiliate', 'AFFILIATE');`);
    const result = await db.query<{ id: string; role: string }>(`SELECT "id", "role" FROM "User" ORDER BY "id"`);
    assert.deepEqual(result.rows, [
      { id: "admin", role: "ADMIN" },
      { id: "affiliate", role: "AFFILIATE" },
      { id: "customer", role: "CUSTOMER" },
      { id: "vendor", role: "VENDOR" }
    ]);
  } finally {
    await db.close();
  }
});
