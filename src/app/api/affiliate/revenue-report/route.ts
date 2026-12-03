import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { rateLimitRequest } from "@/lib/api-security";
import { affiliateRevenueCsv } from "@/lib/affiliate-report";
import { getAffiliateRevenueRows } from "@/lib/affiliate-revenue";
import { prisma } from "@/lib/prisma";

const reportLimit = 10000;

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== "AFFILIATE") {
    return NextResponse.json({ error: "Affiliate sign-in is required." }, { status: 403 });
  }
  const blocked = await rateLimitRequest(request, { key: "affiliate-revenue-report", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  try {
    const rows = await getAffiliateRevenueRows(prisma, session.user.id, reportLimit + 1);
    if (rows.length > reportLimit) {
      return NextResponse.json({ error: "This account has more than 10,000 attributed items. Contact support for a complete report." }, { status: 413 });
    }
    return new Response(affiliateRevenueCsv(rows), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": "attachment; filename=\"affiliate-gross-sales.csv\"",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch (error) {
    console.error("Affiliate revenue report failed.", error);
    return NextResponse.json({ error: "Could not generate the affiliate revenue report." }, { status: 500 });
  }
}
