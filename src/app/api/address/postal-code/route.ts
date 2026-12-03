import { NextResponse } from "next/server";
import { rateLimitRequest } from "@/lib/api-security";
import { lookupPostalCode, POSTAL_LOOKUP_COUNTRIES } from "@/lib/postal-lookup";

/**
 * GET /api/address/postal-code?country=US&code=19082 → { city, state } or { found: false }.
 * Works without Google Places. Never errors to the form: unknown codes and outages return found:false.
 */
export async function GET(request: Request) {
  const blocked = await rateLimitRequest(request, { key: "postal-code-lookup", limit: 120, windowMs: 10 * 60 * 1000 });
  if (blocked) return NextResponse.json({ found: false }, { status: 200 });
  const params = new URL(request.url).searchParams;
  const country = POSTAL_LOOKUP_COUNTRIES.find((value) => value === params.get("country")?.toUpperCase());
  const code = params.get("code")?.slice(0, 12) ?? "";
  if (!country || !code) return NextResponse.json({ found: false });
  const result = await lookupPostalCode(country, code);
  return NextResponse.json(result ? { found: true, ...result } : { found: false }, { headers: { "Cache-Control": "public, max-age=86400" } });
}
