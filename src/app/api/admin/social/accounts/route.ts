import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { guardAdminMutation, requireAdminApi } from "@/lib/social-admin-api";
import { getSocialOverview } from "@/lib/social-connection";

const updateSchema = z.object({
  accountId: z.string().min(1).max(100),
  isEnabled: z.boolean().optional(),
  dailyLimit: z.number().int().min(1).max(25).optional()
}).strict().refine((value) => value.isEnabled !== undefined || value.dailyLimit !== undefined, { message: "Nothing to update." });

export async function GET() {
  const { response } = await requireAdminApi();
  if (response) return response;
  return NextResponse.json({ connection: await getSocialOverview(prisma) });
}

export async function PATCH(request: Request) {
  const { response } = await guardAdminMutation(request, "admin-social-account");
  if (response) return response;
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid account update." }, { status: 400 });
  const account = await prisma.socialAccount.findUnique({ where: { id: parsed.data.accountId }, select: { status: true, connection: { select: { status: true } } } });
  if (!account || account.status === "REMOVED") return NextResponse.json({ error: "That social account was not found." }, { status: 404 });
  if (parsed.data.isEnabled && (account.status !== "ACTIVE" || account.connection.status !== "ACTIVE")) {
    return NextResponse.json({ error: "Only healthy accounts on an active connection can be enabled. Reconnect the account first." }, { status: 409 });
  }
  const updated = await prisma.socialAccount.update({
    where: { id: parsed.data.accountId },
    data: { ...(parsed.data.isEnabled !== undefined ? { isEnabled: parsed.data.isEnabled } : {}), ...(parsed.data.dailyLimit !== undefined ? { dailyLimit: parsed.data.dailyLimit } : {}) },
    select: { id: true, isEnabled: true, dailyLimit: true }
  });
  return NextResponse.json({ account: updated });
}
