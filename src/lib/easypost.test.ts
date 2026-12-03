import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import {
  easyPostEventFromResponse,
  easyPostTrackerFromResponse,
  getEasyPostCarrierName,
  normalizeEasyPostStatus,
  verifyEasyPostWebhookSignature
} from "@/lib/easypost";

test("maps required carriers to EasyPost carrier values", () => {
  assert.equal(getEasyPostCarrierName("UPS"), "UPS");
  assert.equal(getEasyPostCarrierName("USPS"), "USPS");
  assert.equal(getEasyPostCarrierName("FEDEX"), "FedEx");
  assert.equal(getEasyPostCarrierName("DHL"), "DHLExpress");
  assert.equal(getEasyPostCarrierName("OTHER"), null);
});

test("normalizes EasyPost tracker statuses", () => {
  assert.equal(normalizeEasyPostStatus("pre_transit"), "LABEL_CREATED");
  assert.equal(normalizeEasyPostStatus("in_transit"), "IN_TRANSIT");
  assert.equal(normalizeEasyPostStatus("out_for_delivery"), "OUT_FOR_DELIVERY");
  assert.equal(normalizeEasyPostStatus("available_for_pickup"), "AVAILABLE_FOR_PICKUP");
  assert.equal(normalizeEasyPostStatus("delivered"), "DELIVERED");
  assert.equal(normalizeEasyPostStatus("return_to_sender"), "RETURNED");
  assert.equal(normalizeEasyPostStatus("failure"), "EXCEPTION");
  assert.equal(normalizeEasyPostStatus("unknown"), "SHIPPED");
});

test("validates EasyPost's signed path, timestamp, and body", () => {
  const rawBody = JSON.stringify({ description: "tracker.updated" });
  const secret = "local-easypost-secret";
  const timestamp = new Date("2026-11-09T12:00:00Z").toUTCString();
  const method = "POST";
  const requestPath = "/api/easypost/webhook";
  const digest = createHmac("sha256", secret)
    .update(`${timestamp}${method}${requestPath}${rawBody}`)
    .digest("hex");
  const input = {
    rawBody,
    method,
    requestPath,
    timestamp,
    signedPath: requestPath,
    signature: `hmac-sha256-hex=${digest}`,
    secret,
    now: Date.parse(timestamp)
  };
  assert.equal(verifyEasyPostWebhookSignature(input), true);
  assert.equal(verifyEasyPostWebhookSignature({ ...input, rawBody: `${rawBody} ` }), false);
  assert.equal(verifyEasyPostWebhookSignature({ ...input, signedPath: "/wrong" }), false);
  assert.equal(verifyEasyPostWebhookSignature({ ...input, now: Date.parse(timestamp) + 61_000 }), false);
});

test("parses EasyPost tracker and tracker.updated event payloads", () => {
  const tracker = { id: "trk_123", object: "Tracker", tracking_code: "12345", status: "delivered" };
  assert.deepEqual(easyPostTrackerFromResponse(tracker), tracker);
  assert.deepEqual(easyPostEventFromResponse({
    id: "evt_123",
    description: "tracker.updated",
    result: tracker
  }), { id: "evt_123", description: "tracker.updated", result: tracker });
  assert.throws(() => easyPostTrackerFromResponse({ id: "trk_123" }), /incomplete tracker/);
});
