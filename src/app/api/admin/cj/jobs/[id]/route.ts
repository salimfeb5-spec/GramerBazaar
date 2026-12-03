import { NextResponse } from "next/server";
import { z } from "zod";
import { guardCjAdmin } from "@/lib/cj/admin-guard";
import { cancelCjJob, retryCjJob } from "@/lib/cj/jobs";
import { cjLog } from "@/lib/cj/log";
import { prisma } from "@/lib/prisma";

const schema = z.object({ action: z.enum(["retry", "cancel"]) }).strict();

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await guardCjAdmin(request, "job-action", { limit: 300 });
  if ("response" in guard) return guard.response;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid job action." }, { status: 400 });
  const { id } = await params;
  try {
    const done = parsed.data.action === "retry" ? await retryCjJob(prisma, id) : await cancelCjJob(prisma, id);
    if (!done) return NextResponse.json({ error: "The job cannot be changed in its current state." }, { status: 409 });
    await cjLog("AUDIT", "INFO", `Job ${id}: ${parsed.data.action}.`, { ref: id, actorId: guard.session.user.id });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error && /unique|duplicate/i.test(error.message) ? "The same job is already queued." : "Could not change the job.";
    return NextResponse.json({ error: message }, { status: 409 });
  }
}
