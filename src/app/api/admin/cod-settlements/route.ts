import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { CodSettlementError, confirmCodSettlement, reaccountCodSettlement, recordCodSettlement, voidCodSettlement } from "@/lib/cod-settlement";
import { guardPaymentAdmin } from "@/lib/payment-admin-guard";

export const maxDuration = 120;

const amount = z.number().finite().min(0).max(10_000_000);
const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("record"),
    courier: z.string().trim().min(2).max(60),
    reference: z.string().trim().min(3).max(80),
    settledAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    note: z.string().max(500).nullable().optional(),
    lines: z.array(z.object({ orderNumber: z.string().trim().min(3).max(40), amountCollected: amount, courierCharges: amount, amountReceived: amount }).strict()).min(1).max(200)
  }).strict(),
  z.object({ action: z.literal("confirm"), settlementId: z.string().min(1).max(60), confirm: z.literal(true) }).strict(),
  z.object({ action: z.literal("void"), settlementId: z.string().min(1).max(60), reason: z.string().trim().min(3).max(300) }).strict(),
  z.object({ action: z.literal("reaccount"), settlementId: z.string().min(1).max(60) }).strict()
]);

/** Master Admin only: record, confirm, void and re-run accounting of courier COD settlements. */
export async function POST(request: Request) {
  const guard = await guardPaymentAdmin(request, "cod-settlement", { masterOnly: true });
  if ("response" in guard) return guard.response;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid request." }, { status: 400 });
  const input = parsed.data;
  try {
    if (input.action === "record") {
      const settlement = await recordCodSettlement(prisma, { ...input, settledAt: new Date(`${input.settledAt}T12:00:00+06:00`) }, guard.actor.id);
      return NextResponse.json({ ok: true, settlementId: settlement.id });
    }
    if (input.action === "confirm") return NextResponse.json({ ok: true, ...(await confirmCodSettlement(prisma, input.settlementId, guard.actor.id)) });
    if (input.action === "void") return NextResponse.json({ ok: true, ...(await voidCodSettlement(prisma, input.settlementId, guard.actor.id, input.reason)) });
    return NextResponse.json({ ok: true, ...(await reaccountCodSettlement(prisma, input.settlementId)) });
  } catch (error) {
    if (error instanceof CodSettlementError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error("COD settlement action failed.", { action: input.action, error: error instanceof Error ? error.message : error });
    return NextResponse.json({ error: "The settlement could not be saved. Nothing was marked paid unless the confirmation succeeded; reload the page to check." }, { status: 500 });
  }
}
