import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { PortalNavigation } from "@/components/PortalNavigation";
import { AdminCatalogTable, type CatalogRow, type StoreOption } from "./AdminCatalog";
import { cjFulfilledVendorIds } from "@/lib/cj/official-store";
import { listSubcategories } from "@/lib/subcategories";
import { requireAdmin } from "@/lib/portal-access";
import { isOwnerRole } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import { dsbdMinimumPrice } from "@/lib/dropshipping-bd/pricing";
import { raMinimumPrice } from "@/lib/resellapi/pricing";
import { getT } from "@/lib/i18n/server";
import "../dropbazar/dropbazar.css";

export const dynamic = "force-dynamic";
const PAGE_SIZE = 50;
const VIEWS = ["all", "live", "unpublished", "trash"] as const;
type View = (typeof VIEWS)[number];

export default async function AdminCatalogPage({ searchParams }: { searchParams: Promise<{ view?: string; q?: string; source?: string; page?: string; store?: string }> }) {
  const t = await getT();
  const session = await requireAdmin();
  // Trash (delete / restore / permanent delete) is Master Admin only.
  const isOwner = isOwnerRole(session.user.role);
  const params = await searchParams;
  const requested: View = VIEWS.includes(params.view as View) ? params.view as View : "all";
  const view: View = requested === "trash" && !isOwner ? "all" : requested;
  const q = (params.q ?? "").trim().slice(0, 100);
  const source = ["dropbazar", "dropshippingBd", "resellapi", "cj", "vendor"].includes(params.source ?? "") ? params.source! : "";
  const page = Math.max(1, Number(params.page) || 1);
  // Admin → Stores → Manage store → "Products": one store's products.
  const storeFilter = (params.store ?? "").trim().slice(0, 60);

  const where: Prisma.ProductWhereInput = {
    ...(view === "trash" ? { deletedAt: { not: null } } : { deletedAt: null }),
    ...(storeFilter ? { vendorId: storeFilter } : {}),
    ...(view === "live" ? { isApproved: true, isActive: true, status: "ACTIVE" } : {}),
    ...(view === "unpublished" ? { status: { in: ["HIDDEN", "SUSPENDED", "DRAFT"] } } : {}),
    ...(source === "dropbazar" ? { dropbazarLink: { isNot: null } } : source === "dropshippingBd" ? { dropshippingBdLink: { isNot: null } } : source === "resellapi" ? { resellapiLink: { isNot: null } } : source === "cj" ? { cjLink: { isNot: null } } : source === "vendor" ? { dropbazarLink: { is: null }, dropshippingBdLink: { is: null }, resellapiLink: { is: null }, cjLink: { is: null } } : {}),
    ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { sku: { contains: q, mode: "insensitive" } }, { vendor: { name: { contains: q, mode: "insensitive" } } }] } : {})
  };
  const [total, records, counts] = await Promise.all([
    prisma.product.count({ where }),
    prisma.product.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true, name: true, slug: true, image: true, price: true, compareAt: true, vendorPrice: true, stock: true, status: true, isActive: true, isApproved: true, deletedAt: true,
        vendorId: true, categoryId: true, subcategoryId: true,
        vendor: { select: { name: true, slug: true } },
        _count: { select: { productVariants: true } },
        dropbazarLink: { select: { costPrice: true, priceLocked: true } },
        // Dropshipping.com.bd: the supplier cost and suggested price live on the link (vendorPrice = selling price).
        dropshippingBdLink: { select: { costPrice: true, suggestedPrice: true, priceLocked: true } },
        resellapiLink: { select: { costPrice: true, suggestedPrice: true, priceLocked: true } },
        cjLink: { select: { cjProductCostBdt: true, cjProductCost: true, priceLocked: true } }
      }
    }),
    Promise.all([
      prisma.product.count({ where: { deletedAt: null } }),
      prisma.product.count({ where: { deletedAt: null, isApproved: true, isActive: true, status: "ACTIVE" } }),
      prisma.product.count({ where: { deletedAt: null, status: { in: ["HIDDEN", "SUSPENDED", "DRAFT"] } } }),
      prisma.product.count({ where: { deletedAt: { not: null } } })
    ])
  ]);

  const rows: CatalogRow[] = records.map((product) => {
    const source = product.dropbazarLink ? "dropbazar" as const : product.dropshippingBdLink ? "dropshippingBd" as const : product.resellapiLink ? "resellapi" as const : product.cjLink ? "cj" as const : "vendor" as const;
    const cost = product.dropbazarLink ? product.dropbazarLink.costPrice
      : product.dropshippingBdLink ? product.dropshippingBdLink.costPrice
      : product.resellapiLink ? product.resellapiLink.costPrice
      : product.cjLink ? Number(product.cjLink.cjProductCostBdt ?? 0) || null
        : product.vendorPrice !== null ? Number(product.vendorPrice) : null;
    const compareAt = product.compareAt === null ? null : Number(product.compareAt);
    const price = Number(product.price);
    return {
      id: product.id, name: product.name, slug: product.slug, image: product.image, store: product.vendor?.name ?? null, storeSlug: product.vendor?.slug ?? null,
      source, cost, costLabel: source === "vendor" ? "Vendor price" : "Supplier cost",
      storeId: product.vendorId, categoryId: product.categoryId, subcategoryId: product.subcategoryId,
      sellingPrice: price, originalPrice: compareAt !== null && compareAt > price ? compareAt : null, price, stock: product.stock, hasVariants: product._count.productVariants > 0,
      status: product.deletedAt ? "DELETED" : product.status, live: !product.deletedAt && product.isApproved && product.isActive && product.status === "ACTIVE",
      priceLocked: Boolean(product.dropbazarLink?.priceLocked || product.dropshippingBdLink?.priceLocked || product.resellapiLink?.priceLocked || product.cjLink?.priceLocked),
      ...(product.dropshippingBdLink ? { suggestedPrice: product.dropshippingBdLink.suggestedPrice, minimumPrice: dsbdMinimumPrice(product.dropshippingBdLink.costPrice) } : {}),
      ...(product.resellapiLink ? { suggestedPrice: product.resellapiLink.suggestedPrice, minimumPrice: raMinimumPrice(product.resellapiLink.costPrice) } : {})
    };
  });

  // Product transfer (Master Admin): every approved store; CJ products only to CJ-fulfilled stores.
  const stores: StoreOption[] = isOwner ? await (async () => {
    const [list, cjStores] = await Promise.all([
      prisma.vendor.findMany({ where: { isApproved: true }, select: { id: true, name: true, isMarketplaceOwned: true }, orderBy: { name: "asc" } }),
      cjFulfilledVendorIds(prisma)
    ]);
    return list.map((store) => ({ id: store.id, name: store.name, cj: cjStores.includes(store.id), owned: store.isMarketplaceOwned }));
  })() : [];

  // Main category → subcategory pickers in the edit window.
  const [categoryOptions, subcategoryOptions] = await Promise.all([
    prisma.category.findMany({ select: { id: true, name: true, slug: true }, orderBy: { name: "asc" } }),
    listSubcategories(prisma)
  ]);

  const link = (changes: Record<string, string | number | null>) => {
    const next = new URLSearchParams();
    const merged = { view, q, source, store: storeFilter, page: String(page), ...changes };
    for (const [key, value] of Object.entries(merged)) if (value && !(key === "view" && value === "all") && !(key === "page" && String(value) === "1")) next.set(key, String(value));
    const text = next.toString();
    return `/admin/catalog${text ? `?${text}` : ""}`;
  };
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const tabs: Array<[View, string, number]> = [["all", t("All"), counts[0]], ["live", t("Live"), counts[1]], ["unpublished", t("Unpublished"), counts[2]], ...(isOwner ? [["trash", t("Trash"), counts[3]] as [View, string, number]] : [])];

  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketplace operations")}</span>
    <h1>{t("Products")}</h1>
    <PortalNavigation type="admin" />
    <p style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", marginTop: 12 }}>
      <Link className="button-primary" href={storeFilter ? `/admin/catalog/new?store=${encodeURIComponent(storeFilter)}` : "/admin/catalog/new"}>{t("+ Add Product")}</Link>
      {storeFilter ? <span>{t("Showing one store only.")} <Link href={link({ store: null, page: 1 })}>{t("Show all stores")}</Link></span> : null}
    </p>
    <div className="dbz" style={{ marginTop: 20 }}>
      <section className="dbz-card">
        <nav className="catalog-tabs" aria-label={t("Product views")}>
          {tabs.map(([key, label, count]) => <Link key={key} href={link({ view: key, page: 1 })} className={`catalog-tab${view === key ? " on" : ""}`} aria-current={view === key ? "page" : undefined}>{label} <span>{t.num(count)}</span></Link>)}
        </nav>
        <form className="dbz-toolbar" method="get" action="/admin/catalog">
          {view !== "all" ? <input type="hidden" name="view" value={view} /> : null}
          {storeFilter ? <input type="hidden" name="store" value={storeFilter} /> : null}
          <label className="dbz-field">{t("Search")}<input className="dbz-input" name="q" defaultValue={q} placeholder={t("Product, SKU or store")} maxLength={100} /></label>
          <label className="dbz-field">{t("Source")}
            <select className="dbz-select" name="source" defaultValue={source}>
              <option value="">{t("All sources")}</option>
              <option value="dropbazar">{t("DropBazar BD")}</option>
              <option value="dropshippingBd">{t("Dropshipping.com.bd")}</option>
              <option value="resellapi">{t("ResellAPI")}</option>
              <option value="cj">{t("CJ Dropshipping")}</option>
              <option value="vendor">{t("Vendor products")}</option>
            </select>
          </label>
          <button className="dbz-btn primary" type="submit">{t("Filter")}</button>
        </form>
        <AdminCatalogTable key={`${view}|${q}|${source}|${page}`} rows={rows} view={view} isOwner={isOwner} stores={stores} categories={categoryOptions} subcategories={subcategoryOptions} />
        {pages > 1 ? <div className="dbz-pager">
          {page > 1 ? <Link className="dbz-btn primary" href={link({ page: page - 1 })}>{t("Previous Page")}</Link> : null}
          <span>{t("Page")} {t.num(page)} / {t.num(pages)} · {t.num(total)} {t("products")}</span>
          {page < pages ? <Link className="dbz-btn primary" href={link({ page: page + 1 })}>{t("Next Page")}</Link> : null}
        </div> : null}
      </section>
    </div>
  </main>;
}
