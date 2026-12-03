import { PortalNavigation } from "@/components/PortalNavigation";
import { ReturnCaseActions } from "@/components/ReturnCaseActions";
import { requireVendor } from "@/lib/portal-access";
import { formatCurrency } from "@/lib/currency";
import { prisma } from "@/lib/prisma";
import { getT } from "@/lib/i18n/server";

function redactContactDetails(value: string) {
  return value
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[contact details redacted]")
    .replace(/\+?\d[\d\s().-]{6,}\d/g, "[contact details redacted]")
    .replace(/\b(?:e-?mail|phone|mobile|text me|call me|reach me|contact me)\b[^.!?\n]*/gi, "[contact details redacted]");
}

export default async function VendorReturnsPage() {
  const t = await getT();
  const { vendor } = await requireVendor();
  const cases = await prisma.returnCase.findMany({
    where: { vendorId: vendor.id },
    include: {
      order: { select: { orderNumber: true, recipientName: true, addressLine: true, addressLine2: true, city: true, state: true, district: true, country: true, postalCode: true } },
      orderItem: { select: { productName: true, unitPrice: true, quantity: true } },
      evidence: { select: { id: true, fileName: true, contentType: true } },
      messages: { include: { sender: { select: { name: true, role: true } } }, orderBy: { createdAt: "asc" } },
      auditEvents: { select: { action: true, createdAt: true }, orderBy: { createdAt: "asc" } },
      refunds: { select: { amount: true, status: true, failureReason: true }, orderBy: { createdAt: "desc" } }
    },
    orderBy: { createdAt: "desc" }
  });
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Seller studio")}</span>
    <h1>{t("Returns & replacements")}</h1>
    <PortalNavigation type="vendor" />
    {!cases.length ? <div className="empty-state">{t("No return or replacement requests.")}</div> :
      <div className="return-case-list">{cases.map((item) => <article className="portal-card" key={item.id}>
        <div className="return-case-heading"><div><h2>{item.orderItem.productName}</h2><p>{item.order.orderNumber}{" "}{t("· Qty")}{" "}{t.num(item.quantity)} · {item.requestType}</p></div><strong>{t.status(item.status, item.status.replaceAll("_", " "))}</strong></div>
        <p>{t("Customer:")}{" "}{item.order.recipientName}</p>
        <p>{t("Ship to:")}{" "}{item.order.recipientName}, {item.order.addressLine}{item.order.addressLine2 ? `, ${item.order.addressLine2}` : ""}, {[item.order.city, item.order.district, item.order.state, item.order.postalCode, item.order.country].filter(Boolean).join(", ")}</p>
        <p>{t("Reason:")}{" "}{t.status(item.reason, item.reason.replaceAll("_", " ").toLowerCase())}{" "}{t("· Return shipping paid by:")}{" "}{item.shippingResponsibility.toLowerCase()}{" "}{t("· Requested value:")}{" "}{t.money(Number(item.orderItem.unitPrice) * item.quantity)}</p>
        {item.requestType === "REPLACEMENT" && <p>{t("Recorded replacement cost:")}{" "}{t.money(Number(item.replacementCost))}</p>}
        {item.returnTrackingNumber && <p>{t("Return tracking:")}{" "}{item.returnTrackingNumber}</p>}
        {item.replacementTrackingNumber && <p>{t("Replacement tracking:")}{" "}{item.replacementTrackingNumber}</p>}
        {item.evidence.map((file) => <p key={file.id}><a href={`/api/returns/${item.id}/evidence/${file.id}`} target="_blank" rel="noreferrer">{file.contentType.startsWith("video/") ? t("View video") : t("View photo")}</a></p>)}
        {item.refunds.map((refund, index) => <p key={`${item.id}-refund-${index}`}>{t("Refund")}{" "}{t.money(Number(refund.amount))}: {t.status(refund.status)}{refund.failureReason ? ` · ${refund.failureReason}` : ""}</p>)}
        <div className="return-timeline">{item.auditEvents.map((event, index) => <p key={`${item.id}-event-${index}`}>{event.action.replaceAll("_", " ")} · {t.date(event.createdAt, { dateStyle: "short", timeStyle: "medium" })}</p>)}</div>
        <div className="return-messages">{item.messages.map((message) => <p key={message.id}><strong>{message.sender.name ?? message.sender.role}:</strong> {redactContactDetails(message.body)}</p>)}</div>
        <ReturnCaseActions caseId={item.id} role="VENDOR" status={item.status} requestType={item.requestType} />
      </article>)}</div>}
  </main>;
}
