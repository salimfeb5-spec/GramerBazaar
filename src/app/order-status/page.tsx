import Link from "next/link";
import { GuestOrderLookup } from "@/components/GuestOrderLookup";

/** Track a guest order: we email the order link to the address used at checkout. */
export default function OrderStatusLookupPage() {
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>Track your order</span>
    <h1>Find a guest order</h1>
    <p className="subpage-lead">Checked out as a guest? Enter your order number and email and we&apos;ll email you the link to your order. Have an account? <Link href="/login?callbackUrl=/orders">Sign in</Link> to see all your orders.</p>
    <GuestOrderLookup />
  </main>;
}
