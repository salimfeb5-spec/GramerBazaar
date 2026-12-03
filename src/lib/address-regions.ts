export const addressCountries = {
  US: "United States", BD: "Bangladesh", IN: "India", PK: "Pakistan",
  CA: "Canada", GB: "United Kingdom", AU: "Australia"
} as const;

const regions: Record<string, string[]> = {
  US: "Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|District of Columbia|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming|American Samoa|Guam|Northern Mariana Islands|Puerto Rico|U.S. Virgin Islands|United States Minor Outlying Islands".split("|"),
  BD: "Barishal|Chattogram|Dhaka|Khulna|Mymensingh|Rajshahi|Rangpur|Sylhet".split("|"),
  IN: "Andhra Pradesh|Arunachal Pradesh|Assam|Bihar|Chhattisgarh|Goa|Gujarat|Haryana|Himachal Pradesh|Jharkhand|Karnataka|Kerala|Madhya Pradesh|Maharashtra|Manipur|Meghalaya|Mizoram|Nagaland|Odisha|Punjab|Rajasthan|Sikkim|Tamil Nadu|Telangana|Tripura|Uttar Pradesh|Uttarakhand|West Bengal|Andaman and Nicobar Islands|Chandigarh|Dadra and Nagar Haveli and Daman and Diu|Delhi|Jammu and Kashmir|Ladakh|Lakshadweep|Puducherry".split("|"),
  PK: "Azad Jammu and Kashmir|Balochistan|Gilgit-Baltistan|Islamabad Capital Territory|Khyber Pakhtunkhwa|Punjab|Sindh".split("|"),
  CA: "Alberta|British Columbia|Manitoba|New Brunswick|Newfoundland and Labrador|Northwest Territories|Nova Scotia|Nunavut|Ontario|Prince Edward Island|Quebec|Saskatchewan|Yukon".split("|"),
  GB: "England|Northern Ireland|Scotland|Wales".split("|"),
  AU: "Australian Capital Territory|New South Wales|Northern Territory|Queensland|South Australia|Tasmania|Victoria|Western Australia".split("|")
};

const bangladeshDistricts: Record<string, string[]> = {
  Barishal: "Barguna|Barishal|Bhola|Jhalokati|Patuakhali|Pirojpur".split("|"),
  Chattogram: "Bandarban|Brahmanbaria|Chandpur|Chattogram|Cox's Bazar|Cumilla|Feni|Khagrachhari|Lakshmipur|Noakhali|Rangamati".split("|"),
  Dhaka: "Dhaka|Faridpur|Gazipur|Gopalganj|Kishoreganj|Madaripur|Manikganj|Munshiganj|Narayanganj|Narsingdi|Rajbari|Shariatpur|Tangail".split("|"),
  Khulna: "Bagerhat|Chuadanga|Jashore|Jhenaidah|Khulna|Kushtia|Magura|Meherpur|Narail|Satkhira".split("|"),
  Mymensingh: "Jamalpur|Mymensingh|Netrokona|Sherpur".split("|"),
  Rajshahi: "Bogura|Joypurhat|Naogaon|Natore|Chapainawabganj|Pabna|Rajshahi|Sirajganj".split("|"),
  Rangpur: "Dinajpur|Gaibandha|Kurigram|Lalmonirhat|Nilphamari|Panchagarh|Rangpur|Thakurgaon".split("|"),
  Sylhet: "Habiganj|Moulvibazar|Sunamganj|Sylhet".split("|")
};

export function getRegions(country: string): string[] {
  return regions[country.toUpperCase()] ?? [];
}

export function getDistricts(country: string, region: string): string[] {
  return country.toUpperCase() === "BD" ? bangladeshDistricts[region] ?? [] : [];
}

/** Two-letter postal codes for US states / territories and Canadian provinces / territories. */
const regionCodes: Record<string, Record<string, string>> = {
  US: {
    AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware",
    DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
    KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
    MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico",
    NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island",
    SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington",
    WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming", AS: "American Samoa", GU: "Guam", MP: "Northern Mariana Islands", PR: "Puerto Rico",
    VI: "U.S. Virgin Islands", UM: "United States Minor Outlying Islands"
  },
  CA: {
    AB: "Alberta", BC: "British Columbia", MB: "Manitoba", NB: "New Brunswick", NL: "Newfoundland and Labrador", NT: "Northwest Territories",
    NS: "Nova Scotia", NU: "Nunavut", ON: "Ontario", PE: "Prince Edward Island", QC: "Quebec", SK: "Saskatchewan", YT: "Yukon"
  }
};

/** US entries after the 50 states + DC, shown in their own group. */
export const US_TERRITORIES = ["American Samoa", "Guam", "Northern Mariana Islands", "Puerto Rico", "U.S. Virgin Islands", "United States Minor Outlying Islands"];

/** Older / alternative spellings returned by address providers (mainly Bangladesh). */
const regionAliases: Record<string, Record<string, string>> = {
  BD: { Barisal: "Barishal", Chittagong: "Chattogram" },
  CA: { "Québec": "Quebec" },
  US: { "Virgin Islands": "U.S. Virgin Islands", "United States Virgin Islands": "U.S. Virgin Islands" }
};

const districtAliases: Record<string, string> = {
  Barisal: "Barishal", Chittagong: "Chattogram", Comilla: "Cumilla", Jessore: "Jashore", Bogra: "Bogura",
  "Chapai Nawabganj": "Chapainawabganj", Nawabganj: "Chapainawabganj", "Cox’s Bazar": "Cox's Bazar", Jhalakati: "Jhalokati"
};

/** Field label for the region select, per country. */
export function getRegionLabel(country: string) {
  switch (country.toUpperCase()) {
    case "US": return "State";
    case "CA": return "Province / territory";
    case "BD": return "Division";
    case "GB": return "Country / nation";
    default: return "State / province";
  }
}

/**
 * Canonical region name for any spelling a user, an old record or an address provider may use:
 * full name (any case), postal abbreviation ("PA", "ON"), or provider suffixes ("Dhaka Division").
 * Returns null when the value is not a known region of that country.
 */
export function normalizeRegion(country: string, value: string | null | undefined): string | null {
  const regionsForCountry = getRegions(country);
  const raw = (value ?? "").trim();
  if (!raw || !regionsForCountry.length) return null;
  const code = country.toUpperCase();
  const byCode = regionCodes[code]?.[raw.toUpperCase()];
  if (byCode) return byCode;
  const cleaned = raw.replace(/\s+(division|province|state|territory)$/i, "").trim();
  const alias = regionAliases[code]?.[cleaned];
  if (alias) return alias;
  return regionsForCountry.find((region) => region.toLowerCase() === cleaned.toLowerCase()) ?? null;
}

/** Canonical Bangladesh district for a division ("Comilla District" → "Cumilla"). */
export function normalizeDistrict(country: string, region: string | null | undefined, value: string | null | undefined): string | null {
  if (country.toUpperCase() !== "BD" || !region) return null;
  const raw = (value ?? "").trim().replace(/\s+(district|zila|zilla)$/i, "").trim();
  if (!raw) return null;
  const name = districtAliases[raw] ?? raw;
  return getDistricts("BD", region).find((district) => district.toLowerCase() === name.toLowerCase()) ?? null;
}

/** Postal code in canonical form for the country, or null when it does not match the country's format. */
export function normalizePostalCode(country: string, value: string | null | undefined): string | null {
  const raw = (value ?? "").trim().toUpperCase();
  if (!raw) return null;
  switch (country.toUpperCase()) {
    case "US": {
      const match = /^(\d{5})(?:[-\s]?(\d{4}))?$/.exec(raw);
      return match ? (match[2] ? `${match[1]}-${match[2]}` : match[1]) : null;
    }
    case "CA": {
      const match = /^([ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z])\s?(\d[ABCEGHJ-NPRSTV-Z]\d)$/.exec(raw);
      return match ? `${match[1]} ${match[2]}` : null;
    }
    case "BD":
      return /^\d{4}$/.test(raw) ? raw : null;
    default:
      return raw.length >= 2 && raw.length <= 20 ? raw : null;
  }
}
