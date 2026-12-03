import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("marketing preference migration leaves existing accounts opted out and defaults new accounts in", async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE "User" ("id" text PRIMARY KEY); INSERT INTO "User" VALUES ('existing');`);
    await db.exec(await readFile("prisma/migrations/20261110050000_marketing_preferences/migration.sql", "utf8"));
    await db.exec(`INSERT INTO "User" ("id") VALUES ('new');`);
    const result = await db.query<{ id: string; enabled: boolean }>(`SELECT "id", "marketingEmailsEnabled" AS enabled FROM "User" ORDER BY "id"`);
    assert.deepEqual(result.rows, [{ id: "existing", enabled: false }, { id: "new", enabled: true }]);
  } finally { await db.close(); }
});
