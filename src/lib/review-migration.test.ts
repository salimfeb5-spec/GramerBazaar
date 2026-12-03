import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("review migration keeps existing reviews public and new ones pending", async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE "Review" ("id" text PRIMARY KEY); INSERT INTO "Review" VALUES ('old');`);
    await db.exec(await readFile("prisma/migrations/20261110030000_review_moderation_media/migration.sql", "utf8"));
    await db.exec(`INSERT INTO "Review" ("id") VALUES ('new');`);
    const reviews = await db.query<{ id: string; status: string }>(`SELECT "id", "status" FROM "Review" ORDER BY "id"`);
    assert.deepEqual(reviews.rows, [{ id: "new", status: "PENDING" }, { id: "old", status: "APPROVED" }]);
  } finally { await db.close(); }
});
