import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveCustomerCarrier, STANDARD_SHIPPING_LABEL } from "@/lib/cj/carriers";

test("CJ carriers: last-mile carrier and its number win", () => {
  assert.deepEqual(resolveCustomerCarrier({ trackNumber: "CJPKL1", lastMileCarrier: "USPS", lastTrackNumber: "9400111899223197428490" }), { carrier: "USPS", label: "USPS", trackingNumber: "9400111899223197428490" });
  assert.equal(resolveCustomerCarrier({ trackNumber: "X1", lastMileCarrier: "FedEx Ground", lastTrackNumber: "123456789012" })?.carrier, "FEDEX");
  assert.equal(resolveCustomerCarrier({ trackNumber: "X1", lastMileCarrier: "DHL eCommerce", lastTrackNumber: "GM123" })?.label, "DHL");
});

test("CJ carriers: trackingProvider and number formats; CJ logistics names never leak", () => {
  assert.equal(resolveCustomerCarrier({ trackNumber: "1Z999AA10123456784" })?.carrier, "UPS");
  assert.equal(resolveCustomerCarrier({ trackNumber: "92612999897543580000123456" })?.carrier, "USPS");
  assert.equal(resolveCustomerCarrier({ trackNumber: "ABC123", trackingProvider: "UPS Mail Innovations" })?.carrier, "UPS");
  for (const logisticName of ["CJPacket US Ordinary", "USPS+", "CJ Express", "YunExpress"]) {
    const result = resolveCustomerCarrier({ trackNumber: "CJPKL7012345678", logisticName, trackingProvider: "CJPacket" });
    assert.deepEqual(result, { carrier: "OTHER", label: STANDARD_SHIPPING_LABEL, trackingNumber: "CJPKL7012345678" }, logisticName);
  }
  assert.equal(resolveCustomerCarrier({}), null);
});
