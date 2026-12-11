import { AdminAction } from "@/components/AdminAction";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { isOwnerRole } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { AdminHeroSlides } from "@/components/AdminHeroSlides";
import { FeaturedSlots, HomeVideoSettings, type SlotProduct } from "@/components/AdminHomeSettings";
import { heroSlideImageUrl } from "@/lib/media-urls";
import { ensureDefaultHeroSlides } from "@/lib/hero-slides-admin";
import { getFeaturedSlots, getHomeVideo } from "@/lib/home-settings";
import { getT } from "@/lib/i18n/server";
import "../dropbazar/dropbazar.css";

export const dynamic = "force-dynamic";

export default async function AdminHomepagePage() {
  const t = await getT();
  const session = await requireAdmin();
  const isOwner = isOwnerRole(session.user.role);
  await ensureDefaultHeroSlides();
  const [vendors, categories, slides, video, slotIds] = await Promise.all([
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
    }),
    getHomeVideo(),
    getFeaturedSlots()
  ]);
  const slotProducts = await prisma.product.findMany({
    where: { id: { in: slotIds.filter((id): id is string => Boolean(id)) } },
    select: { id: true, name: true, price: true, image: true, vendor: { select: { name: true } } }
  });
  const byId = new Map(slotProducts.map((product) => [product.id, product]));
  const slots: Array<SlotProduct | null> = slotIds.map((id) => {
    const product = id ? byId.get(id) : null;
    return product ? { id: product.id, name: product.name, price: Number(product.price), image: product.image, store: product.vendor?.name ?? null } : null;
  });

  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketplace operations")}</span>
    <h1>{t("Homepage management")}</h1>
    <PortalNavigation type="admin" />
    <div className="dbz" style={{ marginTop: 24 }}>
      <section className="dbz-card" id="home-settings" aria-labelledby="home-settings-title">
        <div className="dbz-card-head"><div><h2 id="home-settings-title">{t("Home Page Settings")}</h2><p>{t("The YouTube video shown on the login page, left of the sign-in form. Changes are live as soon as you save; leave it empty to hide the video.")}</p></div></div>
        <HomeVideoSettings initialUrl={video.url} canEdit={isOwner} />
      </section>

      <section className="dbz-card" id="featured-products" aria-labelledby="featured-title">
        <div className="dbz-card-head"><div><h2 id="featured-title">{t("Featured products")}</h2><p>{t("The homepage Featured grid shows 15 products: these 15 slots in order, then other featured and new products fill any empty places. Search for a live product, choose it and press Save.")}</p></div></div>
        <FeaturedSlots slots={slots} />
      </section>
    </div>

    <h2 id="hero-slides" style={{ marginTop: 28 }}>{t("Homepage hero slider")}</h2>
    <p className="subpage-lead">{t("Manage slide content, images, visibility, and display order. The storefront advances every five seconds.")}</p>
    <AdminHeroSlides slides={slides.map((slide) => ({ ...slide, image: heroSlideImageUrl(slide.id, slide.image) }))} />
    <p className="subpage-lead">{t("Choose which approved vendors and categories appear in the storefront discovery sections.")}</p>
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
