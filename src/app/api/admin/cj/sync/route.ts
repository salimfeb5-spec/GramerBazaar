import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { guardCjAdmin } from "@/lib/cj/admin-guard";
import { syncCjProducts } from "@/lib/cj/sync";
import { cjCall, cjProductToolsBlocked, describeCjError } from "@/lib/cj/service";

export const maxDuration = 60;

const schema = z.object({
  scope: z.enum(["stock", "price", "details"]),
  productIds: z.array(z.string().min(1).max(64)).max(500).optional(),
  cursor: z.string().max(64).nullable().optional()
}).strict();

/** Manual sync. Time-boxed: the admin page repeats the call with nextCursor until done. */
export async function POST(request: Request) {
  const guard = await guardCjAdmin(request, "sync", { limit: 600 });
  if ("response" in guard) return guard.response;
  const blocked = await cjProductToolsBlocked();
  if (blocked) return NextResponse.json({ error: blocked }, { status: 400 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid sync request." }, { status: 400 });
  try {
    return NextResponse.json(await syncCjProducts({ db: prisma, call: cjCall }, { ...parsed.data, timeBudgetMs: 40_000, actorId: guard.session.user.id }));
  } catch (error) {
    return NextResponse.json({ error: describeCjError(error) }, { status: 502 });
  }
}
