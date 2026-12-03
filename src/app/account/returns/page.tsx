import Link from "next/link";
import { redirect } from "next/navigation";
import { ReturnCaseActions } from "@/components/ReturnCaseActions";
import { auth } from "@/lib/auth";
import { formatCurrency } from "@/lib/currency";
import { prisma } from "@/lib/prisma";
import { getT } from "@/lib/i18n/server";

export default async function CustomerReturnsPage() {
  const t = await getT();
  const session = await auth();
  if (!session?.user?.id) redirect("/login?callbackUrl=/account/returns");
  if (session.user.role !== "CUSTOMER") redirect("/account");
  const cases = await prisma.returnCase.findMany({
    where: { customerId: session.user.id },
    include: {
      order: { select: { orderNumber: true } },
      orderItem: { select: { productName: true, quantity: true, unitPrice: true } },
      evidence: { select: { id: true, fileName: true, contentType: true } },
      messages: { include: { sender: { select: { name: true, role: true } } }, orderBy: { createdAt: "asc" } },
      auditEvents: { select: { action: true, createdAt: true }, orderBy: { createdAt: "asc" } },
      refunds: { select: { amount: true, status: true, failureReason: true }, orderBy: { createdAt: "desc" } }
    },
    orderBy: { createdAt: "desc" }
  });
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Your account")}</span>
    <h1>{t("Return Center")}</h1>
    <p className="subpage-lead">{t("Track return and replacement requests, evidence, messages, and refunds.")}</p>
    <p><Link className="button-outline" href="/orders">{t("Back to orders")}</Link></p>
    {!cases.length ? <div className="empty-state">{t("You have no return or replacement requests.")}</div> :
      <div className="return-case-list">{cases.map((item) => <article className="portal-card" key={item.id}>
        <div className="return-case-heading">
          <div><h2>{item.orderItem.productName}</h2><p>{item.order.orderNumber}{" "}{t("· Qty")}{" "}{t.num(item.quantity)} · {item.requestType.toLowerCase()}</p></div>
          <strong>{t.status(item.status, item.status.replaceAll("_", " "))}</strong>
        </div>
        <p>{t("Reason:")}{" "}{t.status(item.reason, item.reason.replaceAll("_", " ").toLowerCase())}{" "}{t("· Return shipping:")}{" "}{item.shippingResponsibility === "CUSTOMER" ? t("Customer pays") : t("Vendor pays")}</p>
        {item.returnTrackingNumber && <p>{t("Return tracking:")}{" "}{item.returnTrackingNumber}</p>}
        {item.replacementTrackingNumber && <p>{t("Replacement tracking:")}{" "}{item.replacementTrackingNumber}</p>}
        <p>{t("Refunded:")}{" "}{t.money(Number(item.refundAmount))}{" "}{t("· Final item payment:")}{" "}{t.money(Math.max(0, Number(item.orderItem.unitPrice) * item.quantity - Number(item.refundAmount)))}</p>
        {item.evidence.length > 0 && <div className="return-evidence">{item.evidence.map((file) => <a key={file.id} href={`/api/returns/${item.id}/evidence/${file.id}`} target="_blank" rel="noreferrer">{file.contentType.startsWith("video/") ? t("View video") : t("View photo")}: {file.fileName}</a>)}</div>}
        <h3>{t("Case timeline")}</h3>
        <div className="return-timeline">{item.auditEvents.map((event, index) => <p key={`${item.id}-event-${index}`}><strong>{event.action.replaceAll("_", " ")}</strong> · {t.date(event.createdAt, { dateStyle: "short", timeStyle: "medium" })}</p>)}</div>
        {item.refunds.map((refund, index) => <p key={`${item.id}-refund-${index}`}>{t("Refund")}{" "}{t.money(Number(refund.amount))}: {t.status(refund.status)}{refund.failureReason ? ` · ${refund.failureReason}` : ""}</p>)}
        <div className="return-messages">{item.messages.map((message) => <p key={message.id}><strong>{message.sender.name ?? message.sender.role}:</strong> {message.body} <small>{t.date(message.createdAt, { dateStyle: "short", timeStyle: "medium" })}</small></p>)}</div>
        <ReturnCaseActions caseId={item.id} role="CUSTOMER" status={item.status} requestType={item.requestType} />
      </article>)}</div>}
  </main>;
}
