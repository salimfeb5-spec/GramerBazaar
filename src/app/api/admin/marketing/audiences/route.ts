import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { audienceCsv, audienceMembers, AUDIENCES } from "@/lib/audiences";
import { isAdminRole } from "@/lib/admin-roles";

/** CSV export of an audience segment (admins only). */
export async function GET(request: Request) {
  const session = await auth();
  if (!isAdminRole(session?.user?.role)) return NextResponse.json({ error: "Admins only." }, { status: 403 });
  const requested = new URL(request.url).searchParams.get("segment");
  const segment = AUDIENCES.find((value) => value === requested);
  if (!segment) return NextResponse.json({ error: "Unknown segment." }, { status: 400 });
  const members = await audienceMembers(segment, { limit: 5000 });
  return new NextResponse(audienceCsv(members), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="gramerbazaar-${segment.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store"
    }
  });
}
