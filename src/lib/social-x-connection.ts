import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { decryptSocialToken, encryptSocialToken } from "@/lib/social-crypto";
import { accountContext } from "@/lib/social-connection";
import { XApiError, type XClient } from "@/lib/x-client";

/**
 * The platform's X account (one at a time). Stored like the Meta connection:
 * SocialConnection(provider X) holds the encrypted refresh token and the access-token expiry,
 * SocialAccount(platform X) holds the encrypted access token used for posting.
 */

const connectionContext = (id: string) => `social-connection:${id}`;
const refreshMarginMs = 5 * 60 * 1000;

export async function connectX(prisma: PrismaClient, client: XClient, adminId: string, code: string, verifier: string) {
  const tokens = await client.exchangeCode(code, verifier);
  if (!tokens.refreshToken) throw new XApiError("X did not return a refresh token. Make sure the app requests offline access.", 502);
  const user = await client.me(tokens.accessToken);
  const missing = ["tweet.write", "media.write", "users.read", "offline.access"].filter((scope) => tokens.scopes.length && !tokens.scopes.includes(scope));
  const connectionId = randomUUID();
  const now = new Date();
  await prisma.$transaction(async (transaction) => {
    const previous = await transaction.socialConnection.findMany({ where: { provider: "X", status: { in: ["ACTIVE", "EXPIRED"] } }, select: { id: true } });
    if (previous.length) {
      await transaction.socialConnection.updateMany({ where: { id: { in: previous.map((row) => row.id) } }, data: { status: "REVOKED", tokenCipher: "" } });
    }
    await transaction.socialConnection.create({
      data: {
        id: connectionId, provider: "X", metaUserId: user.id, scopes: tokens.scopes, connectedById: adminId,
        tokenCipher: encryptSocialToken(tokens.refreshToken as string, connectionContext(connectionId)),
        tokenExpiresAt: tokens.expiresAt, lastCheckedAt: now,
        lastError: missing.length ? `Missing X permissions: ${missing.join(", ")}.` : null
      }
    });
    const data = {
      connectionId, name: user.name, username: user.username, parentPageId: null, lastCheckedAt: now,
      status: missing.length ? "NEEDS_ATTENTION" as const : "ACTIVE" as const,
      lastError: missing.length ? `Missing X permissions: ${missing.join(", ")}. Reconnect X.` : null,
      pageTokenCipher: encryptSocialToken(tokens.accessToken, accountContext("X", user.id))
    };
    await transaction.socialAccount.upsert({
      where: { platform_externalId: { platform: "X", externalId: user.id } },
      create: { platform: "X", externalId: user.id, ...data },
      update: data
    });
    await transaction.socialAccount.updateMany({
      where: { platform: "X", externalId: { not: user.id }, status: { not: "REMOVED" } },
      data: { status: "REMOVED", isEnabled: false, pageTokenCipher: null }
    });
  });
  return { username: user.username, missingScopes: missing };
}

type XAccount = { id: string; externalId: string; pageTokenCipher: string | null; connectionId: string };

/** A valid access token for posting, refreshing (and storing the rotated refresh token) when it is about to expire. */
export async function xAccessToken(prisma: PrismaClient, client: XClient, account: XAccount, now = new Date()): Promise<string> {
  const connection = await prisma.socialConnection.findUnique({ where: { id: account.connectionId }, select: { id: true, status: true, tokenCipher: true, tokenExpiresAt: true } });
  if (!connection || connection.status !== "ACTIVE" || !connection.tokenCipher) throw new XApiError("The X connection is not active. Reconnect X.", 401, { reconnect: true });
  if (account.pageTokenCipher && connection.tokenExpiresAt && connection.tokenExpiresAt.getTime() - now.getTime() > refreshMarginMs) {
    return decryptSocialToken(account.pageTokenCipher, accountContext("X", account.externalId));
  }
  const refreshToken = decryptSocialToken(connection.tokenCipher, connectionContext(connection.id));
  let tokens;
  try {
    tokens = await client.refresh(refreshToken);
  } catch (error) {
    // Another run may have refreshed first (refresh tokens are single-use): use what it stored.
    const latest = await prisma.socialConnection.findUnique({ where: { id: connection.id }, select: { tokenCipher: true, tokenExpiresAt: true } });
    const latestAccount = await prisma.socialAccount.findUnique({ where: { id: account.id }, select: { pageTokenCipher: true } });
    if (latest && latest.tokenCipher !== connection.tokenCipher && latestAccount?.pageTokenCipher && latest.tokenExpiresAt && latest.tokenExpiresAt > now) {
      return decryptSocialToken(latestAccount.pageTokenCipher, accountContext("X", account.externalId));
    }
    if (error instanceof XApiError && error.options.reconnect) {
      await prisma.$transaction([
        prisma.socialConnection.update({ where: { id: connection.id }, data: { status: "EXPIRED", lastError: error.message } }),
        prisma.socialAccount.update({ where: { id: account.id }, data: { status: "NEEDS_ATTENTION", lastError: error.message } })
      ]);
    }
    throw error;
  }
  const stored = await prisma.socialConnection.updateMany({
    where: { id: connection.id, tokenCipher: connection.tokenCipher },
    data: {
      tokenCipher: encryptSocialToken(tokens.refreshToken ?? refreshToken, connectionContext(connection.id)),
      tokenExpiresAt: tokens.expiresAt, lastCheckedAt: now, lastError: null
    }
  });
  if (stored.count === 1) {
    await prisma.socialAccount.update({ where: { id: account.id }, data: { pageTokenCipher: encryptSocialToken(tokens.accessToken, accountContext("X", account.externalId)) } });
  }
  return tokens.accessToken;
}

export async function disconnectX(prisma: PrismaClient, client: XClient | null) {
  const connection = await prisma.socialConnection.findFirst({ where: { provider: "X", status: { in: ["ACTIVE", "EXPIRED"] } }, orderBy: { createdAt: "desc" } });
  if (!connection) return { revoked: false };
  let revoked = false;
  if (client && connection.tokenCipher) {
    try {
      revoked = await client.revoke(decryptSocialToken(connection.tokenCipher, connectionContext(connection.id)));
    } catch {
      revoked = false;
    }
  }
  await prisma.$transaction([
    prisma.socialConnection.update({ where: { id: connection.id }, data: { status: "REVOKED", tokenCipher: "", lastError: null } }),
    prisma.socialAccount.updateMany({ where: { connectionId: connection.id }, data: { status: "REMOVED", isEnabled: false, pageTokenCipher: null } })
  ]);
  return { revoked };
}
