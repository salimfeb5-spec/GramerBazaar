import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { recordManualVendorPayout } from "@/lib/order-payout-workflow";
import { isOwnerRole } from "@/lib/admin-roles";

const manualPayoutSchema = z.object({
  payoutTransactionId: z.string().trim().min(6, "Enter the PayPal/Venmo transaction ID.").max(64).regex(/^[A-Za-z0-9-]+$/, "Transaction IDs contain only letters, numbers and dashes.")
}).strict();

/** Admin records a manual PayPal/Venmo payout sent to the vendor's configured PayPal email or Venmo username. */
export async function POST(request: Request, { params }: { params: Promise<{ payoutId: string }> }) {
  const blocked = await protectMutation(request, { key: "admin-manual-payout", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isOwnerRole(session.user.role)) {
    return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  }
  const parsed = manualPayoutSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Enter the transaction ID." }, { status: 400 });
  const { payoutId } = await params;
  try {
    const payout = await recordManualVendorPayout(payoutId, session.user.id, parsed.data.payoutTransactionId);
    return NextResponse.json({ status: payout.status });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      return NextResponse.json({ error: "That transaction ID is already recorded for another payout." }, { status: 409 });
    }
    console.error("Manual payout recording failed.", { payoutId, error });
    return NextResponse.json({ error: error instanceof Error ? error.message : "Payout could not be recorded." }, { status: 409 });
  }
}
