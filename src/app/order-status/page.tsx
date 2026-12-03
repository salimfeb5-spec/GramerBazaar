import Link from "next/link";
import { GuestOrderLookup } from "@/components/GuestOrderLookup";
import { getT } from "@/lib/i18n/server";

/** Track a guest order: we email the order link to the address used at checkout. */
export default async function OrderStatusLookupPage() {
  const t = await getT();
  return <main className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Track your order")}</span>
    <h1>{t("Find a guest order")}</h1>
    <p className="subpage-lead">{t("Checked out as a guest? Enter your order number and email and we'll email you the link to your order. Have an account?")}{" "}<Link href="/login?callbackUrl=/orders">{t("Sign in")}</Link>{" "}{t("to see all your orders.")}</p>
    <GuestOrderLookup />
  </main>;
}
