/**
 * Subcategories of the main categories (Admin → Categories). Optional on products: a product with no
 * subcategory still shows in its main category exactly as before.
 *
 * The defaults below are inserted by migration 20261216000000_subcategories (ids "sub-<category>-<slug>",
 * ON CONFLICT DO NOTHING, only for categories that exist), so they are never duplicated.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import type { Locale } from "@/lib/i18n/config";

export type DefaultSubcategory = { categorySlug: string; slug: string; name: string; nameBn: string };

const d = (categorySlug: string, list: Array<[string, string, string]>) => list.map(([slug, name, nameBn]) => ({ categorySlug, slug, name, nameBn }));

export const DEFAULT_SUBCATEGORIES: DefaultSubcategory[] = [
  ...d("home-living", [["home-decor", "Home Decor", "ঘর সাজানো"], ["kitchen-dining", "Kitchen & Dining", "রান্নাঘর ও ডাইনিং"], ["furniture", "Furniture", "আসবাবপত্র"], ["bedding-bath", "Bedding & Bath", "বিছানা ও বাথ"], ["household-essentials", "Household Essentials", "গৃহস্থালি প্রয়োজনীয় পণ্য"]]),
  ...d("fashion", [["mens-fashion", "Men's Fashion", "ছেলেদের ফ্যাশন"], ["womens-fashion", "Women's Fashion", "মেয়েদের ফ্যাশন"], ["kids-fashion", "Kids' Fashion", "শিশুদের ফ্যাশন"], ["shoes-bags", "Shoes & Bags", "জুতা ও ব্যাগ"], ["watches-accessories", "Watches & Accessories", "ঘড়ি ও এক্সেসরিজ"]]),
  ...d("electronics", [["mobile-accessories", "Mobile & Accessories", "মোবাইল ও এক্সেসরিজ"], ["computers-accessories", "Computers & Accessories", "কম্পিউটার ও এক্সেসরিজ"], ["home-appliances", "Home Appliances", "গৃহস্থালি যন্ত্রপাতি"], ["audio-gadgets", "Audio & Gadgets", "অডিও ও গ্যাজেট"]]),
  ...d("beauty-care", [["skincare", "Skincare", "ত্বকের যত্ন"], ["hair-care", "Hair Care", "চুলের যত্ন"], ["makeup", "Makeup", "মেকআপ"], ["personal-care", "Personal Care", "ব্যক্তিগত যত্ন"], ["fragrance", "Fragrance", "সুগন্ধি"]]),
  ...d("food-grocery", [["rice-grains", "Rice & Grains", "চাল ও শস্য"], ["snacks-drinks", "Snacks & Drinks", "স্ন্যাকস ও পানীয়"], ["spices-cooking", "Spices & Cooking", "মসলা ও রান্নার উপকরণ"], ["daily-essentials", "Daily Essentials", "নিত্যপ্রয়োজনীয় পণ্য"]]),
  ...d("artisan-finds", [["handmade-crafts", "Handmade Crafts", "হাতে তৈরি কারুপণ্য"], ["traditional-clothing", "Traditional Clothing", "ঐতিহ্যবাহী পোশাক"], ["handmade-jewelry", "Handmade Jewelry", "হাতে তৈরি গয়না"], ["gifts-souvenirs", "Gifts & Souvenirs", "উপহার ও স্মারক"]]),
  ...d("books", [["academic-books", "Academic Books", "একাডেমিক বই"], ["childrens-books", "Children's Books", "শিশুদের বই"], ["religious-books", "Religious Books", "ধর্মীয় বই"], ["novels-literature", "Novels & Literature", "উপন্যাস ও সাহিত্য"], ["educational-supplies", "Educational Supplies", "শিক্ষা উপকরণ"]])
];

/** Public shape used by the storefront and the product forms. */
export type SubcategoryOption = { id: string; categoryId: string; slug: string; name: string; nameBn: string | null; isActive: boolean };

export class SubcategoryError extends Error {
  constructor(message: string) { super(message); this.name = "SubcategoryError"; }
}

export const SUBCATEGORY_NAME_MAX = 60;

/** URL slug from the English name ("Women's Fashion" → "womens-fashion"). */
export function subcategorySlug(name: string) {
  return name.toLowerCase().replace(/['’]/g, "").replace(/&/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

/** Name in the visitor's language (Bengali falls back to English when no Bengali name is saved). */
export function subcategoryLabel(sub: { name: string; nameBn?: string | null }, locale: Locale) {
  return locale === "bn" && sub.nameBn?.trim() ? sub.nameBn.trim() : sub.name;
}

const cleanName = (value: string | null | undefined) => (value ?? "").trim().replace(/\s+/g, " ");

type Db = Pick<PrismaClient, "subcategory" | "category" | "product">;

/** All subcategories (optionally active only), in display order. */
export async function listSubcategories(db: Pick<PrismaClient, "subcategory">, options: { activeOnly?: boolean } = {}): Promise<SubcategoryOption[]> {
  return db.subcategory.findMany({
    where: options.activeOnly ? { isActive: true } : undefined,
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, categoryId: true, slug: true, name: true, nameBn: true, isActive: true }
  });
}

async function assertUnique(db: Db, categoryId: string, name: string, slug: string, exceptId?: string) {
  const clash = await db.subcategory.findFirst({
    where: { categoryId, id: exceptId ? { not: exceptId } : undefined, OR: [{ slug }, { name: { equals: name, mode: "insensitive" } }] },
    select: { name: true }
  });
  if (clash) throw new SubcategoryError(`"${clash.name}" already exists in this category.`);
}

export async function createSubcategory(db: Db, input: { categoryId: string; name: string; nameBn?: string | null }) {
  const name = cleanName(input.name);
  const nameBn = cleanName(input.nameBn) || null;
  if (name.length < 2 || name.length > SUBCATEGORY_NAME_MAX) throw new SubcategoryError("Enter an English name of 2 to 60 characters.");
  if (nameBn && nameBn.length > SUBCATEGORY_NAME_MAX) throw new SubcategoryError("The Bengali name can be at most 60 characters.");
  const slug = subcategorySlug(name);
  if (!slug) throw new SubcategoryError("Use letters or numbers in the English name.");
  const category = await db.category.findUnique({ where: { id: input.categoryId }, select: { id: true } });
  if (!category) throw new SubcategoryError("That main category could not be found.");
  await assertUnique(db, category.id, name, slug);
  const last = await db.subcategory.findFirst({ where: { categoryId: category.id }, orderBy: { sortOrder: "desc" }, select: { sortOrder: true } });
  return db.subcategory.create({ data: { categoryId: category.id, name, nameBn, slug, sortOrder: (last?.sortOrder ?? 0) + 1 } });
}

/** Rename and/or enable/disable. The slug follows the English name, so links use the new name. */
export async function updateSubcategory(db: Db, id: string, input: { name?: string; nameBn?: string | null; isActive?: boolean }) {
  const current = await db.subcategory.findUnique({ where: { id } });
  if (!current) throw new SubcategoryError("That subcategory could not be found.");
  const data: Prisma.SubcategoryUpdateInput = {};
  if (input.name !== undefined) {
    const name = cleanName(input.name);
    if (name.length < 2 || name.length > SUBCATEGORY_NAME_MAX) throw new SubcategoryError("Enter an English name of 2 to 60 characters.");
    const slug = subcategorySlug(name);
    if (!slug) throw new SubcategoryError("Use letters or numbers in the English name.");
    await assertUnique(db, current.categoryId, name, slug, id);
    data.name = name; data.slug = slug;
  }
  if (input.nameBn !== undefined) {
    const nameBn = cleanName(input.nameBn);
    if (nameBn.length > SUBCATEGORY_NAME_MAX) throw new SubcategoryError("The Bengali name can be at most 60 characters.");
    data.nameBn = nameBn || null;
  }
  if (input.isActive !== undefined) data.isActive = input.isActive;
  return db.subcategory.update({ where: { id }, data });
}

/** Deletes only a subcategory no product uses (disable it instead to hide one that is in use). */
export async function deleteSubcategory(db: Db, id: string) {
  const used = await db.product.count({ where: { subcategoryId: id } });
  if (used > 0) throw new SubcategoryError(`This subcategory has ${used} product(s). Move them or disable the subcategory instead.`);
  await db.subcategory.delete({ where: { id } });
}

/**
 * The subcategory to save on a product: null when none is chosen; otherwise it must exist and belong
 * to the product's main category (a disabled one is accepted only if the product already has it).
 */
export async function resolveSubcategoryId(db: Pick<PrismaClient, "subcategory">, categoryId: string, subcategoryId: string | null | undefined, currentSubcategoryId?: string | null) {
  if (!subcategoryId) return null;
  const sub = await db.subcategory.findUnique({ where: { id: subcategoryId }, select: { id: true, categoryId: true, isActive: true } });
  if (!sub || sub.categoryId !== categoryId) throw new SubcategoryError("Choose a subcategory that belongs to the selected main category.");
  if (!sub.isActive && sub.id !== currentSubcategoryId) throw new SubcategoryError("That subcategory is disabled.");
  return sub.id;
}

/** After a category change elsewhere (vendor or approval forms): drop a subcategory from another category. */
export async function clearMismatchedSubcategory(db: Pick<PrismaClient, "product">, productId: string, categoryId: string) {
  await db.product.updateMany({ where: { id: productId, subcategoryId: { not: null }, NOT: { subcategory: { categoryId } } }, data: { subcategoryId: null } });
}

/* ---------------- Main categories (Admin → Categories) ---------------- */

/** The marketplace's standard main categories: their English names are fixed (product cards, links and
 *  Bengali labels depend on them); admins can still change their Bengali display name. */
export const STANDARD_CATEGORY_SLUGS = ["home-living", "fashion", "electronics", "beauty-care", "food-grocery", "artisan-finds", "books", "miscellaneous", "general"];

/** URL slug for a new main category. */
export function categorySlug(name: string) {
  return subcategorySlug(name);
}

export async function createCategory(db: Pick<PrismaClient, "category">, input: { name: string; nameBn?: string | null }) {
  const name = cleanName(input.name);
  const nameBn = cleanName(input.nameBn) || null;
  if (name.length < 2 || name.length > SUBCATEGORY_NAME_MAX) throw new SubcategoryError("Enter an English name of 2 to 60 characters.");
  if (nameBn && nameBn.length > SUBCATEGORY_NAME_MAX) throw new SubcategoryError("The Bengali name can be at most 60 characters.");
  const slug = categorySlug(name);
  if (!slug) throw new SubcategoryError("Use letters or numbers in the English name.");
  const clash = await db.category.findFirst({ where: { OR: [{ slug }, { name: { equals: name, mode: "insensitive" } }] }, select: { name: true } });
  if (clash) throw new SubcategoryError(`"${clash.name}" already exists.`);
  return db.category.create({ data: { name, nameBn, slug } });
}

/** Rename a main category (custom categories only) and/or change its Bengali name. The URL slug stays. */
export async function updateCategory(db: Pick<PrismaClient, "category">, id: string, input: { name?: string; nameBn?: string | null }) {
  const current = await db.category.findUnique({ where: { id } });
  if (!current) throw new SubcategoryError("That main category could not be found.");
  const data: { name?: string; nameBn?: string | null } = {};
  if (input.name !== undefined && cleanName(input.name) !== current.name) {
    if (STANDARD_CATEGORY_SLUGS.includes(current.slug)) throw new SubcategoryError("The English name of a standard category cannot be changed. You can change its Bengali name.");
    const name = cleanName(input.name);
    if (name.length < 2 || name.length > SUBCATEGORY_NAME_MAX) throw new SubcategoryError("Enter an English name of 2 to 60 characters.");
    const clash = await db.category.findFirst({ where: { id: { not: id }, name: { equals: name, mode: "insensitive" } }, select: { name: true } });
    if (clash) throw new SubcategoryError(`"${clash.name}" already exists.`);
    data.name = name;
  }
  if (input.nameBn !== undefined) {
    const nameBn = cleanName(input.nameBn);
    if (nameBn.length > SUBCATEGORY_NAME_MAX) throw new SubcategoryError("The Bengali name can be at most 60 characters.");
    data.nameBn = nameBn || null;
  }
  return Object.keys(data).length ? db.category.update({ where: { id }, data }) : current;
}
