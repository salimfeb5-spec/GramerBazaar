import { NextResponse } from "next/server";
import { z } from "zod";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { analyticsPath } from "@/lib/analytics-path";

const visitSchema = z.object({
  visitorId: z.string().uuid(),
  page: z.string().min(1).max(500).startsWith("/").refine((value) => !value.startsWith("//") && !value.includes("?") && !value.includes("#"))
});

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "page-visit", limit: 300, windowMs: 60 * 1000 });
  if (blocked) return blocked;
  const parsed = visitSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid visit." }, { status: 400 });
  try {
    await prisma.pageVisit.create({ data: { visitorId: parsed.data.visitorId, page: analyticsPath(parsed.data.page) } });
    return NextResponse.json({ recorded: true }, { status: 201 });
  } catch (error) {
    console.error("Could not record page visit.", error);
    return NextResponse.json({ error: "Could not record page visit." }, { status: 500 });
  }
}
