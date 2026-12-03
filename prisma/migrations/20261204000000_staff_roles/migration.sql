-- Sub-Admin role. Additive enum value; no rows change here.
-- (Separate from the backfill: a new enum value cannot be used in the transaction that adds it.)
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'SUB_ADMIN';
