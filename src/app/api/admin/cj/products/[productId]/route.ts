import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { guardCjAdmin } from "@/lib/cj/admin-guard";
import { cjLog } from "@/lib/cj/log";
import { setCjProductPrice } from "@/lib/cj/sync";

const schema = z.union([
  z.object({ price: z.number().positive().max(1_000_000) }).strict(),
  z.object({ reset: z.literal(true) }).strict()
]);

/** Admin price control for a CJ product: set a fixed price (locked against sync) or reset to the markup rule. */
export async function PATCH(request: Request, { params }: { params: Promise<{ productId: string }> }) {
  const guard = await guardCjAdmin(request, "price");
  if ("response" in guard) return guard.response;
  const { productId } = await params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Send { price } or { reset: true }." }, { status: 400 });
  try {
    const result = await setCjProductPrice(prisma, productId, parsed.data);
    await cjLog("PRODUCT_SYNC", "INFO", "reset" in parsed.data ? `Price reset to markup rule: $${result.price.toFixed(2)}.` : `Price set by admin: $${result.price.toFixed(2)} (locked).`, { ref: productId, actorId: guard.session.user.id });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not update the price." }, { status: 400 });
  }
}
