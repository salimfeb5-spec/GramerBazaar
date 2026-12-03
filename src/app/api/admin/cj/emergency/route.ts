import { NextResponse } from "next/server";
import { z } from "zod";
import { guardCjAdmin } from "@/lib/cj/admin-guard";
import { setCjEmergencyStop } from "@/lib/cj/control";
import { prisma } from "@/lib/prisma";

const schema = z.object({ stop: z.boolean(), reason: z.string().trim().max(300).optional(), pauseSales: z.boolean().optional() }).strict();

/** Emergency Disable Switch: stops every CJ call and the job queue; optionally pauses CJ product sales. */
export async function POST(request: Request) {
  const guard = await guardCjAdmin(request, "emergency", { limit: 60 });
  if ("response" in guard) return guard.response;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid emergency switch request." }, { status: 400 });
  const result = await setCjEmergencyStop(prisma, { ...parsed.data, actorId: guard.session.user.id });
  return NextResponse.json({ ok: true, ...result });
}
