import assert from "node:assert/strict";
import { test } from "node:test";
import { getDistricts, getRegions } from "./address-regions";

test("region coverage includes supported countries and all Bangladesh districts", () => {
  assert.equal(getRegions("US").length, 57);
  assert.equal(getRegions("BD").length, 8);
  assert.equal(getRegions("BD").flatMap((region) => getDistricts("BD", region)).length, 64);
  assert.deepEqual(getDistricts("BD", "Sylhet"), ["Habiganj", "Moulvibazar", "Sunamganj", "Sylhet"]);
  for (const country of ["IN", "PK", "CA", "GB", "AU"]) assert.ok(getRegions(country).length);
  assert.deepEqual(getRegions("ZZ"), []);
});
