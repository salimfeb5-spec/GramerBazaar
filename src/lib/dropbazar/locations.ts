/** Matching GramerBazaar addresses to DropBazar district / thana ids (pure helpers + cached lookups). */
import type { DropbazarCall } from "@/lib/dropbazar/client";

export type DropbazarPlace = { id: number; names: string[] };

const ALIASES: Record<string, string> = {
  chittagong: "chattogram", comilla: "cumilla", barisal: "barishal", jessore: "jashore", bogra: "bogura",
  chapainawabganj: "chapai nawabganj", "chapai-nawabganj": "chapai nawabganj", netrokona: "netrakona", jhalakati: "jhalokati", maulvibazar: "moulvibazar"
};

export function placeKey(value: string) {
  const key = value.toLowerCase().normalize("NFKC")
    .replace(/\b(district|zila|zilla|division|thana|upazila|upozila|sadar|city corporation|metropolitan)\b/g, " ")
    .replace(/জেলা|উপজেলা|থানা|সদর/g, " ")
    .replace(/[^a-zঀ-৿]+/g, " ").replace(/\s+/g, " ").trim();
  return ALIASES[key] ?? key;
}

export function normalisePlaces(raw: unknown): DropbazarPlace[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray((raw as { data?: unknown }).data) ? (raw as { data: unknown[] }).data : [];
  return list.map((value) => {
    const row = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
    const id = Number(row.id);
    const names = [row.name, row.en_name, row.name_en, row.bn_name, row.name_bn, row.title].filter((name): name is string => typeof name === "string" && name.trim().length > 0);
    return { id, names };
  }).filter((place) => Number.isInteger(place.id) && place.id > 0 && place.names.length > 0);
}

/** Exact key match first, then a place whose name appears in the text (longest wins). */
export function matchPlace(places: DropbazarPlace[], candidates: Array<string | null | undefined>) {
  const keys = candidates.map((value) => placeKey(value ?? "")).filter(Boolean);
  for (const key of keys) {
    const exact = places.find((place) => place.names.some((name) => placeKey(name) === key));
    if (exact) return exact;
  }
  const text = ` ${keys.join(" ")} `;
  const contained = places
    .flatMap((place) => place.names.map((name) => ({ place, key: placeKey(name) })))
    .filter(({ key }) => key.length >= 3 && text.includes(` ${key} `))
    .sort((a, b) => b.key.length - a.key.length)[0];
  return contained?.place ?? null;
}

let districtCache: { at: number; places: DropbazarPlace[] } | null = null;

export async function dropbazarDistricts(call: DropbazarCall) {
  if (districtCache && Date.now() - districtCache.at < 6 * 60 * 60 * 1000) return districtCache.places;
  const places = normalisePlaces(await call("/districts"));
  districtCache = { at: Date.now(), places };
  return places;
}

export async function dropbazarThanas(call: DropbazarCall, districtId: number) {
  return normalisePlaces(await call(`/districts/${districtId}/thanas`));
}
