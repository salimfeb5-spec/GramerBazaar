import { MetaApiError } from "@/lib/meta-client";
import { XApiError } from "@/lib/x-client";

export type PublishFailureKind = "RECONNECT" | "RATE_LIMIT" | "TRANSIENT" | "PERMANENT" | "AMBIGUOUS";
export type PublishFailure = { kind: PublishFailureKind; message: string; subcode?: number; code?: number };

const rateLimitCodes = new Set([4, 17, 32, 341, 368, 613, 80001, 80002, 80003, 80006]);
const transientCodes = new Set([1, 2]);

// Turns a Meta error into an outcome the publisher can act on. AMBIGUOUS means the post may already exist, so it must never be retried blindly.
export function classifyPublishError(error: unknown): PublishFailure {
  if (error instanceof XApiError) return classifyXError(error);
  if (!(error instanceof MetaApiError)) return { kind: "PERMANENT", message: "Publishing failed unexpectedly." };
  const base = { code: error.code, subcode: error.subcode };
  const detail = error.message.slice(0, 300);
  if (error.ambiguous) return { ...base, kind: "AMBIGUOUS", message: "Meta did not confirm whether the post was created. Check the Page or Instagram account before retrying." };
  if (error.requiresReconnect) return { ...base, kind: "RECONNECT", message: `Meta rejected the access token or permissions. Reconnect Meta. (${detail})` };
  if (error.code !== undefined && rateLimitCodes.has(error.code)) return { ...base, kind: "RATE_LIMIT", message: `Meta rate limit reached. Retry later. (${detail})` };
  // Instagram 2207027: the media container is still processing.
  if (error.subcode === 2207027 || (error.code !== undefined && transientCodes.has(error.code)) || error.status === 0 || error.status >= 500) {
    return { ...base, kind: "TRANSIENT", message: `Temporary Meta problem. Retry shortly. (${detail})` };
  }
  return { ...base, kind: "PERMANENT", message: `Meta rejected the post: ${detail}` };
}

function classifyXError(error: XApiError): PublishFailure {
  const detail = error.message.slice(0, 300);
  if (error.options.ambiguous) return { kind: "AMBIGUOUS", message: "X did not confirm whether the post was created. Check the X account before retrying." };
  if (error.options.reconnect) return { kind: "RECONNECT", message: detail.includes("Reconnect") ? detail : `X rejected the access token. Reconnect X. (${detail})` };
  if (error.options.rateLimited) return { kind: "RATE_LIMIT", message: `X rate limit reached. Retry later. (${detail})` };
  if (error.status === 0 || error.status >= 500) return { kind: "TRANSIENT", message: `Temporary X problem. Retry shortly. (${detail})` };
  return { kind: "PERMANENT", message: `X rejected the post: ${detail}` };
}
