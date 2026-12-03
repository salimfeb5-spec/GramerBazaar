import { auth } from "@/lib/auth";
import { rateLimitRequest } from "@/lib/api-security";
import { affiliateLinksCsv } from "@/lib/affiliate-report";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";

const reportLimit = 10000;

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "AFFILIATE") {
    return NextResponse.json({ error: "Affiliate sign-in is required." }, { status: 403 });
  }
  const blocked = await rateLimitRequest(request, { key: "affiliate-report", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  try {
    const rows = await prisma.affiliateLink.findMany({
      where: { userId: session.user.id },
      select: { code: true, clicks: true, createdAt: true, product: { select: { name: true } }, vendor: { select: { name: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: reportLimit + 1
    });
    if (rows.length > reportLimit) {
      return NextResponse.json({ error: "This account has more than 10,000 links. Contact support for a complete report." }, { status: 413 });
    }
    return new Response(affiliateLinksCsv(rows), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": "attachment; filename=\"affiliate-links.csv\"",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch (error) {
    console.error("Affiliate link report failed.", error);
    return NextResponse.json({ error: "Could not generate the affiliate report." }, { status: 500 });
  }
}
