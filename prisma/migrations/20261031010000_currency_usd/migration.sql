ALTER TABLE "Product" ALTER COLUMN "currency" SET DEFAULT 'USD';
UPDATE "Product" SET "currency" = 'USD' WHERE "currency" <> 'USD';

ALTER TABLE "Order" ALTER COLUMN "currency" SET DEFAULT 'USD';
UPDATE "Order" SET "currency" = 'USD' WHERE "currency" <> 'USD';
