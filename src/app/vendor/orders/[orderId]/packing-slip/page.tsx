import Link from "next/link";
import Image from "next/image";
import { PackingSlipActions } from "@/components/PackingSlipActions";
import { requireVendor } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/currency";
import { paymentMethodLabel } from "@/lib/payment-methods";
import { MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";

export default async function VendorPackingSlipPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { vendor } = await requireVendor();
  const { orderId } = await params;
  const order = await prisma.order.findFirst({
    where: { id: orderId, items: { some: { vendorId: vendor.id } } },
    select: {
      id: true,
      orderNumber: true,
      createdAt: true,
      recipientName: true,
      addressLine: true,
      addressLine2: true,
      city: true,
      state: true,
      district: true,
      postalCode: true,
      country: true,
      paymentMethod: true,
      items: { where: { vendorId: vendor.id }, orderBy: { productName: "asc" } }
    }
  });
  if (!order) return <main className="subpage"><h1>Order not found</h1><p>This order is not part of your shop.</p><Link href="/vendor/orders">Back to orders</Link></main>;
  return <main className="subpage">
    <div className="packing-slip-screen">
      <header className="packing-slip-header">
        <div className="packing-slip-brand"><Image src="/assets/logo/logo.png" alt="GramerBazaar" width={48} height={48} /><div><strong>GramerBazaar</strong><small>Bangladesh&apos;s online village marketplace</small></div></div>
        <strong className="packing-slip-title">PRINT ORDER SHEET</strong>
      </header>
      <div className="packing-slip-meta"><p><strong>Order number</strong>{order.orderNumber}</p><p><strong>Order date</strong>{order.createdAt.toLocaleDateString(MARKET_LOCALE, { timeZone: MARKET_TIMEZONE })}</p></div>
      <div className="packing-slip-columns">
        <section><h2>Vendor</h2><p>{vendor.name}</p><p>{vendor.addressLine}</p><p>{[vendor.city, vendor.district, vendor.state, vendor.country].filter(Boolean).join(", ")}</p></section>
        <section><h2>Ship to</h2><p>{order.recipientName}</p><p>{order.addressLine}{order.addressLine2 ? `, ${order.addressLine2}` : ""}</p><p>{[order.city, order.district, order.state, order.postalCode, order.country].filter(Boolean).join(", ")}</p></section>
      </div>
      <section className="packing-slip-items"><h2>Purchased products</h2>{order.items.map((item) => <div className="packing-slip-item" key={item.id}><span>{item.productName}</span><span>Qty {item.quantity}</span><span>{formatCurrency(Number(item.unitPrice))}</span></div>)}</section>
      <div className="packing-slip-columns">
        <section><h2>Tracking placeholder</h2><p>Carrier: ____________________</p><p>Tracking: ____________________</p></section>
      </div>
      <p className="packing-slip-payment">Payment method: {paymentMethodLabel(order.paymentMethod)}</p>
      <p className="packing-slip-total">Items total: {formatCurrency(order.items.reduce((sum, item) => sum + Number(item.unitPrice) * item.quantity, 0))}</p>
    </div>
    <PackingSlipActions orderId={order.id} />
  </main>;
}
