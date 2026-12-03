import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { resolveSellDestination } from "@/lib/vendor-onboarding";

export const dynamic = "force-dynamic";

/** Target of every "Sell on GramerBazaar" / "Start Selling" / "Become a seller" link. Never renders. */
export default async function SellPage() {
  const session = await auth();
  redirect(await resolveSellDestination(session?.user?.id || null, session?.user?.role));
}
