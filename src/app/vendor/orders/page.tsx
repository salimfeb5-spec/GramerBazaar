import { PortalNavigation } from "@/components/PortalNavigation";
import { isCashOnDelivery, paymentMethodLabel, paymentStatusLabel } from "@/lib/payment-methods";
import { requireVendor } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import Link from "next/link";
import Image from "next/image";
import { productImageUrl } from "@/lib/media-urls";
import { MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";
import { getT } from "@/lib/i18n/server";

export default async function VendorOrdersPage() {
  const t = await getT();
  const { vendor } = await requireVendor();
  const items = await prisma.orderItem.findMany({
    where: { vendorId: vendor.id },
    include: {
      product: {
        select: {
          image: true,
          media: {
            where: { type: "IMAGE" },
            select: { id: true },
            orderBy: { position: "asc" },
            take: 1
          }
        }
      },
      order: {
        select: {
          id: true,
          orderNumber: true,
          recipientName: true,
          createdAt: true,
          status: true,
          paymentStatus: true,
          paymentMethod: true,
          paymentProvider: true,
        },
      }
    },
    orderBy: { order: { createdAt: "desc" } },
    take: 100
  });
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Seller studio")}</span>
    <h1>{t("Orders")}</h1>
    <PortalNavigation type="vendor" />
    {!items.length ? <div className="empty-state">{t("Orders that include your products will appear here.")}</div> :
      <div className="vendor-order-list">{items.map((item) => <article className="portal-card vendor-order-card is-clickable" key={item.id}>
        <Image
          className="vendor-order-thumbnail"
          src={productImageUrl(item.productId, item.product.image, 0, item.product.media[0]?.id)}
          alt=""
          width={100}
          height={100}
          unoptimized
        />
        <div className="vendor-order-details">
          <h2><Link className="vendor-order-card-link" href={`/vendor/orders/${item.order.id}`}>{item.productName}</Link></h2>
          <p>{t("Qty:")}{" "}{t.num(item.quantity)}</p>
          <p>{t("Order:")}{" "}{item.order.orderNumber}</p>
          <p>{t("Date:")}{" "}{t.date(item.order.createdAt, { timeZone: MARKET_TIMEZONE, month: "short", day: "numeric", year: "numeric" })}</p>
          <p>{t("Status:")}{" "}{item.order.paymentStatus === "PAID" ? t("Paid") : item.order.status.replaceAll("_", " ")}{isCashOnDelivery(item.order.paymentMethod) && item.order.paymentStatus === "PENDING" ? t(" · Cash on delivery") : ""}</p>
          <p>{t("Payment:")}{" "}{paymentStatusLabel(item.order)} · {paymentMethodLabel(item.order.paymentMethod)}</p>
          <strong>{t.money(Number(item.unitPrice) * item.quantity)}</strong>
        </div>
        <div className="vendor-order-actions">
          <Link className="button-outline" href={`/vendor/orders/${item.order.id}`}>{t("View Order")}</Link>
          <Link className="button-primary" href={`/vendor/orders/${item.order.id}/label`}>{t("Print Label")}</Link>
          <Link className="button-outline" href={`/vendor/orders/${item.order.id}/packing-slip`}>{t("Print order sheet / Download PDF")}</Link>
        </div>
      </article>)}</div>}
  </main>;
}
