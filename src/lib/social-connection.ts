import { randomUUID } from "node:crypto";
import type { PrismaClient, SocialAccountStatus } from "@prisma/client";
import { MetaApiError, type MetaClient } from "@/lib/meta-client";
import { classifyConnectionHealth, pageCanPublish } from "@/lib/social-health";
import { decryptSocialToken, encryptSocialToken } from "@/lib/social-crypto";
import { missingScopes } from "@/lib/meta-config";
import { ADMIN_ROLES } from "@/lib/admin-roles";

const connectionContext = (id: string) => `social-connection:${id}`;
export const accountContext = (platform: string, externalId: string) => `social-account:${platform}:${externalId}`;

export async function notifyAdmins(prisma: PrismaClient, title: string, message: string) {
  const admins = await prisma.user.findMany({ where: { role: { in: [...ADMIN_ROLES] }, isActive: true }, select: { id: true } });
  if (!admins.length) return;
  await prisma.notification.createMany({ data: admins.map((admin) => ({ userId: admin.id, title, message, href: "/admin/social" })) });
}

// Replaces any previous platform connection. V1 supports one platform-owned Meta connection and no vendor or affiliate accounts.
export async function connectMeta(prisma: PrismaClient, client: MetaClient, adminId: string, authorizationCode: string) {
  const userToken = await client.extendUserToken(await client.exchangeCode(authorizationCode));
  const info = await client.inspectToken(userToken);
  if (!info.isValid || !info.userId) throw new MetaApiError("Meta did not return a usable access token.", 502);
  const pages = await client.listPages(userToken);
  const health = classifyConnectionHealth(info);
  const connectionId = randomUUID();
  const now = new Date();
  const keep = new Set<string>();

  await prisma.$transaction(async (transaction) => {
    await transaction.socialConnection.updateMany({ where: { provider: "META", status: { in: ["ACTIVE", "EXPIRED"] } }, data: { status: "REVOKED", tokenCipher: "" } });
    await transaction.socialConnection.create({
      data: {
        id: connectionId, metaUserId: info.userId as string, scopes: info.scopes, connectedById: adminId,
        tokenCipher: encryptSocialToken(userToken, connectionContext(connectionId)),
        tokenExpiresAt: info.expiresAt, lastCheckedAt: now, lastError: health.warning
      }
    });
    const upsert = async (platform: "FACEBOOK_PAGE" | "INSTAGRAM", externalId: string, name: string, username: string | null, parentPageId: string | null, pageToken: string, canPublish: boolean) => {
      keep.add(`${platform}:${externalId}`);
      const status: SocialAccountStatus = canPublish && !health.missing.length ? "ACTIVE" : "NEEDS_ATTENTION";
      const lastError = !canPublish ? "This Meta user cannot create content for this Page." : health.missing.length ? health.warning : null;
      const data = {
        connectionId, name, username, parentPageId, status, lastError, lastCheckedAt: now,
        pageTokenCipher: encryptSocialToken(pageToken, accountContext(platform, externalId))
      };
      await transaction.socialAccount.upsert({
        where: { platform_externalId: { platform, externalId } },
        create: { platform, externalId, ...data },
        update: data
      });
    };
    for (const page of pages) {
      const canPublish = pageCanPublish(page.tasks);
      await upsert("FACEBOOK_PAGE", page.id, page.name, null, null, page.accessToken, canPublish);
      if (page.instagram) await upsert("INSTAGRAM", page.instagram.id, page.instagram.username ?? page.name, page.instagram.username, page.id, page.accessToken, canPublish);
    }
    const existing = await transaction.socialAccount.findMany({ where: { platform: { in: ["FACEBOOK_PAGE", "INSTAGRAM"] }, status: { not: "REMOVED" }, NOT: { connectionId } }, select: { id: true } });
    if (existing.length) {
      await transaction.socialAccount.updateMany({
        where: { id: { in: existing.map((account) => account.id) } },
        data: { status: "REMOVED", isEnabled: false, pageTokenCipher: null }
      });
    }
  });
  return { connectionId, accounts: keep.size, warning: health.warning, missingScopes: missingScopes(info.scopes) };
}

// Checks the active connection and every account. Expiry and revocation disable publishing and notify admins once per transition.
export async function runSocialHealthCheck(prisma: PrismaClient, client: MetaClient, now = new Date()) {
  const connection = await prisma.socialConnection.findFirst({ where: { provider: "META", status: "ACTIVE" }, orderBy: { createdAt: "desc" } });
  if (!connection) return { checked: 0, status: "NONE" as const };
  let health;
  try {
    health = classifyConnectionHealth(await client.inspectToken(decryptSocialToken(connection.tokenCipher, connectionContext(connection.id))), now);
  } catch (error) {
    if (error instanceof MetaApiError && error.requiresReconnect) health = { status: "EXPIRED" as const, warning: "Meta rejected the stored access token. Reconnect Meta.", missing: [] };
    else {
      await prisma.socialConnection.update({ where: { id: connection.id }, data: { lastCheckedAt: now, lastError: "The last health check could not reach Meta." } });
      return { checked: 0, status: "UNREACHABLE" as const };
    }
  }

  if (health.status === "EXPIRED") {
    await prisma.$transaction([
      prisma.socialConnection.update({ where: { id: connection.id }, data: { status: "EXPIRED", lastCheckedAt: now, lastError: health.warning } }),
      prisma.socialAccount.updateMany({ where: { connectionId: connection.id, status: "ACTIVE" }, data: { status: "NEEDS_ATTENTION", lastError: health.warning, lastCheckedAt: now } })
    ]);
    await notifyAdmins(prisma, "Meta connection needs attention", health.warning ?? "Reconnect Meta to resume social publishing.");
    return { checked: 0, status: "EXPIRED" as const };
  }

  await prisma.socialConnection.update({ where: { id: connection.id }, data: { lastCheckedAt: now, lastError: health.warning } });
  const accounts = await prisma.socialAccount.findMany({ where: { connectionId: connection.id, status: { not: "REMOVED" } } });
  // Page roles can change after connecting, so publishing rights are re-read rather than assumed from the last status.
  const pageTasks = await client.listPages(decryptSocialToken(connection.tokenCipher, connectionContext(connection.id)))
    .then((pages) => new Map(pages.map((page) => [page.id, page.tasks])))
    .catch(() => null);
  let degraded = 0;
  for (const account of accounts) {
    try {
      if (!account.pageTokenCipher) throw new MetaApiError("No Page token is stored.", 400, 190);
      const token = decryptSocialToken(account.pageTokenCipher, accountContext(account.platform, account.externalId));
      if (account.platform === "FACEBOOK_PAGE") await client.checkPage(account.externalId, token);
      else await client.checkInstagram(account.externalId, token);
      const pageId = account.platform === "FACEBOOK_PAGE" ? account.externalId : account.parentPageId;
      const tasks = pageTasks && pageId ? pageTasks.get(pageId) : undefined;
      const canPublish = pageTasks ? tasks !== undefined && pageCanPublish(tasks) : account.status === "ACTIVE";
      const problem = health.missing.length ? health.warning : !canPublish ? "This Meta user cannot create content for this Page." : null;
      await prisma.socialAccount.update({
        where: { id: account.id },
        data: { lastCheckedAt: now, lastError: problem, status: problem ? "NEEDS_ATTENTION" : "ACTIVE" }
      });
      if (problem) degraded += 1;
    } catch (error) {
      const reconnect = error instanceof MetaApiError && error.requiresReconnect;
      const wasActive = account.status === "ACTIVE";
      await prisma.socialAccount.update({
        where: { id: account.id },
        data: {
          lastCheckedAt: now,
          lastError: reconnect ? "Meta no longer allows access to this account. Reconnect Meta." : "The last health check could not reach this account.",
          ...(reconnect ? { status: "NEEDS_ATTENTION" as const } : {})
        }
      });
      if (reconnect) {
        degraded += 1;
        if (wasActive) await notifyAdmins(prisma, "Social account needs attention", `${account.name} can no longer be reached through Meta. Reconnect Meta.`);
      }
    }
  }
  return { checked: accounts.length, status: degraded ? "DEGRADED" as const : "HEALTHY" as const };
}

export async function disconnectMeta(prisma: PrismaClient, client: MetaClient | null) {
  const connection = await prisma.socialConnection.findFirst({ where: { provider: "META", status: { in: ["ACTIVE", "EXPIRED"] } }, orderBy: { createdAt: "desc" } });
  if (!connection) return { revoked: false };
  let revoked = false;
  if (client && connection.tokenCipher) {
    try {
      revoked = await client.revokePermissions(decryptSocialToken(connection.tokenCipher, connectionContext(connection.id)));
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

export async function getSocialOverview(prisma: PrismaClient) {
  const connection = await prisma.socialConnection.findFirst({
    where: { provider: "META", status: { in: ["ACTIVE", "EXPIRED"] } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true, status: true, scopes: true, tokenExpiresAt: true, lastCheckedAt: true, lastError: true, createdAt: true,
      connectedBy: { select: { name: true, email: true } },
      accounts: {
        where: { status: { not: "REMOVED" } },
        orderBy: [{ platform: "asc" }, { name: "asc" }],
        select: { id: true, platform: true, externalId: true, parentPageId: true, name: true, username: true, status: true, isEnabled: true, dailyLimit: true, lastCheckedAt: true, lastError: true }
      }
    }
  });
  return connection;
}

export type SocialOverview = NonNullable<Awaited<ReturnType<typeof getSocialOverview>>>;
