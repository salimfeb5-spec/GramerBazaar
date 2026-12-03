/**
 * Address autocomplete via Google Places API (New): Autocomplete + Place Details.
 * Server-only: the API key never reaches the browser (requests go through /api/address/*).
 *
 * Environment: GOOGLE_PLACES_API_KEY (Places API (New) enabled; restrict the key to that API).
 */
import { z } from "zod";
import { addressCountries, normalizeDistrict, normalizePostalCode, normalizeRegion } from "@/lib/address-regions";

/** Countries with address autocomplete. */
export const AUTOCOMPLETE_COUNTRIES = ["US", "CA", "BD"] as const;
export type AutocompleteCountry = (typeof AUTOCOMPLETE_COUNTRIES)[number];

export function isAddressLookupConfigured() {
  return Boolean(process.env.GOOGLE_PLACES_API_KEY);
}

export class AddressLookupError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "AddressLookupError";
  }
}

const autocompleteSchema = z.object({
  suggestions: z.array(z.object({
    placePrediction: z.object({
      placeId: z.string(),
      text: z.object({ text: z.string() }).optional(),
      structuredFormat: z.object({
        mainText: z.object({ text: z.string() }).optional(),
        secondaryText: z.object({ text: z.string() }).optional()
      }).optional()
    }).optional()
  })).optional()
});

export type AddressSuggestion = { placeId: string; primary: string; secondary: string; text: string };

async function googleFetch(url: string, init: RequestInit) {
  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key) throw new AddressLookupError("Address lookup is not configured.", 503);
  const headers = new Headers(init.headers);
  headers.set("X-Goog-Api-Key", key);
  return fetch(url, { ...init, headers, cache: "no-store", signal: AbortSignal.timeout(5000) });
}

/** Address predictions for what the user has typed so far. */
export async function autocompleteAddress(input: string, countries: readonly AutocompleteCountry[], sessionToken: string): Promise<AddressSuggestion[]> {
  const body = (withTypes: boolean) => JSON.stringify({
    input,
    sessionToken,
    includedRegionCodes: countries.map((country) => country.toLowerCase()),
    languageCode: "en",
    // Street-level results only (no businesses, cities or regions).
    ...(withTypes ? { includedPrimaryTypes: ["street_address", "premise", "subpremise", "route"] } : {})
  });
  const request = (withTypes: boolean) => googleFetch("https://places.googleapis.com/v1/places:autocomplete", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-FieldMask": "suggestions.placePrediction.placeId,suggestions.placePrediction.text,suggestions.placePrediction.structuredFormat"
    },
    body: body(withTypes)
  });
  const toSuggestions = async (response: Response) => {
    if (!response.ok) throw new AddressLookupError(`Address suggestions failed (HTTP ${response.status}).`, 502);
    const parsed = autocompleteSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new AddressLookupError("Address suggestions returned an unexpected response.", 502);
    return (parsed.data.suggestions ?? []).flatMap(({ placePrediction }) => placePrediction ? [{
      placeId: placePrediction.placeId,
      primary: placePrediction.structuredFormat?.mainText?.text ?? placePrediction.text?.text ?? "",
      secondary: placePrediction.structuredFormat?.secondaryText?.text ?? "",
      text: placePrediction.text?.text ?? ""
    }] : []);
  };
  // ZIP codes ("19082") and town names ("Upper Darby") are not street addresses: search without the
  // street-only filter too, so they suggest the area and fill city / state / ZIP / country.
  const areaQuery = isAreaQuery(input);
  let street: AddressSuggestion[] = [];
  if (!areaQuery) {
    const response = await request(true);
    // Some accounts/regions reject the type filter; fall back to the unfiltered search.
    if (response.status !== 400) street = await toSuggestions(response);
  }
  if (street.length >= 4) return street.slice(0, 6);
  const broad = await toSuggestions(await request(false));
  const seen = new Set(street.map((suggestion) => suggestion.placeId));
  return [...street, ...broad.filter((suggestion) => !seen.has(suggestion.placeId))].slice(0, 6);
}

/** True for a bare ZIP / postal code or a place name without a house number. */
export function isAreaQuery(input: string) {
  const value = input.trim();
  if (/^\d{5}(-\d{4})?$/.test(value)) return true; // US ZIP
  if (/^[A-Za-z]\d[A-Za-z][ -]?\d[A-Za-z]\d$/.test(value)) return true; // Canadian postal code
  if (/^\d{4}$/.test(value)) return true; // Bangladesh postal code
  return !/\d/.test(value); // "Upper Darby", "Dhaka"
}

const componentSchema = z.object({ longText: z.string().optional(), shortText: z.string().optional(), types: z.array(z.string()).optional() });
const detailsSchema = z.object({
  formattedAddress: z.string().optional(),
  addressComponents: z.array(componentSchema).optional()
});

export type AddressComponent = z.infer<typeof componentSchema>;

export type NormalizedAddress = {
  addressLine: string;
  addressLine2: string;
  city: string;
  state: string;
  district: string;
  postalCode: string;
  country: string;
  formattedAddress: string;
};

export type AddressIssue = "addressLine" | "city" | "state" | "postalCode" | "country";

/**
 * Turn Google address components into our address fields, normalized to the values our forms and
 * database use: full region names from our lists, canonical postal codes, ISO country codes.
 */
export function normalizeGoogleAddress(components: AddressComponent[], formattedAddress = ""): { address: NormalizedAddress; issues: AddressIssue[] } {
  const find = (type: string) => components.find((component) => component.types?.includes(type));
  const long = (type: string) => find(type)?.longText?.trim() ?? "";
  const short = (type: string) => find(type)?.shortText?.trim() ?? "";
  const country = short("country").toUpperCase();
  const streetNumber = long("street_number");
  // Short route names match what people write on parcels: "Copley Rd", not "Copley Road".
  const route = short("route") || long("route");
  const premise = long("premise");
  const streetLine = [streetNumber, route].filter(Boolean).join(" ") || premise || long("neighborhood") || long("sublocality_level_1");
  const city = long("locality") || long("postal_town") || long("sublocality_level_1") || long("administrative_area_level_3") || (country === "BD" ? "" : long("administrative_area_level_2"));
  const regionRaw = long("administrative_area_level_1") || short("administrative_area_level_1");
  const state = normalizeRegion(country, regionRaw) ?? normalizeRegion(country, short("administrative_area_level_1")) ?? "";
  const district = normalizeDistrict(country, state, long("administrative_area_level_2")) ?? "";
  const bdCity = country === "BD" ? city || district : city;
  const postalCode = normalizePostalCode(country, long("postal_code")) ?? "";
  const address: NormalizedAddress = {
    addressLine: streetLine,
    addressLine2: long("subpremise") ? `Unit ${long("subpremise")}` : "",
    city: bdCity,
    state,
    district,
    postalCode,
    country,
    formattedAddress
  };
  const issues: AddressIssue[] = [];
  if (!(AUTOCOMPLETE_COUNTRIES as readonly string[]).includes(country) || !(country in addressCountries)) issues.push("country");
  if (address.addressLine.length < 5) issues.push("addressLine");
  if (address.city.length < 2) issues.push("city");
  if (!address.state) issues.push("state");
  if (!address.postalCode && country !== "BD") issues.push("postalCode");
  return { address, issues };
}

/** Full, normalized address for a selected suggestion. Ends the autocomplete session (billing). */
export async function addressDetails(placeId: string, sessionToken: string) {
  const response = await googleFetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?sessionToken=${encodeURIComponent(sessionToken)}&languageCode=en`, {
    method: "GET",
    headers: { "X-Goog-FieldMask": "addressComponents,formattedAddress" }
  });
  if (response.status === 404) throw new AddressLookupError("That address is no longer available. Please search again.", 404);
  if (!response.ok) throw new AddressLookupError(`Address details failed (HTTP ${response.status}).`, 502);
  const parsed = detailsSchema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new AddressLookupError("Address details returned an unexpected response.", 502);
  return normalizeGoogleAddress(parsed.data.addressComponents ?? [], parsed.data.formattedAddress ?? "");
}
