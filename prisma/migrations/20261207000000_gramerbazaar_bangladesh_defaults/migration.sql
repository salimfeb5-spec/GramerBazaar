-- GramerBazaar: Bangladesh market defaults.
-- Only column DEFAULTS change; no existing rows are updated, so this is safe on any database.
ALTER TABLE "Product" ALTER COLUMN "currency" SET DEFAULT 'BDT';
ALTER TABLE "Order" ALTER COLUMN "currency" SET DEFAULT 'BDT';
ALTER TABLE "Order" ALTER COLUMN "country" SET DEFAULT 'BD';
ALTER TABLE "Address" ALTER COLUMN "country" SET DEFAULT 'BD';
ALTER TABLE "Vendor" ALTER COLUMN "countryCode" SET DEFAULT 'BD';
ALTER TABLE "AffiliatePayout" ALTER COLUMN "currency" SET DEFAULT 'BDT';
ALTER TABLE "VendorPayout" ALTER COLUMN "currency" SET DEFAULT 'BDT';
ALTER TABLE "VendorEarning" ALTER COLUMN "currency" SET DEFAULT 'BDT';
ALTER TABLE "CommissionRecord" ALTER COLUMN "currency" SET DEFAULT 'BDT';
ALTER TABLE "FinancialLedgerEntry" ALTER COLUMN "currency" SET DEFAULT 'BDT';
ALTER TABLE "PaymentReversal" ALTER COLUMN "currency" SET DEFAULT 'BDT';
