import { guardCjAdmin } from "@/lib/cj/admin-guard";
import { cjProfitCsv, cjProfitReport, parseReportRange } from "@/lib/cj/reports";
import { prisma } from "@/lib/prisma";

export async function GET(request: Request) {
  const guard = await guardCjAdmin(request, "report-export", { mutation: false });
  if ("response" in guard) return guard.response;
  const url = new URL(request.url);
  const range = parseReportRange({ from: url.searchParams.get("from"), to: url.searchParams.get("to") });
  const report = await cjProfitReport(prisma, { ...range, includeSandbox: url.searchParams.get("sandbox") === "1" });
  return new Response(cjProfitCsv(report.detail), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="cj-profit-${range.from.toISOString().slice(0, 10)}.csv"`, "Cache-Control": "no-store" }
  });
}
