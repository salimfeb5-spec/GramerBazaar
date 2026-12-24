import type { Locale } from "@/lib/i18n/config";

/** Bengali names for the marketplace's standard categories (keyed by slug). */
const BENGALI_CATEGORY_NAMES: Record<string, string> = {
  "home-living": "ঘর ও জীবনযাপন",
  fashion: "ফ্যাশন",
  electronics: "ইলেকট্রনিক্স",
  "beauty-care": "সৌন্দর্য ও যত্ন",
  "food-grocery": "খাবার ও মুদি",
  "artisan-finds": "হস্তশিল্প",
  books: "বই",
  miscellaneous: "বিবিধ"
};

/** Category name in the visitor's language; unknown categories keep the name saved by the admin. */
/** nameBn: the Bengali name an admin saved for a category (Admin → Categories), used when there is one. */
export function categoryLabel(slug: string, name: string, locale: Locale, nameBn?: string | null) {
  return locale === "bn" ? nameBn?.trim() || BENGALI_CATEGORY_NAMES[slug] || name : name;
}

const BENGALI_BY_ENGLISH_NAME: Record<string, string> = {
  "Home & Living": BENGALI_CATEGORY_NAMES["home-living"],
  Fashion: BENGALI_CATEGORY_NAMES.fashion,
  Electronics: BENGALI_CATEGORY_NAMES.electronics,
  "Beauty & Care": BENGALI_CATEGORY_NAMES["beauty-care"],
  "Food & Grocery": BENGALI_CATEGORY_NAMES["food-grocery"],
  "Artisan Finds": BENGALI_CATEGORY_NAMES["artisan-finds"],
  Books: BENGALI_CATEGORY_NAMES.books,
  Miscellaneous: BENGALI_CATEGORY_NAMES.miscellaneous
};

/** Same as categoryLabel when only the (English) category name is known, e.g. on product cards. */
export function categoryNameLabel(name: string, locale: Locale) {
  return locale === "bn" ? BENGALI_BY_ENGLISH_NAME[name] ?? name : name;
}
