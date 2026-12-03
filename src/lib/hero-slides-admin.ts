import { prisma } from "@/lib/prisma";
import { defaultHeroSlides } from "@/lib/default-hero-slides";

export const maxHeroSlides = 10;

// The storefront shows the built-in slides only while the table is empty, so persist them
// before the first admin edit; otherwise adding one slide would silently hide the defaults.
export async function ensureDefaultHeroSlides() {
  const count = await prisma.heroSlide.count();
  if (count > 0) return;
  await prisma.heroSlide.createMany({
    data: defaultHeroSlides.map((slide, index) => ({ ...slide, sortOrder: index, isActive: true }))
  });
}
