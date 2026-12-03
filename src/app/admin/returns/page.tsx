import { PortalNavigation } from "@/components/PortalNavigation";
import { ReturnCaseActions } from "@/components/ReturnCaseActions";
import { requireAdmin } from "@/lib/portal-access";
import { formatCurrency } from "@/lib/currency";
import { prisma } from "@/lib/prisma";
import { DeliveryDisputeActions } from "@/components/DeliveryDisputeActions";
import { getT } from "@/lib/i18n/server";

export default async function AdminReturnsPage() {
  const t = await getT();
  await requireAdmin();
  const [cases, deliveryDisputes, refundedOrders, deliveredOrderCount, returnCount, replacementCount, stripeRefundCount, disputeRefundCount, deliveredLinesTotal, returnedLinesTotal, refundAggregate, disputeRefundAggregate, openCases, deliveryDisputeCount, vendorReturnLines, deliveredLines, vendors, chargebackCount, carrierLossCount, chargebackCases, failedBankPayouts, failedDeliveryReversals, recoveryTotal, failedDeliveryRefunds, failedReturnRefunds, failedReturnReversals] = await Promise.all([
    prisma.returnCase.findMany({
      include: {
        order: { select: { orderNumber: true } },
        orderItem: { select: { productName: true, unitPrice: true } },
        customer: { select: { name: true, email: true } },
        vendor: { select: { name: true } },
        refunds: { select: { amount: true, status: true, transferReversalStatus: true, failureReason: true }, orderBy: { createdAt: "desc" } },
        evidence: { select: { id: true, fileName: true, contentType: true } },
        messages: { include: { sender: { select: { name: true, role: true } } }, orderBy: { createdAt: "asc" } },
        auditEvents: { select: { action: true, createdAt: true }, orderBy: { createdAt: "asc" } }
      },
      orderBy: { createdAt: "desc" },
      take: 500
    }),
    prisma.deliveryDispute.findMany({
      include: {
        order: { select: { id: true, orderNumber: true, status: true, deliveryMarkedAt: true } },
        customer: { select: { name: true, email: true } },
        auditEvents: { select: { action: true, createdAt: true }, orderBy: { createdAt: "asc" } },
        refundRecord: {
          select: {
            amount: true,
            status: true,
            failureReason: true,
            allocations: { select: { vendorId: true, vendorAmount: true, reversalStatus: true, failureReason: true } }
          }
        }
      },
      orderBy: { createdAt: "desc" },
      take: 200
    }),
    prisma.order.count({
      where: {
        OR: [
          { paymentStatus: "REFUNDED" },
          { returnCases: { some: { refunds: { some: { status: "succeeded" } } } } },
          { deliveryDisputes: { some: { refundRecord: { is: { status: "succeeded" } } } } }
        ]
      }
    }),
    prisma.order.count({ where: { status: { in: ["DELIVERED", "RETURN_WINDOW_ACTIVE", "PAYOUT_READY", "PAID_OUT", "COMPLETED", "REFUNDED"] } } }),
    prisma.returnCase.count({ where: { requestType: "RETURN" } }),
    prisma.returnCase.count({ where: { requestType: "REPLACEMENT" } }),
    prisma.stripeRefundRecord.count({ where: { status: "succeeded" } }),
    prisma.deliveryDisputeRefund.count({ where: { status: "succeeded" } }),
    prisma.orderItem.count({ where: { order: { status: { in: ["DELIVERED", "RETURN_WINDOW_ACTIVE", "PAYOUT_READY", "PAID_OUT", "COMPLETED", "REFUNDED"] } } } }),
    prisma.orderItem.count({
      where: {
        order: { status: { in: ["DELIVERED", "RETURN_WINDOW_ACTIVE", "PAYOUT_READY", "PAID_OUT", "COMPLETED", "REFUNDED"] } },
        returnCases: { some: { requestType: "RETURN" } }
      }
    }),
    prisma.stripeRefundRecord.aggregate({ where: { status: "succeeded" }, _sum: { amount: true } }),
    prisma.deliveryDisputeRefund.aggregate({ where: { status: "succeeded" }, _sum: { amount: true } }),
    prisma.deliveryDispute.count({ where: { status: { in: ["OPEN", "MANUAL_REVIEW", "UNDER_REVIEW", "REFUND_APPROVED", "CARRIER_LOSS"] } } }),
    prisma.deliveryDispute.count(),
    prisma.returnCase.groupBy({ by: ["vendorId", "orderItemId"], where: { vendorId: { not: null }, requestType: "RETURN" }, _count: { _all: true } }),
    prisma.orderItem.groupBy({
      by: ["vendorId"],
      where: { vendorId: { not: null }, order: { status: { in: ["DELIVERED", "RETURN_WINDOW_ACTIVE", "PAYOUT_READY", "PAID_OUT", "COMPLETED", "REFUNDED"] } } },
      _count: { _all: true }
    }),
    prisma.vendor.findMany({ where: { returnCases: { some: { requestType: "RETURN" } } }, select: { id: true, name: true } }),
    prisma.stripeChargeDispute.count(),
    prisma.deliveryDisputeAudit.count({ where: { action: "CARRIER_LOSS" } }),
    prisma.stripeChargeDispute.findMany({
      where: { status: { notIn: ["won", "lost", "warning_closed"] } },
      include: { order: { select: { orderNumber: true } } },
      orderBy: { createdAt: "desc" },
      take: 200
    }),
    prisma.stripeBankPayout.findMany({
      where: { status: "failed" },
      include: { vendor: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 100
    }),
    prisma.deliveryDisputeRefundAllocation.findMany({
      where: { reversalStatus: "FAILED" },
      include: { refund: { include: { dispute: { include: { order: { select: { orderNumber: true } } } } } } },
      orderBy: { refund: { createdAt: "desc" } },
      take: 100
    }),
    prisma.vendorWallet.aggregate({ _sum: { recoveryBalance: true } }),
    prisma.deliveryDisputeRefund.count({ where: { status: "failed" } }),
    prisma.stripeRefundRecord.count({ where: { status: "failed" } }),
    prisma.stripeRefundRecord.count({ where: { transferReversalStatus: "FAILED" } })
  ]);
  const refundTotal = Number(refundAggregate._sum.amount ?? 0) + Number(disputeRefundAggregate._sum.amount ?? 0);
  const refundCount = stripeRefundCount + disputeRefundCount;
  const failedRefundCount = failedReturnRefunds + failedDeliveryRefunds;
  const failedReversalCount = failedReturnReversals + failedDeliveryReversals.length;
  const reasonCounts = cases.reduce((counts, item) => counts.set(item.reason, (counts.get(item.reason) ?? 0) + 1), new Map<string, number>());
  const deliveredLineCountByVendor = new Map(deliveredLines.flatMap((item) => item.vendorId ? [[item.vendorId, item._count._all] as const] : []));
  const returnCountByVendor = vendorReturnLines.reduce((counts, item) => {
    if (item.vendorId) counts.set(item.vendorId, (counts.get(item.vendorId) ?? 0) + 1);
    return counts;
  }, new Map<string, number>());
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Marketplace operations")}</span>
    <h1>{t("Returns & disputes")}</h1>
    <PortalNavigation type="admin" />
    <div className="portal-grid">
      {[["Returns", returnCount], ["Replacements", replacementCount], ["Refunds processed", refundCount], ["Delivery disputes", deliveryDisputeCount], ["Chargebacks", chargebackCount], ["Carrier losses", carrierLossCount], ["Open delivery disputes", openCases], ["Returned item-line rate", `${deliveredLinesTotal ? (returnedLinesTotal / deliveredLinesTotal * 100).toFixed(1) : "0.0"}%`], ["Refunded order rate", `${deliveredOrderCount ? (refundedOrders / deliveredOrderCount * 100).toFixed(1) : "0.0"}%`], ["Refund total", t.money(refundTotal)], ["Failed refunds", failedRefundCount], ["Failed transfer reversals", failedReversalCount], ["Vendor recovery balances", t.money(Number(recoveryTotal._sum.recoveryBalance ?? 0))], ["Refunded orders", refundedOrders]].map(([label, value]) => <article className="portal-card" key={label}><p>{label}</p><strong>{value}</strong></article>)}
    </div>
    <h2>{t("Stripe reconciliation queue")}</h2>
    <h3>{t("Active chargebacks")}</h3>
    {!chargebackCases.length ? <div className="empty-state">{t("No active Stripe chargebacks.")}</div> : chargebackCases.map((item) => <article className="portal-card" key={item.id}>
      <p>{item.order?.orderNumber ?? t("Unmatched order")} · {item.stripeDisputeId} · {t.status(item.status)} · {t.status(item.reason)} · {t.money(Number(item.amount))}</p>
      {item.evidenceDueAt && <p>{t("Evidence deadline")}{" "}{t.date(item.evidenceDueAt, { dateStyle: "short", timeStyle: "medium" })}</p>}
    </article>)}
    <h3>{t("Failed transfer reversals")}</h3>
    {!failedDeliveryReversals.length ? <div className="empty-state">{t("No failed delivery-dispute reversals.")}</div> : failedDeliveryReversals.map((item) => <article className="portal-card" key={item.id}>
      <p>{item.refund.dispute.order.orderNumber}{" "}{t("· vendor")}{" "}{item.vendorId ?? t("unknown")} · {t.money(Number(item.vendorAmount))} · {item.failureReason ?? t("No provider failure details.")}</p>
    </article>)}
    <h3>{t("Failed Stripe bank payouts")}</h3>
    {!failedBankPayouts.length ? <div className="empty-state">{t("No failed Stripe bank payouts.")}</div> : failedBankPayouts.map((item) => <article className="portal-card" key={item.id}>
      <p>{item.vendor?.name ?? t("Unmatched vendor")} · {t.money(Number(item.amount))} · {item.failureCode ?? t("Failed")} · {item.failureMessage ?? ""}</p>
    </article>)}
    <article className="portal-card"><h2>{t("Reason statistics")}</h2>{[...reasonCounts].map(([reason, count]) => <p key={reason}>{reason.replaceAll("_", " ")} · {t.num(count)}</p>)}</article>
    <h2>{t("Delivery disputes")}</h2>
    {!deliveryDisputes.length ? <div className="empty-state">{t("No delivery disputes reported.")}</div> :
      <div className="return-case-list">{deliveryDisputes.map((dispute) => <article className="portal-card" key={dispute.id}>
        <div className="return-case-heading"><div><h3>{dispute.order.orderNumber} · {t.status(dispute.reason, dispute.reason.replaceAll("_", " "))}</h3><p>{dispute.customer.name ?? dispute.customer.email} · {t.date(dispute.createdAt, { dateStyle: "short", timeStyle: "medium" })}</p></div><strong>{t.status(dispute.status, dispute.status.replaceAll("_", " "))}</strong></div>
        <p>{dispute.details || t("No additional details.")}</p>
        <p>{t("Vendor marked delivered:")}{" "}{dispute.order.deliveryMarkedAt ? t.date(dispute.order.deliveryMarkedAt, { dateStyle: "medium", timeStyle: "short" }) : t("Unknown")}{" "}{t("· Order status:")}{" "}{t.status(dispute.order.status, dispute.order.status.replaceAll("_", " "))}</p>
        {dispute.resolution && <p>{t("Resolution:")}{" "}{dispute.resolution}</p>}
        <div className="return-timeline">{dispute.auditEvents.map((event, index) => <p key={`${dispute.id}-audit-${index}`}>{event.action.replaceAll("_", " ")} · {t.date(event.createdAt, { dateStyle: "short", timeStyle: "medium" })}</p>)}</div>
        {dispute.refundRecord && <p>{t("Refund")}{" "}{t.money(Number(dispute.refundRecord.amount))} · {t.status(dispute.refundRecord.status)}{dispute.refundRecord.failureReason ? ` · ${dispute.refundRecord.failureReason}` : ""}</p>}
        {dispute.refundRecord?.allocations.map((allocation, index) => <p key={`${dispute.id}-allocation-${index}`}>{t("Vendor")}{" "}{allocation.vendorId ?? t("Marketplace")} · {t.money(Number(allocation.vendorAmount))}{" "}{t("· Transfer reversal")}{" "}{allocation.reversalStatus}{allocation.failureReason ? ` · ${allocation.failureReason}` : ""}</p>)}
        <DeliveryDisputeActions disputeId={dispute.id} status={dispute.status} failedReversal={Boolean(dispute.refundRecord?.allocations.some((allocation) => allocation.reversalStatus === "FAILED"))} />
      </article>)}</div>}
    <h2>{t("Vendor performance")}</h2>
    <div className="portal-grid">{vendors.map((vendor) => {
      const returnCount = returnCountByVendor.get(vendor.id) ?? 0;
      const deliveredCount = deliveredLineCountByVendor.get(vendor.id) ?? 0;
      return <article className="portal-card" key={vendor.id}><h3>{vendor.name}</h3><p>{t("Cases")}{" "}{t.num(returnCount)}{" "}{t("· Delivered product lines")}{" "}{t.num(deliveredCount)}</p><p>{t("Return/case rate")}{" "}{deliveredCount ? `${(returnCount / deliveredCount * 100).toFixed(1)}%` : t("Not enough delivered orders")}</p></article>;
    })}</div>
    {!cases.length ? <div className="empty-state">{t("No return cases recorded.")}</div> :
      <div className="return-case-list">{cases.map((item) => <article className="portal-card" key={item.id}>
        <div className="return-case-heading"><div><h2>{item.orderItem.productName}</h2><p>{item.order.orderNumber} · {item.requestType} · {item.customer.name ?? item.customer.email}</p></div><strong>{t.status(item.status, item.status.replaceAll("_", " "))}</strong></div>
        <p>{t("Vendor:")}{" "}{item.vendor?.name ?? t("Marketplace")}{" "}{t("· Reason:")}{" "}{t.status(item.reason, item.reason.replaceAll("_", " "))}{" "}{t("· Shipping responsibility:")}{" "}{item.shippingResponsibility}</p>
        <p>{t("Refund")}{" "}{t.money(Number(item.refundAmount))}{" "}{t("· Vendor portion")}{" "}{t.money(Number(item.vendorRefundAmount))}{" "}{t("· Commission reversed")}{" "}{t.money(Number(item.commissionReversed))}</p>
        {item.requestType === "REPLACEMENT" && <p>{t("Replacement cost:")}{" "}{t.money(Number(item.replacementCost))}</p>}
        {item.refunds.map((refund, index) => <p key={`${item.id}-refund-${index}`}>{t.status(refund.status)}{" "}{t("· Transfer reversal:")}{" "}{refund.transferReversalStatus}{refund.failureReason ? ` · ${refund.failureReason}` : ""}</p>)}
        {item.evidence.map((file) => <p key={file.id}><a href={`/api/returns/${item.id}/evidence/${file.id}`} target="_blank" rel="noreferrer">{file.contentType.startsWith("video/") ? t("View video") : t("View photo")}: {file.fileName}</a></p>)}
        <div className="return-timeline">{item.auditEvents.map((event, index) => <p key={`${item.id}-event-${index}`}>{event.action.replaceAll("_", " ")} · {t.date(event.createdAt, { dateStyle: "short", timeStyle: "medium" })}</p>)}</div>
        <ReturnCaseActions caseId={item.id} role="ADMIN" status={item.status} requestType={item.requestType} transferReversalFailed={item.refunds.some((refund) => refund.transferReversalStatus === "FAILED")} />
      </article>)}</div>}
  </main>;
}
