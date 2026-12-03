import { NextResponse } from "next/server";
import { z } from "zod";
import { protectMutation } from "@/lib/api-security";
import { addressDetails, AddressLookupError, isAddressLookupConfigured } from "@/lib/address-lookup";

const schema = z.object({
  placeId: z.string().trim().min(5).max(300),
  sessionToken: z.string().trim().min(8).max(64)
}).strict();

/** Normalized, validated address fields for a selected suggestion. */
export async function POST(request: Request) {
  if (!isAddressLookupConfigured()) return NextResponse.json({ error: "Address lookup is not configured.", code: "NOT_CONFIGURED" }, { status: 503 });
  const blocked = await protectMutation(request, { key: "address-details", limit: 100, windowMs: 10 * 60 * 1000 });
  if (blocked) return blocked;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid address selection." }, { status: 400 });
  try {
    const { address, issues } = await addressDetails(parsed.data.placeId, parsed.data.sessionToken);
    return NextResponse.json({ address, issues });
  } catch (error) {
    console.error("Address details failed.", error);
    return NextResponse.json({ error: error instanceof AddressLookupError && error.status === 404 ? error.message : "We could not load that address. Enter it manually." }, { status: error instanceof AddressLookupError ? error.status : 502 });
  }
}
