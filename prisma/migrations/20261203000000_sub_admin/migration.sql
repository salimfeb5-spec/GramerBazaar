-- Sub-Admin accounts (store operators created by the Super Admin). Additive: one column with a
-- default; every existing user stays false. No existing data is changed.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isSubAdmin" BOOLEAN NOT NULL DEFAULT false;
