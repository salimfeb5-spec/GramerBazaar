import { NextResponse } from "next/server";
import { z } from "zod";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";

const emailSchema = z.object({ email: z.string().trim().email().max(254) });

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "newsletter", limit: 5, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const parsed = emailSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  try {
    await prisma.newsletterSubscriber.upsert({
      where: { email: parsed.data.email.toLowerCase() },
      update: {},
      create: { email: parsed.data.email.toLowerCase() }
    });
    return NextResponse.json({ subscribed: true });
  } catch (error) {
    console.error("Newsletter signup failed.", error);
    return NextResponse.json({ error: "We could not save your email. Please try again." }, { status: 500 });
  }
}
