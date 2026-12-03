import { NextResponse } from "next/server";
import { guardCjAdmin } from "@/lib/cj/admin-guard";
import { getCjCategories } from "@/lib/cj/catalog";
import { cjCall, cjProductToolsBlocked, describeCjError } from "@/lib/cj/service";

export async function GET(request: Request) {
  const guard = await guardCjAdmin(request, "categories", { mutation: false });
  if ("response" in guard) return guard.response;
  const blocked = await cjProductToolsBlocked();
  if (blocked) return NextResponse.json({ error: blocked }, { status: 400 });
  try {
    return NextResponse.json({ categories: await getCjCategories(cjCall) }, { headers: { "Cache-Control": "private, max-age=3600" } });
  } catch (error) {
    return NextResponse.json({ error: describeCjError(error) }, { status: 502 });
  }
}
