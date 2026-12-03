import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { LOCALES } from "@/lib/i18n/config";

/** Saves the signed-in account's language (used for emails and on other devices). */
export async function PATCH(request: Request) {
  const blocked = await protectMutation(request, { key: "account-language", limit: 60, windowMs: 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Sign in to save your language." }, { status: 401 });
  const parsed = z.object({ language: z.enum(LOCALES) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a valid language." }, { status: 400 });
  try {
    await prisma.user.update({ where: { id: session.user.id }, data: { languagePreference: parsed.data.language } });
    return NextResponse.json({ language: parsed.data.language });
  } catch (error) {
    console.error("Could not save language preference.", error);
    return NextResponse.json({ error: "Could not save your language." }, { status: 500 });
  }
}
