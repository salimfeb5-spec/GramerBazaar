import { NextResponse } from "next/server";
import { z } from "zod";
import { protectMutation } from "@/lib/api-security";
import { AddressLookupError, AUTOCOMPLETE_COUNTRIES, autocompleteAddress, isAddressLookupConfigured } from "@/lib/address-lookup";

const schema = z.object({
  input: z.string().trim().min(3).max(200),
  sessionToken: z.string().trim().min(8).max(64),
  country: z.string().trim().toUpperCase().max(2).optional()
}).strict();

/** Address suggestions (Google Places proxy; same-origin and rate limited). */
export async function POST(request: Request) {
  // Google Places is optional: without a key the form stays manual (ZIP → city/state still works).
  if (!isAddressLookupConfigured()) return NextResponse.json({ suggestions: [], unavailable: true });
  const blocked = await protectMutation(request, { key: "address-autocomplete", limit: 300, windowMs: 10 * 60 * 1000 });
  if (blocked) return blocked;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ suggestions: [] });
  const selected = AUTOCOMPLETE_COUNTRIES.find((country) => country === parsed.data.country);
  if (parsed.data.country && !selected) return NextResponse.json({ suggestions: [], unsupported: true });
  try {
    const suggestions = await autocompleteAddress(parsed.data.input, selected ? [selected] : AUTOCOMPLETE_COUNTRIES, parsed.data.sessionToken);
    return NextResponse.json({ suggestions });
  } catch (error) {
    console.error("Address autocomplete failed.", error);
    return NextResponse.json({ error: "Address suggestions are unavailable right now. Enter your address manually." }, { status: error instanceof AddressLookupError ? error.status : 502 });
  }
}
