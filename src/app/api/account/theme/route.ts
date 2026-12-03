import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Sign in to access your theme." }, { status: 401 });
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { themePreference: true } });
  if (!user) return NextResponse.json({ error: "Account not found." }, { status: 404 });
  return NextResponse.json({ theme: user.themePreference }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(request: Request) {
  const blocked = await protectMutation(request, { key: "account-theme", limit: 60, windowMs: 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Sign in to update your theme." }, { status: 401 });
  const parsed = z.object({ theme: z.enum(["light", "dark"]) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a valid theme." }, { status: 400 });
  try {
    await prisma.user.update({ where: { id: session.user.id }, data: { themePreference: parsed.data.theme } });
    return NextResponse.json({ theme: parsed.data.theme });
  } catch (error) {
    console.error("Could not save theme preference.", error);
    return NextResponse.json({ error: "Could not save your theme preference." }, { status: 500 });
  }
}
