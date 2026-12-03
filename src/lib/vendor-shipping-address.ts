/**
 * Vendor ship-from address rules.
 * Street, city, division/state and country are REQUIRED for every vendor; a postal code is
 * required outside Bangladesh (Bangladeshi couriers do not need one). Shared by:
 *   - vendor registration (form + /api/vendor/apply)
 *   - vendor profile (form + /api/account/profile)
 *   - vendor dashboard + product form warnings
 *   - product save APIs (paid-shipping products are refused without a full address)
 *   - checkout (names the exact missing field) and the admin readiness report
 * Pure functions: safe to import in server and client code.
 */
export type VendorShippingAddress = {
  addressLine?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  countryCode?: string | null;
};

export type VendorAddressField = "addressLine" | "city" | "state" | "postalCode" | "country";

/** Labels shown to vendors ("Missing: ZIP Code, Street Address"). */
export const vendorAddressFieldLabels: Record<VendorAddressField, string> = {
  addressLine: "Street Address",
  city: "City",
  state: "Division / State",
  postalCode: "Postal Code",
  country: "Country"
};

const blank = (value: string | null | undefined) => !value || !value.trim();
/** Postal codes are optional for Bangladeshi addresses. */
const postalRequired = (country: string | null | undefined) => (country ?? "").trim().toUpperCase() !== "BD";

/** Required fields that are empty, as vendor-facing labels. */
export function vendorShippingAddressMissingFields(vendor: VendorShippingAddress | null | undefined): string[] {
  if (!vendor) return Object.values(vendorAddressFieldLabels);
  const missing: string[] = [];
  if (blank(vendor.addressLine)) missing.push(vendorAddressFieldLabels.addressLine);
  if (blank(vendor.city)) missing.push(vendorAddressFieldLabels.city);
  if (blank(vendor.state)) missing.push(vendorAddressFieldLabels.state);
  if (postalRequired(vendor.countryCode) && blank(vendor.postalCode)) missing.push(vendorAddressFieldLabels.postalCode);
  if (blank(vendor.countryCode)) missing.push(vendorAddressFieldLabels.country);
  return missing;
}

/** Checkout / admin wording: "Vendor postal code missing". */
export function vendorShippingAddressProblems(vendor: VendorShippingAddress | null | undefined): string[] {
  if (!vendor) return ["Vendor address missing"];
  const problems: string[] = [];
  if (blank(vendor.addressLine)) problems.push("Vendor street address missing");
  if (blank(vendor.city)) problems.push("Vendor city missing");
  if (blank(vendor.state)) problems.push("Vendor division/state missing");
  if (postalRequired(vendor.countryCode) && blank(vendor.postalCode)) problems.push("Vendor postal code missing");
  if (blank(vendor.countryCode)) problems.push("Vendor country missing");
  return problems;
}

/**
 * Field-by-field validation for forms and APIs. Returns {} when valid.
 * US ZIP codes must be 5 digits or ZIP+4; Bangladeshi postal codes (optional) are 4 digits.
 */
export function validateVendorShippingAddress(input: {
  addressLine?: unknown;
  city?: unknown;
  state?: unknown;
  postalCode?: unknown;
  country?: unknown;
}): Partial<Record<VendorAddressField, string>> {
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const addressLine = text(input.addressLine);
  const city = text(input.city);
  const state = text(input.state);
  const postalCode = text(input.postalCode);
  const country = text(input.country).toUpperCase();
  const errors: Partial<Record<VendorAddressField, string>> = {};

  if (!addressLine) errors.addressLine = "Street Address is required.";
  else if (addressLine.length < 5) errors.addressLine = "Enter the full street address (at least 5 characters).";
  else if (addressLine.length > 250) errors.addressLine = "Street Address must be 250 characters or fewer.";

  if (!city) errors.city = "City is required.";
  else if (city.length < 2 || city.length > 100) errors.city = "Enter a city between 2 and 100 characters.";

  if (!state) errors.state = "Division / State is required.";
  else if (state.length > 100) errors.state = "Division / State must be 100 characters or fewer.";

  if (!country) errors.country = "Country is required.";
  else if (!/^[A-Z]{2}$/.test(country)) errors.country = "Choose a country.";

  if (!postalCode) { if (postalRequired(country)) errors.postalCode = "Postal Code is required."; }
  else if (country === "BD" && !/^\d{4}$/.test(postalCode)) errors.postalCode = "Enter a 4-digit Bangladeshi postal code (for example 1207).";
  else if (country === "US" && !/^\d{5}(-\d{4})?$/.test(postalCode)) errors.postalCode = "Enter a 5-digit US ZIP Code (for example 19111 or 19111-1234).";
  else if (postalCode.length < 2 || postalCode.length > 20) errors.postalCode = "Enter a postal code between 2 and 20 characters.";

  return errors;
}

/** One sentence for API errors: "Missing or invalid: Postal Code, Division / State." */
export function vendorAddressErrorSummary(errors: Partial<Record<VendorAddressField, string>>) {
  const fields = (Object.keys(errors) as VendorAddressField[]).map((field) => vendorAddressFieldLabels[field]);
  return fields.length ? `Complete your shipping address. Missing or invalid: ${fields.join(", ")}.` : "";
}
