-- Subcategories for the main categories. Backward compatible: products keep working without one.
CREATE TABLE IF NOT EXISTS "Subcategory" (
    "id" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameBn" TEXT,
    "slug" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Subcategory_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "Subcategory_categoryId_slug_key" ON "Subcategory"("categoryId", "slug");
CREATE INDEX IF NOT EXISTS "Subcategory_categoryId_isActive_sortOrder_idx" ON "Subcategory"("categoryId", "isActive", "sortOrder");
DO $$ BEGIN
  ALTER TABLE "Subcategory" ADD CONSTRAINT "Subcategory_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "subcategoryId" TEXT;
CREATE INDEX IF NOT EXISTS "Product_subcategoryId_idx" ON "Product"("subcategoryId");
DO $$ BEGIN
  ALTER TABLE "Product" ADD CONSTRAINT "Product_subcategoryId_fkey" FOREIGN KEY ("subcategoryId") REFERENCES "Subcategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Default subcategories, only under categories that exist (matched by slug); never duplicated.
INSERT INTO "Subcategory" ("id", "categoryId", "name", "nameBn", "slug", "sortOrder", "updatedAt")
SELECT 'sub-' || c."slug" || '-' || v.slug, c."id", v.name, v.name_bn, v.slug, v.sort_order, CURRENT_TIMESTAMP
FROM (VALUES
  ('home-living', 'home-decor', 'Home Decor', 'ঘর সাজানো', 1),
  ('home-living', 'kitchen-dining', 'Kitchen & Dining', 'রান্নাঘর ও ডাইনিং', 2),
  ('home-living', 'furniture', 'Furniture', 'আসবাবপত্র', 3),
  ('home-living', 'bedding-bath', 'Bedding & Bath', 'বিছানা ও বাথ', 4),
  ('home-living', 'household-essentials', 'Household Essentials', 'গৃহস্থালি প্রয়োজনীয় পণ্য', 5),
  ('fashion', 'mens-fashion', 'Men''s Fashion', 'ছেলেদের ফ্যাশন', 1),
  ('fashion', 'womens-fashion', 'Women''s Fashion', 'মেয়েদের ফ্যাশন', 2),
  ('fashion', 'kids-fashion', 'Kids'' Fashion', 'শিশুদের ফ্যাশন', 3),
  ('fashion', 'shoes-bags', 'Shoes & Bags', 'জুতা ও ব্যাগ', 4),
  ('fashion', 'watches-accessories', 'Watches & Accessories', 'ঘড়ি ও এক্সেসরিজ', 5),
  ('electronics', 'mobile-accessories', 'Mobile & Accessories', 'মোবাইল ও এক্সেসরিজ', 1),
  ('electronics', 'computers-accessories', 'Computers & Accessories', 'কম্পিউটার ও এক্সেসরিজ', 2),
  ('electronics', 'home-appliances', 'Home Appliances', 'গৃহস্থালি যন্ত্রপাতি', 3),
  ('electronics', 'audio-gadgets', 'Audio & Gadgets', 'অডিও ও গ্যাজেট', 4),
  ('beauty-care', 'skincare', 'Skincare', 'ত্বকের যত্ন', 1),
  ('beauty-care', 'hair-care', 'Hair Care', 'চুলের যত্ন', 2),
  ('beauty-care', 'makeup', 'Makeup', 'মেকআপ', 3),
  ('beauty-care', 'personal-care', 'Personal Care', 'ব্যক্তিগত যত্ন', 4),
  ('beauty-care', 'fragrance', 'Fragrance', 'সুগন্ধি', 5),
  ('food-grocery', 'rice-grains', 'Rice & Grains', 'চাল ও শস্য', 1),
  ('food-grocery', 'snacks-drinks', 'Snacks & Drinks', 'স্ন্যাকস ও পানীয়', 2),
  ('food-grocery', 'spices-cooking', 'Spices & Cooking', 'মসলা ও রান্নার উপকরণ', 3),
  ('food-grocery', 'daily-essentials', 'Daily Essentials', 'নিত্যপ্রয়োজনীয় পণ্য', 4),
  ('artisan-finds', 'handmade-crafts', 'Handmade Crafts', 'হাতে তৈরি কারুপণ্য', 1),
  ('artisan-finds', 'traditional-clothing', 'Traditional Clothing', 'ঐতিহ্যবাহী পোশাক', 2),
  ('artisan-finds', 'handmade-jewelry', 'Handmade Jewelry', 'হাতে তৈরি গয়না', 3),
  ('artisan-finds', 'gifts-souvenirs', 'Gifts & Souvenirs', 'উপহার ও স্মারক', 4),
  ('books', 'academic-books', 'Academic Books', 'একাডেমিক বই', 1),
  ('books', 'childrens-books', 'Children''s Books', 'শিশুদের বই', 2),
  ('books', 'religious-books', 'Religious Books', 'ধর্মীয় বই', 3),
  ('books', 'novels-literature', 'Novels & Literature', 'উপন্যাস ও সাহিত্য', 4),
  ('books', 'educational-supplies', 'Educational Supplies', 'শিক্ষা উপকরণ', 5)
) AS v(category_slug, slug, name, name_bn, sort_order)
JOIN "Category" c ON c."slug" = v.category_slug
ON CONFLICT DO NOTHING;
