import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { MetaApiError, type MetaClient } from "@/lib/meta-client";
import { insightsMetaScopes } from "@/lib/meta-config";
import { decryptSocialToken } from "@/lib/social-crypto";
import { accountContext } from "@/lib/social-connection";
import { acquireLease, releaseLease, renewLease } from "@/lib/social-worker";

export const insightsLeaseName = "social-insights";
const day = 24 * 60 * 60 * 1000;
const trackingWindowMs = 90 * day;

// Fresh posts change quickly, old posts barely move, so the refresh interval grows with age.
export function insightsInterval(ageMs: number) {
  if (ageMs <= 2 * day) return 3 * 60 * 60 * 1000;
  if (ageMs <= 14 * day) return day;
  return 7 * day;
}

export type InsightsReport = {
  status: "OK" | "LOCKED"; collected: number; skippedMissingPermission: number; failed: number; reconnectNeeded: string[]; stoppedEarly: boolean;
};

export type InsightsOptions = { now?: () => Date; limit?: number; budgetMs?: number; holderId?: string; force?: boolean };

// Reads lifetime counters from Meta and stores one snapshot per post per run. It never changes post or account state.
export async function collectPostMetrics(prisma: PrismaClient, client: MetaClient, options: InsightsOptions = {}): Promise<InsightsReport> {
  const clock = options.now ?? (() => new Date());
  const holderId = options.holderId ?? randomUUID();
  const limit = options.limit ?? 20;
  const budgetMs = options.budgetMs ?? 45_000;
  const startedAt = clock().getTime();
  const report: InsightsReport = { status: "OK", collected: 0, skippedMissingPermission: 0, failed: 0, reconnectNeeded: [], stoppedEarly: false };
  const leaseMs = 5 * 60_000;
  if (!(await acquireLease(prisma, insightsLeaseName, holderId, leaseMs, clock()))) return { ...report, status: "LOCKED" };
  try {
    const now = clock();
    const posts = await prisma.socialPost.findMany({
      where: {
        status: "PUBLISHED", externalPostId: { not: null }, publishedAt: { gte: new Date(now.getTime() - trackingWindowMs) },
        // Insights are read from Meta only (X metrics need a paid X API tier).
        account: { isEnabled: true, status: "ACTIVE", platform: { in: ["FACEBOOK_PAGE", "INSTAGRAM"] } }
      },
      select: {
        id: true, externalPostId: true, publishedAt: true,
        account: { select: { id: true, name: true, platform: true, externalId: true, pageTokenCipher: true, connection: { select: { scopes: true } } } },
        metrics: { orderBy: { capturedAt: "desc" }, take: 1, select: { capturedAt: true } }
      },
      orderBy: { publishedAt: "desc" }, take: 500
    });
    const due = posts.filter((post) => {
      if (options.force || !post.publishedAt) return true;
      const last = post.metrics[0]?.capturedAt;
      return !last || now.getTime() - last.getTime() >= insightsInterval(now.getTime() - post.publishedAt.getTime());
    }).sort((a, b) => (a.metrics[0]?.capturedAt.getTime() ?? 0) - (b.metrics[0]?.capturedAt.getTime() ?? 0));

    const blocked = new Set<string>();
    let handled = 0;
    for (const post of due) {
      if (handled >= limit) break;
      if (clock().getTime() - startedAt > budgetMs) { report.stoppedEarly = true; break; }
      if (!(await renewLease(prisma, insightsLeaseName, holderId, leaseMs, clock()))) { report.stoppedEarly = true; break; }
      const { account } = post;
      if (blocked.has(account.id)) continue;
      if (account.platform === "X" || !account.connection.scopes.includes(insightsMetaScopes[account.platform]) || !account.pageTokenCipher) {
        report.skippedMissingPermission += 1;
        blocked.add(account.id);
        continue;
      }
      handled += 1;
      try {
        const token = decryptSocialToken(account.pageTokenCipher, accountContext(account.platform, account.externalId));
        const insights = account.platform === "INSTAGRAM"
          ? await client.getInstagramMediaInsights(post.externalPostId as string, token)
          : await client.getFacebookPostInsights(post.externalPostId as string, token);
        const { unavailable, ...values } = insights;
        await prisma.socialPostMetric.create({ data: { postId: post.id, capturedAt: clock(), unavailable, ...values } });
        report.collected += 1;
      } catch (error) {
        report.failed += 1;
        if (error instanceof MetaApiError && error.requiresReconnect) {
          blocked.add(account.id);
          report.reconnectNeeded.push(account.name);
        }
      }
    }
    return report;
  } finally {
    await releaseLease(prisma, insightsLeaseName, holderId);
  }
}
