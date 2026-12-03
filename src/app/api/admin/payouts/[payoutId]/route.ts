import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { isOwnerRole } from "@/lib/admin-roles";

export async function PATCH(request: Request, { params }: { params: Promise<{ payoutId: string }> }) {
  const blocked = await protectMutation(request, { key: "admin-payout-reconciliation", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isOwnerRole(session.user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const { payoutId } = await params;
  try {
    await prisma.$transaction(async (transaction) => {
      const payout = await transaction.vendorPayout.findUnique({ where: { id: payoutId } });
      if (!payout || payout.status !== "WALLET_ERROR") throw new Error("This payout is not awaiting wallet reconciliation.");
      const walletUpdated = await transaction.vendorWallet.updateMany({
        where: { vendorId: payout.vendorId, pendingBalance: { gte: payout.amount } },
        data: {
          pendingBalance: { decrement: payout.amount },
          availableBalance: { increment: payout.amount }
        }
      });
      if (walletUpdated.count !== 1) throw new Error("The held wallet balance is still insufficient. Review the vendor ledger before retrying.");
      const payoutUpdated = await transaction.vendorPayout.updateMany({
        where: { id: payoutId, status: "WALLET_ERROR" },
        data: { status: "READY" }
      });
      if (payoutUpdated.count !== 1) throw new Error("Payout status changed before reconciliation completed.");
    });
    return NextResponse.json({ status: "READY" });
  } catch (error) {
    if (error instanceof Error && (error.message.includes("not awaiting") || error.message.includes("insufficient") || error.message.includes("status changed"))) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error("Could not reconcile vendor payout wallet.", error);
    return NextResponse.json({ error: "Wallet reconciliation failed." }, { status: 500 });
  }
}
