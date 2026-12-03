import Link from "next/link";
import { readEmailOptOutToken } from "@/lib/email-layout";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/** Vendor weekly-email preference, opened from the link in the email (no sign-in needed). */
export default async function VendorEmailPreferencesPage({ searchParams }: { searchParams: Promise<{ token?: string; saved?: string }> }) {
  const { token = "", saved } = await searchParams;
  const vendorId = readEmailOptOutToken("vendor-engagement", token);
  const vendor = vendorId ? await prisma.vendor.findUnique({ where: { id: vendorId }, select: { name: true, engagementEmailsEnabled: true } }) : null;
  if (!vendor) return <main className="subpage"><h1>Email preferences</h1><p className="notice" role="alert">This link is invalid or has expired. Sign in to your <Link href="/vendor">Vendor Dashboard</Link> and contact support to change email settings.</p></main>;
  return <main className="subpage mk-page">
    <h1>Weekly seller emails</h1>
    <p className="subpage-lead">{vendor.name}</p>
    {saved && <p role="status" className="mk-feedback">{saved === "off" ? "Done — you will not get the weekly reminder emails anymore." : "Weekly reminder emails are on again."}</p>}
    <section className="form-card">
      <p>Weekly reminders to add new products are <strong>{vendor.engagementEmailsEnabled ? "on" : "off"}</strong>. Order, payout and account emails are not affected.</p>
      <form method="post" action="/api/vendor/email-preferences">
        <input type="hidden" name="token" value={token} />
        <input type="hidden" name="action" value={vendor.engagementEmailsEnabled ? "off" : "on"} />
        <button type="submit" className={vendor.engagementEmailsEnabled ? "button-outline" : "button-primary"}>{vendor.engagementEmailsEnabled ? "Stop weekly emails" : "Turn weekly emails back on"}</button>
      </form>
      <p style={{ marginTop: 16 }}><Link href="/vendor">Open Vendor Dashboard</Link></p>
    </section>
  </main>;
}
