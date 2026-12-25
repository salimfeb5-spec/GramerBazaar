import { requireAdmin } from "@/lib/portal-access";
import { PortalNavigation } from "@/components/PortalNavigation";
import { Alert } from "@/components/AdminAlert";
import { CodSettlementActions, CodSettlementForm } from "@/components/PaymentAdmin";
import { prisma } from "@/lib/prisma";
import { COD_COURIERS, COD_SETTLEABLE_STATUSES } from "@/lib/cod-rules";
import { codCollectionStatus } from "@/lib/payment-settings";
import { getT } from "@/lib/i18n/server";
import "../dropbazar/dropbazar.css";

export const dynamic = "force-dynamic";

const taka = (value: number | { toString(): string }) => `৳${Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (value: Date | null) => value ? value.toLocaleDateString("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "medium" }) : "—";
const todayInDhaka = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" });

/** Master Admin only: Cash on Delivery courier settlements. */
export default async function CodSettlementsPage() {
  const t = await getT();
  await requireAdmin({ owner: true });
  const [status, awaiting, settlements] = await Promise.all([
    codCollectionStatus(prisma),
    prisma.order.findMany({
      where: { paymentMethod: "CASH_ON_DELIVERY", paymentStatus: "PENDING", status: { in: [...COD_SETTLEABLE_STATUSES] }, codSettlementLine: { is: null } },
      orderBy: { createdAt: "asc" }, take: 300,
      select: { orderNumber: true, total: true, status: true, createdAt: true, recipientName: true, district: true, shipments: { select: { carrier: true, trackingNumber: true, status: true } } }
    }),
    prisma.codSettlement.findMany({
      orderBy: { createdAt: "desc" }, take: 50,
      include: { lines: { include: { order: { select: { orderNumber: true, paymentStatus: true, status: true } } } } }
    })
  ]);

  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Orders & Customers")}</span>
    <h1>{t("COD Settlements")}</h1>
    <PortalNavigation type="admin" />
    <p>{t("A Cash on Delivery order becomes Paid only after you confirm that GramerBazaar actually received the money from the courier. Delivered status alone never marks an order paid. Vendor payouts are created only after confirmation, then wait for the return window and the payout hold.")}</p>

    <div className="portal-grid">
      <article className="portal-card"><p>{t("Waiting for courier payment")}</p><strong>{status.awaitingCollection}</strong><small>{taka(status.awaitingAmount)}</small></article>
      <article className="portal-card"><p>{t("Settlements to confirm")}</p><strong>{status.settlementsToConfirm}</strong></article>
      <article className="portal-card"><p>{t("Received by GramerBazaar")}</p><strong>{taka(status.confirmedReceived)}</strong><small>{status.confirmedSettlements} {t("confirmed settlements")}</small></article>
      <article className="portal-card"><p>{t("Courier charges (GramerBazaar expense)")}</p><strong>{taka(status.courierCharges)}</strong></article>
    </div>

    <section className="portal-card" style={{ marginTop: 16 }} aria-labelledby="cod-record">
      <h2 id="cod-record">{t("Record a courier settlement")}</h2>
      <CodSettlementForm couriers={COD_COURIERS} today={todayInDhaka()} awaiting={awaiting.map((order) => ({ orderNumber: order.orderNumber, total: Number(order.total) }))} />
    </section>

    <section className="portal-card" style={{ marginTop: 16 }} aria-labelledby="cod-settlements">
      <h2 id="cod-settlements">{t("Settlements")}</h2>
      {settlements.length === 0 ? <p>{t("No settlements yet.")}</p> : <div className="dbz-table-wrap"><table className="dbz-table">
        <thead><tr><th>{t("Reference")}</th><th>{t("Courier")}</th><th>{t("Date")}</th><th>{t("Orders")}</th><th>{t("Collected")}</th><th>{t("Courier charges")}</th><th>{t("Received")}</th><th>{t("Status")}</th><th>{t("Actions")}</th></tr></thead>
        <tbody>{settlements.map((settlement) => {
          const unaccounted = settlement.lines.filter((line) => !line.accountedAt).length;
          return <tr key={settlement.id}>
            <td><strong>{settlement.reference}</strong>{settlement.note ? <><br /><small>{settlement.note}</small></> : null}</td>
            <td>{settlement.courier}</td>
            <td>{day(settlement.settledAt)}</td>
            <td><small>{settlement.status === "VOID" ? (Array.isArray(settlement.voidedLines) ? (settlement.voidedLines as Array<{ orderNumber: string }>).map((line) => line.orderNumber).join(", ") : "—") : settlement.lines.map((line) => line.order.orderNumber).join(", ")}</small></td>
            <td>{taka(settlement.totalCollected)}</td>
            <td>{taka(settlement.totalCharges)}</td>
            <td><strong>{taka(settlement.totalReceived)}</strong></td>
            <td><span className={`dbz-badge ${settlement.status === "CONFIRMED" ? "ok" : settlement.status === "VOID" ? "" : "warn"}`}>{t(settlement.status === "RECORDED" ? "Waiting for confirmation" : settlement.status === "CONFIRMED" ? "Confirmed" : "Voided")}</span>
              {settlement.confirmedAt ? <><br /><small>{day(settlement.confirmedAt)}</small></> : null}{settlement.voidReason ? <><br /><small>{settlement.voidReason}</small></> : null}</td>
            <td><CodSettlementActions settlementId={settlement.id} status={settlement.status} unaccounted={settlement.status === "CONFIRMED" ? unaccounted : 0} reference={settlement.reference} received={Number(settlement.totalReceived)} /></td>
          </tr>;
        })}</tbody>
      </table></div>}
    </section>

    <section className="portal-card" style={{ marginTop: 16 }} aria-labelledby="cod-awaiting">
      <h2 id="cod-awaiting">{t("COD orders waiting for courier payment")}</h2>
      {awaiting.length === 0 ? <p>{t("No shipped or delivered COD orders are waiting for payment.")}</p> : <div className="dbz-table-wrap"><table className="dbz-table">
        <thead><tr><th>{t("Order")}</th><th>{t("Placed")}</th><th>{t("Customer")}</th><th>{t("COD amount")}</th><th>{t("Delivery")}</th><th>{t("Courier / tracking")}</th></tr></thead>
        <tbody>{awaiting.map((order) => <tr key={order.orderNumber}>
          <td><strong>{order.orderNumber}</strong></td><td>{day(order.createdAt)}</td><td>{order.recipientName}{order.district ? <><br /><small>{order.district}</small></> : null}</td>
          <td>{taka(order.total)}</td><td>{t(`status.${order.status}`)}</td>
          <td><small>{order.shipments.map((shipment) => `${shipment.carrier ?? ""} ${shipment.trackingNumber ?? ""}`.trim()).filter(Boolean).join(", ") || "—"}</small></td>
        </tr>)}</tbody>
      </table></div>}
    </section>
    <Alert tone="info">{t("Supplier orders (Dropshipping.com.bd, DropBazar BD) are settled with the supplier separately and never create vendor payouts.")}</Alert>
  </main>;
}
