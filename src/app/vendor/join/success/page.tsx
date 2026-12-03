import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { BankAccountConnect } from "@/components/BankAccountConnect";
import { vendorBankStatus } from "@/lib/bank-account-status";

export const dynamic = "force-dynamic";

/** Shown after /vendor/join created the account and submitted the first product. */
export default async function VendorJoinSuccessPage() {
  const session = await auth();
  const vendor = session?.user?.id ? await prisma.vendor.findUnique({
    where: { userId: session.user.id },
    select: { name: true, hideEarningsTab: true, stripeAccountId: true, stripePayoutsEnabled: true, products: { orderBy: { createdAt: "desc" }, take: 1, select: { name: true, approvalStatus: true } } }
  }) : null;
  const product = vendor?.products[0];
  return <main className="subpage join-page">
    <section className="join-card join-success" role="status">
      <CheckCircle2 size={56} aria-hidden="true" className="join-success-icon" />
      <h1>Welcome to GramerBazaar.</h1>
      <p className="join-success-message">Welcome to GramerBazaar. Your account has been created successfully and your product has been submitted for admin review.</p>
      {vendor && <dl className="mk-facts join-success-facts">
        <div><dt>Store</dt><dd>{vendor.name}</dd></div>
        {product && <div><dt>Product</dt><dd>{product.name}</dd></div>}
        {product && <div><dt>Status</dt><dd><span className="mk-pill mk-pill-warn">{product.approvalStatus === "PENDING" ? "Pending Approval" : product.approvalStatus === "APPROVED" ? "Approved" : "Not approved"}</span></dd></div>}
      </dl>}
      <p>We usually review new shops within 1–2 business days and email you when your product is live.</p>
      <div className="mk-card-actions join-success-actions">
        <Link className="button-primary" href="/vendor">Open Vendor Dashboard</Link>
        <Link className="button-outline" href="/vendor/products">View my products</Link>
      </div>
    </section>
    {vendor && !vendor.hideEarningsTab && <BankAccountConnect variant="join" status={vendorBankStatus(vendor)} />}
  </main>;
}
