import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

// Webhook deliveries are signed over the raw body: X-Hub-Signature-256 = "sha256=" + HMAC_SHA256(appSecret, body).
export function verifyWebhookSignature(rawBody: string, header: string | null, appSecret: string) {
  if (!header?.startsWith("sha256=")) return false;
  return safeEqual(header.slice(7), createHmac("sha256", appSecret).update(rawBody).digest("hex"));
}

// Subscription handshake: Meta calls GET with hub.mode=subscribe and expects hub.challenge echoed back.
export function webhookChallenge(params: URLSearchParams, verifyToken: string | undefined) {
  if (!verifyToken || params.get("hub.mode") !== "subscribe") return null;
  const supplied = params.get("hub.verify_token");
  const challenge = params.get("hub.challenge");
  return supplied && challenge && safeEqual(supplied, verifyToken) ? challenge : null;
}

// Deauthorize and data-deletion callbacks send signed_request = base64url(signature) "." base64url(payload).
export function parseSignedRequest(signedRequest: string, appSecret: string): { userId: string } | null {
  const [encodedSignature, encodedPayload, ...extra] = signedRequest.split(".");
  if (!encodedSignature || !encodedPayload || extra.length) return null;
  const expected = createHmac("sha256", appSecret).update(encodedPayload).digest();
  const supplied = Buffer.from(encodedSignature, "base64url");
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8")) as { algorithm?: unknown; user_id?: unknown };
    if (typeof payload.algorithm !== "string" || payload.algorithm.toUpperCase() !== "HMAC-SHA256") return null;
    return typeof payload.user_id === "string" && payload.user_id ? { userId: payload.user_id } : null;
  } catch {
    return null;
  }
}

export const hashMetaUserId = (metaUserId: string) => createHash("sha256").update(metaUserId).digest("hex");

export type DeletionSource = "DATA_DELETION" | "DEAUTHORIZE";

// Removes everything we hold for a Meta user: tokens, the Meta user id and Page connections. Only a hash of the id is kept, as proof of the request.
export async function processMetaDeletion(prisma: PrismaClient, metaUserId: string, source: DeletionSource, now = new Date()) {
  const confirmationCode = randomBytes(12).toString("hex");
  const metaUserHash = hashMetaUserId(metaUserId);
  const request = await prisma.metaDeletionRequest.create({ data: { confirmationCode, metaUserHash, source, status: "PENDING" } });
  try {
    const connections = await prisma.socialConnection.findMany({ where: { provider: "META", metaUserId }, select: { id: true } });
    const ids = connections.map((connection) => connection.id);
    await prisma.$transaction([
      prisma.socialAccount.updateMany({ where: { connectionId: { in: ids } }, data: { status: "REMOVED", isEnabled: false, pageTokenCipher: null } }),
      prisma.socialConnection.updateMany({ where: { id: { in: ids } }, data: { status: "REVOKED", tokenCipher: "", metaUserId: `deleted:${metaUserHash.slice(0, 16)}`, scopes: [], lastError: null } }),
      prisma.metaDeletionRequest.update({ where: { id: request.id }, data: { status: ids.length ? "COMPLETED" : "NO_DATA", completedAt: now } })
    ]);
  } catch (error) {
    await prisma.metaDeletionRequest.update({ where: { id: request.id }, data: { status: "FAILED" } }).catch(() => undefined);
    throw error;
  }
  return { confirmationCode };
}

export async function deletionStatus(prisma: PrismaClient, confirmationCode: string) {
  if (!/^[0-9a-f]{24}$/.test(confirmationCode)) return null;
  const request = await prisma.metaDeletionRequest.findUnique({ where: { confirmationCode }, select: { status: true, createdAt: true, completedAt: true, source: true } });
  return request;
}
