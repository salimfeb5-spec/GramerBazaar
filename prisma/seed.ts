import { PrismaClient } from "@prisma/client";
import { defaultHeroSlides } from "../src/lib/default-hero-slides";

const prisma = new PrismaClient();

const categories = [
  { name: "Home & Living", slug: "home-living" },
  { name: "Fashion", slug: "fashion" },
  { name: "Electronics", slug: "electronics" },
  { name: "Beauty & Care", slug: "beauty-care" },
  { name: "Food & Grocery", slug: "food-grocery" },
  { name: "Artisan Finds", slug: "artisan-finds" },
  { name: "Books", slug: "books" }
];

const products = [
  ["Handwoven Jute Tote", "handwoven-jute-tote", "A roomy, durable tote handwoven by local artisans from natural jute.", 1250, "artisan-finds", "photo-1544816155-12df9643f363"],
  ["Terracotta Tea Set", "terracotta-tea-set", "A handcrafted six-piece clay tea set with a warm, natural finish.", 1850, "home-living", "photo-1578749556568-bc2c40e68b61"],
  ["Cotton Panjabi", "cotton-panjabi", "Breathable, soft cotton with subtle embroidery for everyday occasions.", 2200, "fashion", "photo-1598033129183-c4f50c736f10"],
  ["Wireless Earbuds", "wireless-earbuds", "Clear, balanced sound and a pocket-sized charging case for your commute.", 3490, "electronics", "photo-1606220945770-b5b6c2c55bf1"],
  ["Neem & Honey Soap", "neem-honey-soap", "A gentle, small-batch cleansing bar made with neem and local honey.", 390, "beauty-care", "photo-1608248543803-ba4f8c70ae0b"],
  ["Rajshahi Silk Scarf", "rajshahi-silk-scarf", "A lightweight scarf woven in Rajshahi with a soft sheen and classic pattern.", 2750, "fashion", "photo-1601924994987-69e26d50dc26"],
  ["Organic Masala Box", "organic-masala-box", "A curated set of freshly ground Bangladeshi spices in reusable jars.", 980, "food-grocery", "photo-1596040033229-a9821ebd058d"],
  ["Brass Table Lamp", "brass-table-lamp", "A timeless accent lamp shaped by local metalworkers for a cozy glow.", 4200, "home-living", "photo-1507473885765-e6ed057f782c"]
] as const;

async function main() {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (adminEmail) {
    const updated = await prisma.user.updateMany({
      where: { email: adminEmail, emailVerified: { not: null } },
      data: { role: "ADMIN" }
    });
    if (updated.count !== 1) throw new Error("ADMIN_EMAIL must match an existing, email-verified account.");
  }

  const categoryMap = new Map<string, string>();
  for (const category of categories) {
    const saved = await prisma.category.upsert({
      where: { slug: category.slug },
      update: { name: category.name },
      create: category
    });
    categoryMap.set(category.slug, saved.id);
  }

  for (const [name, slug, description, price, categorySlug, photo] of products) {
    await prisma.product.upsert({
      where: { slug },
      update: {},
      create: {
        id: slug,
        name,
        slug,
        description,
        price,
        categoryId: categoryMap.get(categorySlug)!,
        image: `https://images.unsplash.com/${photo}?auto=format&fit=crop&w=900&q=85`,
        stock: 25,
        isActive: true,
        isFeatured: true
      }
    });
  }

  if (await prisma.heroSlide.count() === 0) {
    await prisma.heroSlide.createMany({
      data: defaultHeroSlides.map((slide, sortOrder) => ({ ...slide, sortOrder }))
    });
  }

}

main()
  .catch((error: unknown) => {
    console.error("Database seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => prisma.$disconnect());
