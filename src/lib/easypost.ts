import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { ShipmentStatus } from "@prisma/client";

const apiBaseUrl = "https://api.easypost.com/v2";

const carrierNames: Record<string, string> = {
  USPS: "USPS",
  UPS: "UPS",
  FEDEX: "FedEx",
  DHL: "DHLExpress"
};

export type EasyPostTrackingDetail = {
  datetime?: string | null;
  status?: string | null;
  status_detail?: string | null;
  message?: string | null;
  description?: string | null;
  tracking_location?: {
    city?: string | null;
    state?: string | null;
    country?: string | null;
    zip?: string | null;
  } | null;
};

export type EasyPostTracker = {
  id: string;
  object?: string;
  tracking_code: string;
  carrier?: string | null;
  status?: string | null;
  status_detail?: string | null;
  updated_at?: string | null;
  tracking_details?: EasyPostTrackingDetail[];
  carrier_detail?: {
    est_delivery_date_local?: string | null;
    guaranteed_delivery_date?: string | null;
  } | null;
  signed_by?: string | null;
  delivery_evidence?: unknown;
};

export type EasyPostEvent = {
  id?: string;
  description: string;
  result: EasyPostTracker;
};

export function getEasyPostCarrierName(carrier: string) {
  return carrierNames[carrier.toUpperCase()] ?? null;
}

export function normalizeEasyPostStatus(status: string | null | undefined, statusDetail?: string | null): ShipmentStatus {
  switch (status?.toLowerCase()) {
    case "pre_transit":
      return "LABEL_CREATED";
    case "in_transit":
      return "IN_TRANSIT";
    case "out_for_delivery":
      return "OUT_FOR_DELIVERY";
    case "available_for_pickup":
      return "AVAILABLE_FOR_PICKUP";
    case "delivered":
      return "DELIVERED";
    case "return_to_sender":
      return "RETURNED";
    case "failure":
    case "error":
      return "EXCEPTION";
    case "cancelled":
      return "CANCELLED";
    case "unknown":
      return statusDetail?.toLowerCase() === "label_created" ? "LABEL_CREATED" : "SHIPPED";
    default:
      return "SHIPPED";
  }
}

export function easyPostEventKey(trackerId: string, detail: EasyPostTrackingDetail) {
  return createHash("sha256").update([
    trackerId,
    detail.datetime ?? "",
    detail.status ?? "",
    detail.status_detail ?? "",
    detail.message ?? detail.description ?? "",
    detail.tracking_location?.city ?? "",
    detail.tracking_location?.state ?? "",
    detail.tracking_location?.country ?? "",
    detail.tracking_location?.zip ?? ""
  ].join("\n")).digest("hex");
}

export function verifyEasyPostWebhookSignature(input: {
  rawBody: string;
  method: string;
  requestPath: string;
  timestamp: string | null;
  signedPath: string | null;
  signature: string | null;
  secret: string | undefined;
  now?: number;
}) {
  const { rawBody, method, requestPath, timestamp, signedPath, signature, secret } = input;
  if (!secret || !timestamp || !signedPath || !signature || signedPath !== requestPath) return false;
  const timestampMs = Date.parse(timestamp);
  if (!Number.isFinite(timestampMs)) return false;
  const ageMs = (input.now ?? Date.now()) - timestampMs;
  if (ageMs > 60_000 || ageMs < -30_000) return false;
  const signatureMatch = /^hmac-sha256-hex=([a-f0-9]{64})$/i.exec(signature);
  if (!signatureMatch) return false;
  const stringToSign = `${timestamp}${method.toUpperCase()}${signedPath}${rawBody}`;
  const expected = createHmac("sha256", secret).update(stringToSign, "utf8").digest();
  const supplied = Buffer.from(signatureMatch[1], "hex");
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

export function easyPostTrackerFromResponse(value: unknown): EasyPostTracker {
  let tracker = value;
  if (typeof value === "object" && value !== null && "result" in value) {
    tracker = value.result;
  }
  if (typeof tracker !== "object" || tracker === null ||
    !("id" in tracker) || typeof tracker.id !== "string" ||
    !("tracking_code" in tracker) || typeof tracker.tracking_code !== "string") {
    throw new Error("EasyPost returned incomplete tracker information.");
  }
  return tracker as EasyPostTracker;
}

export function easyPostEventFromResponse(value: unknown): EasyPostEvent {
  if (typeof value !== "object" || value === null ||
    !("description" in value) || typeof value.description !== "string" ||
    !("result" in value)) {
    throw new Error("EasyPost webhook event is incomplete.");
  }
  const tracker = easyPostTrackerFromResponse(value.result);
  if (tracker.object && tracker.object !== "Tracker") {
    throw new Error("EasyPost event result is not a Tracker.");
  }
  return { ...value, description: value.description, result: tracker } as EasyPostEvent;
}

export async function createEasyPostTracker(input: {
  carrier: string;
  trackingNumber: string;
}) {
  const carrier = getEasyPostCarrierName(input.carrier);
  if (!carrier) throw new Error("Select UPS, USPS, FedEx, or DHL for courier tracking.");
  return easyPostRequest("/trackers", {
    method: "POST",
    body: JSON.stringify({ tracker: { tracking_code: input.trackingNumber, carrier } })
  }).then(easyPostTrackerFromResponse);
}

export async function getEasyPostTracker(trackerId: string) {
  return easyPostRequest(`/trackers/${encodeURIComponent(trackerId)}`, { method: "GET" })
    .then(easyPostTrackerFromResponse);
}

async function easyPostRequest(path: string, init: RequestInit) {
  const apiKey = process.env.EASYPOST_API_KEY;
  if (!apiKey) throw new Error("EasyPost is not configured. Set EASYPOST_API_KEY.");
  const authorization = Buffer.from(`${apiKey}:`).toString("base64");
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...init,
    headers: {
      authorization: `Basic ${authorization}`,
      "content-type": "application/json",
      ...init.headers
    },
    signal: AbortSignal.timeout(15_000),
    cache: "no-store"
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof body === "object" && body !== null && "error" in body &&
      typeof body.error === "object" && body.error !== null && "message" in body.error &&
      typeof body.error.message === "string" ? body.error.message : `EasyPost request failed (${response.status}).`;
    throw new Error(message);
  }
  return body;
}
