import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { autocompleteAddress, normalizeGoogleAddress } from "./address-lookup";
import { getRegionLabel, normalizeDistrict, normalizePostalCode, normalizeRegion } from "./address-regions";

const c = (longText: string, types: string[], shortText = longText) => ({ longText, shortText, types });

test("US suggestion fills street, city, full state name, ZIP and country", () => {
  const { address, issues } = normalizeGoogleAddress([
    c("434", ["street_number"]),
    c("Copley Road", ["route"], "Copley Rd"),
    c("Upper Darby", ["locality", "political"]),
    c("Delaware County", ["administrative_area_level_2", "political"]),
    c("Pennsylvania", ["administrative_area_level_1", "political"], "PA"),
    c("United States", ["country", "political"], "US"),
    c("19082", ["postal_code"])
  ], "434 Copley Rd, Upper Darby, PA 19082, USA");
  assert.deepEqual(issues, []);
  assert.equal(address.addressLine, "434 Copley Rd");
  assert.equal(address.city, "Upper Darby");
  assert.equal(address.state, "Pennsylvania");
  assert.equal(address.postalCode, "19082");
  assert.equal(address.country, "US");
});

test("Canada and Bangladesh are normalized to our region lists", () => {
  const ca = normalizeGoogleAddress([
    c("24", ["street_number"]), c("Sussex Drive", ["route"], "Sussex Dr"), c("Ottawa", ["locality"]),
    c("Ontario", ["administrative_area_level_1"], "ON"), c("Canada", ["country"], "CA"), c("k1m 1m4", ["postal_code"])
  ]);
  assert.equal(ca.address.state, "Ontario");
  assert.equal(ca.address.postalCode, "K1M 1M4");
  assert.deepEqual(ca.issues, []);

  const bd = normalizeGoogleAddress([
    c("House 12", ["premise"]), c("Dhanmondi", ["sublocality_level_1", "sublocality"]),
    c("Dhaka District", ["administrative_area_level_2"]), c("Dhaka Division", ["administrative_area_level_1"]),
    c("Bangladesh", ["country"], "BD"), c("1209", ["postal_code"])
  ]);
  assert.equal(bd.address.state, "Dhaka");
  assert.equal(bd.address.district, "Dhaka");
  assert.equal(bd.address.city, "Dhanmondi");
  assert.equal(bd.address.postalCode, "1209");
});

test("incomplete results are flagged instead of silently saved", () => {
  const { issues } = normalizeGoogleAddress([c("Copley Road", ["route"], "Copley Rd"), c("United States", ["country"], "US"), c("Pennsylvania", ["administrative_area_level_1"], "PA")]);
  assert.ok(issues.includes("city"));
  assert.ok(issues.includes("postalCode"));
  assert.ok(normalizeGoogleAddress([c("France", ["country"], "FR")]).issues.includes("country"));
});

test("region, district and postal code normalization", () => {
  assert.equal(normalizeRegion("US", "pa"), "Pennsylvania");
  assert.equal(normalizeRegion("US", "New York"), "New York");
  assert.equal(normalizeRegion("CA", "QC"), "Quebec");
  assert.equal(normalizeRegion("BD", "Chittagong Division"), "Chattogram");
  assert.equal(normalizeRegion("US", "Atlantis"), null);
  assert.equal(normalizeDistrict("BD", "Chattogram", "Comilla District"), "Cumilla");
  assert.equal(normalizePostalCode("US", "190821234"), "19082-1234");
  assert.equal(normalizePostalCode("US", "1908"), null);
  assert.equal(normalizePostalCode("CA", "m5v3l9"), "M5V 3L9");
  assert.equal(normalizePostalCode("BD", "1207"), "1207");
  assert.equal(getRegionLabel("US"), "State");
  assert.equal(getRegionLabel("CA"), "Province / territory");
  assert.equal(getRegionLabel("BD"), "Division");
});

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; delete process.env.GOOGLE_PLACES_API_KEY; });

test("autocomplete sends the key server-side, restricts countries and retries without type filter", async () => {
  process.env.GOOGLE_PLACES_API_KEY = "test-key";
  const bodies: Array<Record<string, unknown>> = [];
  let calls = 0;
  globalThis.fetch = async (_input: string | URL | Request, init?: RequestInit) => {
    calls++;
    assert.equal(new Headers(init?.headers).get("X-Goog-Api-Key"), "test-key");
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    if (calls === 1) return Response.json({ error: { code: 400 } }, { status: 400 });
    return Response.json({ suggestions: [{ placePrediction: { placeId: "p1", text: { text: "434 Copley Rd, Upper Darby, PA 19082, USA" }, structuredFormat: { mainText: { text: "434 Copley Rd" }, secondaryText: { text: "Upper Darby, PA 19082, USA" } } } }] });
  };
  const suggestions = await autocompleteAddress("434 Cop", ["US"], "session-123456");
  assert.equal(calls, 2);
  assert.deepEqual(bodies[0].includedRegionCodes, ["us"]);
  assert.ok(bodies[0].includedPrimaryTypes);
  assert.equal(bodies[1].includedPrimaryTypes, undefined);
  assert.deepEqual(suggestions, [{ placeId: "p1", primary: "434 Copley Rd", secondary: "Upper Darby, PA 19082, USA", text: "434 Copley Rd, Upper Darby, PA 19082, USA" }]);
});

test("ZIP codes and town names search beyond street addresses", async () => {
  const { isAreaQuery } = await import("./address-lookup");
  assert.equal(isAreaQuery("19082"), true);
  assert.equal(isAreaQuery("19082-1234"), true);
  assert.equal(isAreaQuery("Upper Darby"), true);
  assert.equal(isAreaQuery("M5V 2T6"), true);
  assert.equal(isAreaQuery("713 Chestnut St"), false);
});

test("ZIP code fills city and state without Google Places", async () => {
  const { lookupPostalCode, lookupKey } = await import("./postal-lookup");
  assert.equal(lookupKey("US", "19082-1234"), "19082");
  assert.equal(lookupKey("CA", "m5v 2t6"), "M5V");
  assert.equal(lookupKey("US", "abc"), null);
  const fake = (async () => new Response(JSON.stringify({ "post code": "19082", places: [{ "place name": "Upper Darby", state: "Pennsylvania", "state abbreviation": "PA" }] }), { status: 200 })) as typeof fetch;
  const result = await lookupPostalCode("US", "19082", fake);
  assert.equal(result?.city, "Upper Darby");
  assert.equal(result?.state, "Pennsylvania");
  const failing = (async () => { throw new Error("offline"); }) as typeof fetch;
  assert.equal(await lookupPostalCode("US", "10001", failing), null);
});
