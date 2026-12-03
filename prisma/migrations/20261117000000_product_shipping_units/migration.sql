-- Product shipping unit columns exist in schema.prisma but were never added by a migration.
-- IF NOT EXISTS makes this safe on databases where they were added manually (db push).
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "lengthUnit" TEXT NOT NULL DEFAULT 'CM';
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "widthUnit" TEXT NOT NULL DEFAULT 'CM';
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "heightUnit" TEXT NOT NULL DEFAULT 'CM';
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "weightUnit" TEXT NOT NULL DEFAULT 'g';
