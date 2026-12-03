import { NextResponse } from "next/server";
import { exportAccounts, exportTable } from "@/lib/admin-accounts";
import { parseAccountQuery, parseKind } from "@/lib/admin-accounts-query";
import { prisma } from "@/lib/prisma";
import { requireAdminApi } from "@/lib/social-admin-api";
import { toCsv, toXlsx } from "@/lib/tabular-export";

export async function GET(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { response } = await requireAdminApi();
  if (response) return response;
  const kind = parseKind((await params).kind);
  if (!kind) return NextResponse.json({ error: "Unknown database section." }, { status: 404 });
  const url = new URL(request.url);
  const format = url.searchParams.get("format") ?? "csv";
  if (format !== "csv" && format !== "xlsx") return NextResponse.json({ error: "Format must be csv or xlsx." }, { status: 400 });

  const query = url.searchParams.get("scope") === "all" ? { kind, status: "ANY" as const, sort: "createdAt" as const, dir: "desc" as const } : parseAccountQuery(kind, url.searchParams);
  const rows = await exportAccounts(prisma, query);
  const { headers, cells } = exportTable(kind, rows);
  const filename = `${kind}-${url.searchParams.get("scope") === "all" ? "all" : "filtered"}-${new Date().toISOString().slice(0, 10)}.${format}`;
  const common = { "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (format === "csv") return new NextResponse(toCsv(headers, cells), { headers: { ...common, "Content-Type": "text/csv; charset=utf-8" } });
  return new NextResponse(new Uint8Array(toXlsx(kind === "vendors" ? "Vendors" : "Customers", headers, cells)), {
    headers: { ...common, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }
  });
}
