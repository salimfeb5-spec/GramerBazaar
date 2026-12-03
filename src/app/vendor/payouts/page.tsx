import { redirect } from "next/navigation";
import { requireVendor } from "@/lib/portal-access";
import { redirectIfEarningsHidden } from "@/lib/earnings-visibility";

export const dynamic = "force-dynamic";

/** /vendor/payouts: payouts live on the Earnings page. Hidden-earnings vendors go back to the dashboard. */
export default async function VendorPayoutsPage() {
  const { session } = await requireVendor();
  await redirectIfEarningsHidden(session.user.id, "/vendor/payouts");
  redirect("/vendor/earnings#payouts");
}
