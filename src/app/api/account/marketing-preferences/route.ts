import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";

const schema = z.object({ enabled: z.boolean() });

export async function PATCH(request: Request) {
  const blocked = await protectMutation(request, { key: "marketing-preferences", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "CUSTOMER") return NextResponse.json({ error: "Sign in with a customer account." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose an email preference." }, { status: 400 });
  try {
    await prisma.$transaction(async (transaction) => {
      const updated = await transaction.user.updateMany({
        where: { id: session.user.id, role: "CUSTOMER", marketingEmailsEnabled: !parsed.data.enabled },
        data: { marketingEmailsEnabled: parsed.data.enabled }
      });
      if (updated.count) await transaction.marketingPreferenceEvent.create({ data: { userId: session.user.id, enabled: parsed.data.enabled, source: "ACCOUNT" } });
    });
    return NextResponse.json({ enabled: parsed.data.enabled });
  } catch (error) {
    console.error("Marketing preference update failed.", error);
    return NextResponse.json({ error: "Could not update your marketing preferences." }, { status: 500 });
  }
}
