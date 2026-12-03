import { AdminAction } from "@/components/AdminAction";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { AdminHeroSlides } from "@/components/AdminHeroSlides";
import { heroSlideImageUrl } from "@/lib/media-urls";
import { ensureDefaultHeroSlides } from "@/lib/hero-slides-admin";
import { getT } from "@/lib/i18n/server";

export default async function AdminHomepagePage() {
  const t = await getT();
  await requireAdmin();
  await ensureDefaultHeroSlides();
  const [products, vendors, categories, slides] = await Promise.all([
    prisma.product.findMany({
      where: { isApproved: true, isActive: true, status: "ACTIVE", stock: { gt: 0 } },
      select: { id: true, name: true, isFeatured: true },
      orderBy: { updatedAt: "desc" },
      take: 100
    }),
    prisma.vendor.findMany({
      where: { isApproved: true },
      select: { id: true, name: true, isFeatured: true },
      orderBy: { updatedAt: "desc" },
      take: 100
    }),
    prisma.category.findMany({
      select: { id: true, name: true, isFeatured: true },
      orderBy: { name: "asc" }
    }),
    prisma.heroSlide.findMany({
      select: { id: true, title: true, subtitle: true, buttonText: true, buttonLink: true, image: true, sortOrder: true, isActive: true },
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }]
    })
  ]);
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketplace operations")}</span>
    <h1>{t("Homepage management")}</h1>
    <PortalNavigation type="admin" />
    <h2 id="hero-slides" style={{ marginTop: 28 }}>{t("Homepage hero slider")}</h2>
    <p className="subpage-lead">{t("Manage slide content, images, visibility, and display order. The storefront advances every five seconds.")}</p>
    <AdminHeroSlides slides={slides.map((slide) => ({ ...slide, image: heroSlideImageUrl(slide.id, slide.image) }))} />
    <p className="subpage-lead">{t("Choose which approved catalog items, vendors, and categories appear in the storefront discovery sections.")}</p>
    <h2 style={{ marginTop: 28 }}>{t("Featured products")}</h2>
    <div className="portal-grid">{products.map((product) => <article className="portal-card" key={product.id}>
      <h2>{product.name}</h2><p>{product.isFeatured ? t("Featured") : t("Not featured")}</p>
      <AdminAction endpoint="/api/admin/homepage" label={product.isFeatured ? t("Remove feature") : t("Feature product")} update={{ type: "product", id: product.id, featured: !product.isFeatured }} />
    </article>)}</div>
    <h2 style={{ marginTop: 28 }}>{t("Featured vendors")}</h2>
    <div className="portal-grid">{vendors.map((vendor) => <article className="portal-card" key={vendor.id}>
      <h2>{vendor.name}</h2><p>{vendor.isFeatured ? t("Featured") : t("Not featured")}</p>
      <AdminAction endpoint="/api/admin/homepage" label={vendor.isFeatured ? t("Remove feature") : t("Feature vendor")} update={{ type: "vendor", id: vendor.id, featured: !vendor.isFeatured }} />
    </article>)}</div>
    <h2 style={{ marginTop: 28 }}>{t("Popular categories")}</h2>
    <div className="portal-grid">{categories.map((category) => <article className="portal-card" key={category.id}>
      <h2>{category.name}</h2><p>{category.isFeatured ? t("Featured") : t("Not featured")}</p>
      <AdminAction endpoint="/api/admin/homepage" label={category.isFeatured ? t("Remove feature") : t("Feature category")} update={{ type: "category", id: category.id, featured: !category.isFeatured }} />
    </article>)}</div>
  </main>;
}
