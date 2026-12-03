ALTER TABLE "Address" ADD COLUMN "district" TEXT;
ALTER TABLE "Vendor" ADD COLUMN "district" TEXT;
ALTER TABLE "Order" ADD COLUMN "district" TEXT;
ALTER TABLE "User" ADD COLUMN "registrationCountry" TEXT, ADD COLUMN "registrationState" TEXT, ADD COLUMN "registrationDistrict" TEXT;
