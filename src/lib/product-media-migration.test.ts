import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("product media, variant, and password migration preserves existing records", async () => {
  const database = new PGlite();
  try {
    await database.exec(`
      CREATE TYPE "ProductMediaType" AS ENUM ('IMAGE', 'VIDEO');
      CREATE TABLE "User" ("id" TEXT PRIMARY KEY);
      CREATE TABLE "Vendor" ("id" TEXT PRIMARY KEY);
      CREATE TABLE "Product" ("id" TEXT PRIMARY KEY, "vendorId" TEXT);
      CREATE TABLE "ProductVariant" (
        "id" TEXT PRIMARY KEY,
        "productId" TEXT NOT NULL,
        "size" TEXT NOT NULL,
        "color" TEXT NOT NULL,
        "stock" INTEGER NOT NULL DEFAULT 0,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE UNIQUE INDEX "ProductVariant_productId_size_color_key"
        ON "ProductVariant"("productId", "size", "color");
      CREATE TABLE "ProductMedia" (
        "id" TEXT PRIMARY KEY,
        "productId" TEXT NOT NULL,
        "type" "ProductMediaType" NOT NULL,
        "contentType" TEXT NOT NULL,
        "data" BYTEA NOT NULL,
        "position" INTEGER NOT NULL DEFAULT 0,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO "User" ("id") VALUES ('user-1');
      INSERT INTO "Vendor" ("id") VALUES ('vendor-1');
      INSERT INTO "Product" ("id", "vendorId") VALUES ('product-1', 'vendor-1');
      INSERT INTO "ProductVariant" ("id", "productId", "size", "color", "stock")
        VALUES ('variant-1', 'product-1', 'M', 'Blue', 4);
      INSERT INTO "ProductMedia" ("id", "productId", "type", "contentType", "data")
        VALUES ('image-1', 'product-1', 'IMAGE', 'image/png', decode('89504e47', 'hex'));
    `);

    const migrationPath = join(
      process.cwd(),
      "prisma",
      "migrations",
      "20261112190000_product_media_variants_password_sessions",
      "migration.sql"
    );
    await database.exec(await readFile(migrationPath, "utf8"));

    const legacyVariant = await database.query<{
      size: string;
      color: string;
      attributes: Record<string, unknown>;
      sku: string | null;
      priceAdjustment: string | null;
      stock: number;
    }>(`SELECT "size", "color", "attributes", "sku", "priceAdjustment", "stock" FROM "ProductVariant" WHERE "id" = 'variant-1'`);
    assert.deepEqual(legacyVariant.rows[0], {
      size: "M",
      color: "Blue",
      attributes: {},
      sku: null,
      priceAdjustment: null,
      stock: 4
    });

    await database.exec(`
      INSERT INTO "ProductVariant" ("id", "productId", "attributes", "stock")
        VALUES ('variant-custom', 'product-1', '{"Model":"Phone X","Color":"Blue"}', 2);
      INSERT INTO "ProductMedia" ("id", "productId", "type", "contentType", "data", "url", "publicId", "fileName")
        VALUES ('video-1', 'product-1', 'VIDEO', 'video/mp4', NULL, 'https://example.test/video.mp4', 'vendor/video-1', 'video.mp4');
    `);
    const preserved = await database.query<{ users: number; vendors: number; products: number; imageBytes: number; variants: number; videos: number }>(`
      SELECT
        (SELECT COUNT(*)::int FROM "User") AS users,
        (SELECT COUNT(*)::int FROM "Vendor") AS vendors,
        (SELECT COUNT(*)::int FROM "Product") AS products,
        (SELECT octet_length("data") FROM "ProductMedia" WHERE "id" = 'image-1') AS "imageBytes",
        (SELECT COUNT(*)::int FROM "ProductVariant") AS variants,
        (SELECT COUNT(*)::int FROM "ProductMedia" WHERE "type" = 'VIDEO' AND "data" IS NULL) AS videos
    `);
    assert.deepEqual(preserved.rows[0], {
      users: 1,
      vendors: 1,
      products: 1,
      imageBytes: 4,
      variants: 2,
      videos: 1
    });
  } finally {
    await database.close();
  }
});
