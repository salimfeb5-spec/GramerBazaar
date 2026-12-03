ALTER TABLE "Product"
  ADD COLUMN "gender" TEXT,
  ADD COLUMN "ageGroup" TEXT,
  ADD CONSTRAINT "Product_gender_check" CHECK ("gender" IS NULL OR "gender" IN ('male', 'female', 'unisex')),
  ADD CONSTRAINT "Product_ageGroup_check" CHECK ("ageGroup" IS NULL OR "ageGroup" IN ('adult', 'kids', 'toddler', 'infant'));
