/**
 * ZIP / postal code → city and state, without Google Places (no API key needed).
 * Uses the free Zippopotam.us service (US ZIP codes, Canadian postal code areas). Any failure returns
 * null: the address form simply stays manual, nothing is shown to the user.
 */
import { z } from "zod";
import { normalizePostalCode, normalizeRegion } from "@/lib/address-regions";

export const POSTAL_LOOKUP_COUNTRIES = ["US", "CA"] as const;
export type PostalLookupCountry = (typeof POSTAL_LOOKUP_COUNTRIES)[number];

const responseSchema = z.object({
  places: z.array(z.object({
    "place name": z.string(),
    state: z.string().optional(),
    "state abbreviation": z.string().optional()
  })).min(1)
});

export type PostalLookupResult = { country: PostalLookupCountry; postalCode: string; city: string; state: string; cities: string[] };

const cache = new Map<string, { value: PostalLookupResult | null; expiresAt: number }>();

/** The part of the code the lookup service understands: US 5-digit ZIP, Canadian FSA (first 3). */
export function lookupKey(country: string, value: string) {
  const normalized = normalizePostalCode(country, value);
  if (!normalized) return null;
  if (country === "US") return normalized.slice(0, 5);
  if (country === "CA") return normalized.slice(0, 3);
  return null;
}

export async function lookupPostalCode(country: PostalLookupCountry, value: string, fetcher: typeof fetch = fetch): Promise<PostalLookupResult | null> {
  const key = lookupKey(country, value);
  if (!key) return null;
  const cacheKey = `${country}:${key}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  let result: PostalLookupResult | null = null;
  try {
    const response = await fetcher(`https://api.zippopotam.us/${country.toLowerCase()}/${encodeURIComponent(key)}`, { cache: "no-store", signal: AbortSignal.timeout(3000) });
    if (response.ok) {
      const parsed = responseSchema.safeParse(await response.json().catch(() => null));
      if (parsed.success) {
        const first = parsed.data.places[0];
        const state = normalizeRegion(country, first["state abbreviation"]) ?? normalizeRegion(country, first.state) ?? "";
        const cities = [...new Set(parsed.data.places.map((place) => place["place name"]))].slice(0, 10);
        result = { country, postalCode: normalizePostalCode(country, value) ?? key, city: country === "US" ? first["place name"] : "", state, cities };
      }
    }
  } catch {
    result = null;
  }
  cache.set(cacheKey, { value: result, expiresAt: Date.now() + (result ? 24 : 1) * 60 * 60 * 1000 });
  if (cache.size > 5000) cache.clear();
  return result;
}
