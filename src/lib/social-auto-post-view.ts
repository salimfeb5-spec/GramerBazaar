import type { PrismaClient, SocialPostStatus } from "@prisma/client";
import { imageUrl } from "@/lib/catalog";
import { metaSetupStatus } from "@/lib/meta-config";
import { isSocialEncryptionConfigured } from "@/lib/social-crypto";
import { platformNames } from "@/lib/social-auto-post";
import { xSetupStatus } from "@/lib/x-client";
import type { PlatformCardView, QueueRow } from "@/components/SocialAutoPost";

/** Server-side data for Admin → Marketing → Social Auto Post (platform cards, queue rows). */
export async function platformCards(prisma: PrismaClient): Promise<PlatformCardView[]> {
  const [accounts, connections, lastPosts] = await Promise.all([
    prisma.socialAccount.findMany({
      where: { status: { not: "REMOVED" } },
      orderBy: [{ isEnabled: "desc" }, { createdAt: "asc" }],
      select: { id: true, platform: true, name: true, username: true, status: true, isEnabled: true, lastError: true, connection: { select: { status: true, lastError: true } } }
    }),
    prisma.socialConnection.findMany({ where: { status: { in: ["ACTIVE", "EXPIRED"] } }, select: { provider: true, status: true } }),
    prisma.socialPost.groupBy({ by: ["accountId"], where: { status: "PUBLISHED" }, _max: { publishedAt: true } })
  ]);
  const meta = metaSetupStatus();
  const metaReady = meta.appId && meta.appSecret && meta.siteUrl && meta.encryptionKey && Boolean(meta.graphVersion);
  const x = xSetupStatus();
  const xReady = x.clientId && x.clientSecret && isSocialEncryptionConfigured();
  const missingMeta = [!meta.appId && "META_APP_ID", !meta.appSecret && "META_APP_SECRET", !meta.graphVersion && "META_GRAPH_VERSION", !meta.siteUrl && "NEXT_PUBLIC_SITE_URL", !meta.encryptionKey && "SOCIAL_TOKEN_ENCRYPTION_KEY"].filter(Boolean).join(", ");
  const missingX = [!x.clientId && "X_CLIENT_ID", !x.clientSecret && "X_CLIENT_SECRET", !isSocialEncryptionConfigured() && "SOCIAL_TOKEN_ENCRYPTION_KEY"].filter(Boolean).join(", ");
  const last = new Map(lastPosts.map((row) => [row.accountId, row._max.publishedAt]));

  const card = (key: "FACEBOOK_PAGE" | "INSTAGRAM" | "X"): PlatformCardView => {
    const account = accounts.find((row) => row.platform === key) ?? null;
    const provider = key === "X" ? "X" : "META";
    const connected = Boolean(account) && connections.some((row) => row.provider === provider);
    const lastPostAt = accounts.filter((row) => row.platform === key).map((row) => last.get(row.id) ?? null).filter((value): value is Date => Boolean(value)).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    const healthy = Boolean(account && account.status === "ACTIVE" && account.connection.status === "ACTIVE");
    return {
      key, name: platformNames[key], connected, accountId: account?.id ?? null,
      accountName: account ? (account.username && key !== "FACEBOOK_PAGE" ? `${account.name} (@${account.username})` : account.name) : null,
      enabled: Boolean(account?.isEnabled), healthy, lastPostAt: lastPostAt?.toISOString() ?? null,
      problem: account && !healthy ? account.lastError ?? account.connection.lastError ?? "Reconnect this account." : null,
      connectHref: key === "X" ? (xReady ? "/api/admin/social/x/connect" : null) : (metaReady ? "/api/admin/social/meta/connect" : null),
      setupMissing: key === "X" ? (missingX || null) : (missingMeta || null),
      note: key === "INSTAGRAM" && !account && connected === false ? "Connect Meta with a Facebook Page that has an Instagram Business account linked." : key === "X" ? "Posts with the product photo. X API write access is needed (X Developer Portal)." : null
    };
  };
  return [card("FACEBOOK_PAGE"), card("INSTAGRAM"), card("X"), {
    key: "TIKTOK", name: platformNames.TIKTOK, connected: false, accountId: null, accountName: null, enabled: false, healthy: false, lastPostAt: null, problem: null,
    connectHref: null, setupMissing: null,
    note: "Not available. TikTok's Content Posting API only allows private posts until TikTok audits the app, and its rules require the creator to review each post's text before it is sent, so unattended auto posting is not permitted."
  }];
}

const platformLabel: Record<string, string> = { FACEBOOK_PAGE: "Facebook", INSTAGRAM: "Instagram", X: "X" };

export async function queueRows(prisma: PrismaClient, statuses: SocialPostStatus[], take = 100): Promise<QueueRow[]> {
  const posts = await prisma.socialPost.findMany({
    where: { autoPost: true, status: { in: statuses } },
    orderBy: statuses.includes("PUBLISHED") ? { publishedAt: "desc" } : [{ scheduledAt: "asc" }, { createdAt: "desc" }],
    take,
    select: {
      id: true, status: true, caption: true, scheduledAt: true, publishedAt: true, permalink: true, lastError: true, attempts: true, nextAttemptAt: true,
      account: { select: { platform: true } },
      product: { select: { name: true, slug: true, image: true, vendor: { select: { name: true } } } }
    }
  });
  return posts.map((post) => ({
    id: post.id, productName: post.product?.name ?? "Product", productHref: post.product ? `/products/${post.product.slug}` : null,
    image: post.product?.image ? imageUrl(post.product.image) : null, vendor: post.product?.vendor?.name ?? "GramerBazaar",
    platform: platformLabel[post.account.platform] ?? post.account.platform, status: post.status, caption: post.caption,
    scheduledAt: post.scheduledAt?.toISOString() ?? null, publishedAt: post.publishedAt?.toISOString() ?? null, permalink: post.permalink,
    lastError: post.lastError, attempts: post.attempts, nextAttemptAt: post.nextAttemptAt?.toISOString() ?? null
  }));
}

export const pendingStatuses: SocialPostStatus[] = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SCHEDULED", "PUBLISHING"];
export const failedStatuses: SocialPostStatus[] = ["FAILED", "UNKNOWN"];
export const closedStatuses: SocialPostStatus[] = ["REJECTED", "CANCELLED"];

export async function queueCounts(prisma: PrismaClient) {
  const rows = await prisma.socialPost.groupBy({ by: ["status"], where: { autoPost: true }, _count: { _all: true } });
  const count = (statuses: SocialPostStatus[]) => rows.filter((row) => statuses.includes(row.status)).reduce((sum, row) => sum + row._count._all, 0);
  return { pending: count(pendingStatuses), published: count(["PUBLISHED"]), failed: count(failedStatuses), closed: count(closedStatuses) };
}

export const autoPostSubNav: Array<[string, string]> = [
  ["/admin/marketing/social-auto-post", "Overview"],
  ["/admin/marketing/social-auto-post/queue", "Queue"],
  ["/admin/marketing/social-auto-post/analytics", "Analytics"]
];
