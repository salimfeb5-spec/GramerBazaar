import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { guardCjAdmin } from "@/lib/cj/admin-guard";
import { CjImportError, importCjProduct } from "@/lib/cj/import";
import { cjCall, cjProductToolsBlocked, describeCjError } from "@/lib/cj/service";
import { MARKET_CURRENCY } from "@/lib/market";

export const maxDuration = 60;

const schema = z.object({
  pid: z.string().trim().regex(/^[A-Za-z0-9-]{6,64}$/, "Invalid CJ product id."),
  categoryId: z.string().trim().max(64).nullable().optional(),
  draft: z.boolean().optional()
}).strict();

/** Imports one CJ product. Bulk import = the admin page calls this once per selected product. */
export async function POST(request: Request) {
  const guard = await guardCjAdmin(request, "import", { limit: 600 });
  if ("response" in guard) return guard.response;
  // CJ prices are in USD; import converts them to Taka with the exchange rate in CJ Settings
  // (supplier cost kept in USD and BDT). Conversion only targets a Taka marketplace.
  if (MARKET_CURRENCY !== "BDT") return NextResponse.json({ error: `CJ import converts USD prices to Taka (BDT), but the marketplace currency is ${MARKET_CURRENCY}.`, code: "CURRENCY_UNSUPPORTED" }, { status: 400 });
  const blocked = await cjProductToolsBlocked();
  if (blocked) return NextResponse.json({ error: blocked }, { status: 400 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid import request." }, { status: 400 });
  try {
    const result = await importCjProduct({ db: prisma, call: cjCall }, { ...parsed.data, actorId: guard.session.user.id });
    return NextResponse.json({ imported: true, ...result }, { status: 201 });
  } catch (error) {
    if (error instanceof CjImportError) {
      const status = error.code === "ALREADY_IMPORTED" || error.code.startsWith("DUPLICATE") ? 409 : 422;
      return NextResponse.json({ error: error.message, code: error.code, productId: error.productId }, { status });
    }
    return NextResponse.json({ error: describeCjError(error) }, { status: 502 });
  }
}
