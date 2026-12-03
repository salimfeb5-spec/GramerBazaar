import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { recordEmailClick } from "@/lib/email-tracking";

/**
 * Tracked "Open Vendor Dashboard" button in vendor engagement emails. Records the click, then opens
 * /vendor — or, when the vendor is signed out, the login page, which returns to /vendor after sign-in.
 */
export async function GET(request: Request, { params }: { params: Promise<{ trackingId: string }> }) {
  const { trackingId } = await params;
  const target = (await recordEmailClick(trackingId).catch(() => null)) ?? "/vendor";
  const session = await auth().catch(() => null);
  const destination = session?.user?.id ? target : `/login?callbackUrl=${encodeURIComponent(target)}`;
  return NextResponse.redirect(new URL(destination, request.url), 302);
}
