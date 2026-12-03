import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { getShippingFallbackRate } from "@/lib/checkout-shipping";
import { vendorShippingAddressProblems } from "@/lib/vendor-shipping-address";
import { formatCurrency } from "@/lib/currency";
import { getT } from "@/lib/i18n/server";

/**
 * Shipping readiness report.
 * Lists every product with "Shipping Cost Included" OFF that checkout cannot rate,
 * because package size / weight or the vendor's ship-from address is missing.
 */
export const dynamic = "force-dynamic";

type Decimalish = { toString(): string } | null;
const missingNumber = (value: Decimalish) => {
  if (value === null) return true;
  const number = Number(value.toString());
  return !Number.isFinite(number) || number <= 0;
};

export default async function ShippingReadinessPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const t = await getT();
  await requireAdmin();
  const { show } = await searchParams;
  const showAll = show === "all";

  const [products, fallbackRate] = await Promise.all([
    prisma.product.findMany({
      where: { shippingIncluded: false },
      select: {
        id: true,
        name: true,
        sku: true,
        status: true,
        isActive: true,
        isApproved: true,
        stock: true,
        shippingLength: true,
        shippingWidth: true,
        shippingHeight: true,
        shippingWeight: true,
        lengthUnit: true,
        weightUnit: true,
        updatedAt: true,
        vendor: {
          select: { id: true, name: true, slug: true, addressLine: true, city: true, state: true, postalCode: true, countryCode: true, user: { select: { email: true } } }
        }
      },
      orderBy: [{ updatedAt: "desc" }]
    }),
    getShippingFallbackRate()
  ]);

  const rows = products.map((product) => {
    const missing: string[] = [];
    if (missingNumber(product.shippingLength)) missing.push("Package length");
    if (missingNumber(product.shippingWidth)) missing.push("Package width");
    if (missingNumber(product.shippingHeight)) missing.push("Package height");
    if (missingNumber(product.shippingWeight)) missing.push("Shipping weight");
    if (!product.vendor) missing.push("No vendor (no ship-from address)");
    else missing.push(...vendorShippingAddressProblems(product.vendor));
    const buyable = product.status === "ACTIVE" && product.isActive && product.isApproved && product.stock > 0;
    return { product, missing, buyable };
  }).filter((row) => row.missing.length > 0);

  const listed = (showAll ? rows : rows.filter((row) => row.buyable))
    .sort((a, b) => Number(b.buyable) - Number(a.buyable));
  const buyableCount = rows.filter((row) => row.buyable).length;
  const dimensionCount = rows.filter((row) => row.missing.some((item) => item.startsWith("Package") || item === "Shipping weight")).length;
  const addressCount = rows.filter((row) => row.missing.some((item) => item.startsWith("Vendor ") || item.startsWith("No vendor"))).length;
  const vendorCount = new Set(rows.map((row) => row.product.vendor?.id ?? "none")).size;
  const easyPostConfigured = Boolean(process.env.EASYPOST_API_KEY);

  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Admin")}</span>
    <h1>{t("Shipping readiness")}</h1>
    <p className="subpage-lead">{t("Products with \"Shipping Cost Included\" turned off that checkout cannot calculate shipping for.")}</p>
    <PortalNavigation type="admin" />

    <section className="portal-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, margin: "0 0 20px" }}>
      <div className="portal-card"><p>{t("Buyable products blocked")}</p><strong>{t.num(buyableCount)}</strong></div>
      <div className="portal-card"><p>{t("All affected products")}</p><strong>{t.num(rows.length)}</strong></div>
      <div className="portal-card"><p>{t("Missing package size / weight")}</p><strong>{t.num(dimensionCount)}</strong></div>
      <div className="portal-card"><p>{t("Missing vendor address")}</p><strong>{t.num(addressCount)}</strong></div>
      <div className="portal-card"><p>{t("Vendors to contact")}</p><strong>{t.num(vendorCount)}</strong></div>
    </section>

    <div className="notice" style={{ marginBottom: 16 }}>
      <p style={{ margin: 0 }}><strong>{t("EasyPost:")}</strong> {easyPostConfigured ? t("configured") : t("EASYPOST_API_KEY is NOT set. Every paid-shipping product is blocked at checkout until it is set or a fallback rate is configured.")}</p>
      <p style={{ margin: "6px 0 0" }}><strong>{t("Fallback rate:")}</strong> {fallbackRate === null
        ? t("not set. Products below are blocked at checkout.")
        : `${t.money(Number(fallbackRate))} per vendor package. Products below can still be bought and are charged this rate.`}</p>
    </div>

    <p>
      {showAll
        ? <>{t("Showing all")}{" "}{t.num(rows.length)}{" "}{t("affected products.")}{" "}<Link href="/admin/shipping-readiness">{t("Show buyable only")}</Link></>
        : <>{t("Showing")}{" "}{t.num(listed.length)}{" "}{t("buyable products (active, approved, in stock).")}{" "}<Link href="/admin/shipping-readiness?show=all">{t("Show all")}{" "}{t.num(rows.length)}</Link></>}
    </p>

    {listed.length === 0
      ? <div className="empty-state">{t("No")}{" "}{showAll ? "" : t("buyable ")}{t("products are missing shipping data.")}</div>
      : <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", minWidth: 820, borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "2px solid currentColor" }}>
                <th style={{ padding: 8 }}>{t("Product")}</th>
                <th style={{ padding: 8 }}>{t("Vendor")}</th>
                <th style={{ padding: 8 }}>{t("Status")}</th>
                <th style={{ padding: 8 }}>{t("Missing")}</th>
                <th style={{ padding: 8 }}>{t("Updated")}</th>
              </tr>
            </thead>
            <tbody>
              {listed.map(({ product, missing, buyable }) => <tr key={product.id} style={{ borderBottom: "1px solid rgba(127,127,127,0.3)", verticalAlign: "top" }}>
                <td style={{ padding: 8 }}>
                  <Link href={`/products/${product.id}`}>{product.name}</Link>
                  {product.sku && <div style={{ fontSize: 12, opacity: 0.75 }}>{t("SKU")}{" "}{product.sku}</div>}
                </td>
                <td style={{ padding: 8 }}>
                  {product.vendor
                    ? <>
                        <Link href={`/vendors/${encodeURIComponent(product.vendor.slug)}`}>{product.vendor.name}</Link>
                        {product.vendor.user?.email && <div style={{ fontSize: 12 }}><a href={`mailto:${product.vendor.user.email}`}>{product.vendor.user.email}</a></div>}
                      </>
                    : "—"}
                </td>
                <td style={{ padding: 8 }}>
                  {buyable
                    ? <strong style={{ color: "#b42318" }}>{t("Buyable: blocked at checkout")}</strong>
                    : `${product.status.toLowerCase()}${product.isApproved ? "" : ", not approved"}${product.stock > 0 ? "" : ", out of stock"}`}
                </td>
                <td style={{ padding: 8 }}>{missing.join(" · ")}</td>
                <td style={{ padding: 8, whiteSpace: "nowrap" }}>{t.date(product.updatedAt, { year: "numeric", month: "numeric", day: "numeric" })}</td>
              </tr>)}
            </tbody>
          </table>
        </div>}
  </main>;
}
