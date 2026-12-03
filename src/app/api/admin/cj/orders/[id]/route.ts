import { NextResponse } from "next/server";
import { z } from "zod";
import { guardCjAdmin } from "@/lib/cj/admin-guard";
import { cjOperationsBlocked } from "@/lib/cj/control";
import { approveCjOrder, cancelCjOrder, CjOrderActionError, payCjOrder, retryCjOrderCreation, syncCjOrder } from "@/lib/cj/orders";
import { cjOrderDeps } from "@/lib/cj/runtime";
import { describeCjError } from "@/lib/cj/service";
import { prisma } from "@/lib/prisma";

export const maxDuration = 60;

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve") }).strict(),
  z.object({ action: z.literal("pay"), confirmAmount: z.number().nonnegative().max(100_000), allowLoss: z.boolean().optional() }).strict(),
  z.object({ action: z.literal("cancel") }).strict(),
  z.object({ action: z.literal("resync") }).strict(),
  z.object({ action: z.literal("retry") }).strict()
]);

/** Admin CJ order actions. Pay is the only route in the codebase that spends CJ wallet money. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await guardCjAdmin(request, "order-action", { limit: 300 });
  if ("response" in guard) return guard.response;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid CJ order action." }, { status: 400 });
  const { id } = await params;
  const actorId = guard.session.user.id;
  const action = parsed.data;
  // Actions that talk to CJ are blocked by the kill switches; approve/retry only touch our database.
  if (action.action === "pay" || action.action === "cancel" || action.action === "resync") {
    const blocked = await cjOperationsBlocked(prisma);
    if (blocked) return NextResponse.json({ error: blocked }, { status: 409 });
  }
  const deps = cjOrderDeps();
  try {
    const result = action.action === "approve" ? await approveCjOrder(deps, id, actorId)
      : action.action === "pay" ? await payCjOrder(deps, id, actorId, { confirmAmount: action.confirmAmount, allowLoss: action.allowLoss })
      : action.action === "cancel" ? await cancelCjOrder(deps, id, actorId)
      : action.action === "retry" ? await retryCjOrderCreation(deps, id, actorId)
      : await syncCjOrder(deps, id);
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    if (error instanceof CjOrderActionError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: describeCjError(error) }, { status: 502 });
  }
}
