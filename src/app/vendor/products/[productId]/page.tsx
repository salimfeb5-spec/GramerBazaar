import { SafeImage } from "@/components/SafeImage";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireVendor } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { productImageUrl } from "@/lib/media-urls";
import { productDescriptionHtml } from "@/lib/rich-text";
import { getT } from "@/lib/i18n/server";

export default async function VendorProductDetailPage({ params }: { params: Promise<{ productId: string }> }) {
  const t = await getT();
  const { vendor } = await requireVendor();
  const { productId } = await params;
  const product = await prisma.product.findFirst({
    where: { id: productId, vendorId: vendor.id },
    include: { category: { select: { name: true } }, productVariants: { orderBy: [{ size: "asc" }, { color: "asc" }] } }
  });
  if (!product) notFound();
  const image = productImageUrl(product.id, product.image);
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Product details")}</span>
    <h1>{product.name}</h1>
    <div className="cart-layout">
      <div className="product-detail-image"><SafeImage src={image} alt={product.name} fill sizes="(max-width: 700px) 100vw, 55vw" style={{ objectFit: "cover" }} /></div>
      <section>
        <p>{product.category.name} · {product.approvalStatus === "PENDING" ? t("Awaiting admin approval") : product.approvalStatus === "REJECTED" ? t("Rejected") : product.status}</p>
        <h2>{t.money(Number(product.price))}</h2>
        <div className="product-description" dangerouslySetInnerHTML={{ __html: productDescriptionHtml(product.description) }} />
        <p>{t.num(product.stock)}{" "}{t("total units in stock")}</p>
        {product.productVariants.length > 0 && <div><h3>{t("Variant inventory")}</h3><ul>{product.productVariants.map((variant) => <li key={variant.id}>{t("Size")}{" "}{variant.size} · {variant.color} · {t.num(variant.stock)}{" "}{t("available")}</li>)}</ul></div>}
        {product.rejectionReason && <p className="notice">{t("Admin feedback:")}{" "}{product.rejectionReason}</p>}
        <Link className="button-primary" href={`/vendor/products/${product.id}/edit`}>{t("Edit product")}</Link>
      </section>
    </div>
  </main>;
}
