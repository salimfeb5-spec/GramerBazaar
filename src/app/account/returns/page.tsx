import Link from "next/link";
import { redirect } from "next/navigation";
import { ReturnCaseActions } from "@/components/ReturnCaseActions";
import { auth } from "@/lib/auth";
import { formatCurrency } from "@/lib/currency";
import { prisma } from "@/lib/prisma";

export default async function CustomerReturnsPage() {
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
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Your account</span>
    <h1>Return Center</h1>
    <p className="subpage-lead">Track return and replacement requests, evidence, messages, and refunds.</p>
    <p><Link className="button-outline" href="/orders">Back to orders</Link></p>
    {!cases.length ? <div className="empty-state">You have no return or replacement requests.</div> :
      <div className="return-case-list">{cases.map((item) => <article className="portal-card" key={item.id}>
        <div className="return-case-heading">
          <div><h2>{item.orderItem.productName}</h2><p>{item.order.orderNumber} · Qty {item.quantity} · {item.requestType.toLowerCase()}</p></div>
          <strong>{item.status.replaceAll("_", " ")}</strong>
        </div>
        <p>Reason: {item.reason.replaceAll("_", " ").toLowerCase()} · Return shipping: {item.shippingResponsibility === "CUSTOMER" ? "Customer pays" : "Vendor pays"}</p>
        {item.returnTrackingNumber && <p>Return tracking: {item.returnTrackingNumber}</p>}
        {item.replacementTrackingNumber && <p>Replacement tracking: {item.replacementTrackingNumber}</p>}
        <p>Refunded: {formatCurrency(Number(item.refundAmount))} · Final item payment: {formatCurrency(Math.max(0, Number(item.orderItem.unitPrice) * item.quantity - Number(item.refundAmount)))}</p>
        {item.evidence.length > 0 && <div className="return-evidence">{item.evidence.map((file) => <a key={file.id} href={`/api/returns/${item.id}/evidence/${file.id}`} target="_blank" rel="noreferrer">{file.contentType.startsWith("video/") ? "View video" : "View photo"}: {file.fileName}</a>)}</div>}
        <h3>Case timeline</h3>
        <div className="return-timeline">{item.auditEvents.map((event, index) => <p key={`${item.id}-event-${index}`}><strong>{event.action.replaceAll("_", " ")}</strong> · {event.createdAt.toLocaleString()}</p>)}</div>
        {item.refunds.map((refund, index) => <p key={`${item.id}-refund-${index}`}>Refund {formatCurrency(Number(refund.amount))}: {refund.status}{refund.failureReason ? ` · ${refund.failureReason}` : ""}</p>)}
        <div className="return-messages">{item.messages.map((message) => <p key={message.id}><strong>{message.sender.name ?? message.sender.role}:</strong> {message.body} <small>{message.createdAt.toLocaleString()}</small></p>)}</div>
        <ReturnCaseActions caseId={item.id} role="CUSTOMER" status={item.status} requestType={item.requestType} />
      </article>)}</div>}
  </main>;
}
