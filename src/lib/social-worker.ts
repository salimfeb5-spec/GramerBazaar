import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type { MetaClient } from "@/lib/meta-client";
import { decryptSocialToken } from "@/lib/social-crypto";
import { accountContext } from "@/lib/social-connection";
import { maxAutoAttempts, maxLateMs, publishPost, recoverStalePublishing, releaseScheduledPost, type PublishOptions } from "@/lib/social-posts";
import { parseSocialSettings, socialSettingsKey } from "@/lib/social-settings";

export const socialWorkerName = "social-publisher";

export async function acquireLease(prisma: PrismaClient, name: string, holderId: string, ttlMs: number, now = new Date()) {
  const expiresAt = new Date(now.getTime() + ttlMs);
  try {
    await prisma.socialWorkerLease.create({ data: { name, holderId, expiresAt } });
    return true;
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "P2002")) throw error;
  }
  // Only an expired lease can be taken over, so a live worker is never displaced.
  return (await prisma.socialWorkerLease.updateMany({ where: { name, expiresAt: { lt: now } }, data: { holderId, expiresAt } })).count === 1;
}

export async function renewLease(prisma: PrismaClient, name: string, holderId: string, ttlMs: number, now = new Date()) {
  return (await prisma.socialWorkerLease.updateMany({ where: { name, holderId, expiresAt: { gte: now } }, data: { expiresAt: new Date(now.getTime() + ttlMs) } })).count === 1;
}

export async function releaseLease(prisma: PrismaClient, name: string, holderId: string) {
  await prisma.socialWorkerLease.deleteMany({ where: { name, holderId } });
}

export type WorkerOptions = PublishOptions & { now?: () => Date; batchSize?: number; leaseMs?: number; budgetMs?: number; holderId?: string };
export type WorkerReport = {
  status: "OK" | "LOCKED" | "DISABLED";
  published: number; failed: number; deferred: number; released: number; recovered: number; permalinksFilled: number; stoppedEarly: boolean;
};

const retryKinds = ["TRANSIENT", "RATE_LIMIT", "AMBIGUOUS"];

// Reconciliation: finish bookkeeping for posts Meta already accepted and fill permalinks that could not be fetched at publish time.
async function fillMissingPermalinks(prisma: PrismaClient, client: MetaClient | null, now: Date) {
  if (!client) return 0;
  const posts = await prisma.socialPost.findMany({
    where: { status: "PUBLISHED", permalink: null, externalPostId: { not: null }, publishedAt: { gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) }, account: { platform: { in: ["FACEBOOK_PAGE", "INSTAGRAM"] } } },
    orderBy: { publishedAt: "desc" }, take: 10,
    select: { id: true, externalPostId: true, account: { select: { platform: true, externalId: true, pageTokenCipher: true, status: true } } }
  });
  let filled = 0;
  for (const post of posts) {
    if (!post.externalPostId || !post.account.pageTokenCipher || post.account.status !== "ACTIVE") continue;
    try {
      const token = decryptSocialToken(post.account.pageTokenCipher, accountContext(post.account.platform, post.account.externalId));
      const permalink = await client.getPermalink(post.externalPostId, token, post.account.platform === "INSTAGRAM" ? "INSTAGRAM" : "FACEBOOK_PAGE");
      if (permalink) {
        await prisma.socialPost.update({ where: { id: post.id }, data: { permalink } });
        filled += 1;
      }
    } catch {
      // Best effort; the next run tries again.
    }
  }
  return filled;
}

// One worker pass: due scheduled posts and eligible retries. The lease stops overlapping runs; the per-post reservation stops double publishing.
export async function runSocialWorker(prisma: PrismaClient, client: MetaClient | null, options: WorkerOptions = {}): Promise<WorkerReport> {
  const clock = options.now ?? (() => new Date());
  const holderId = options.holderId ?? randomUUID();
  const leaseMs = options.leaseMs ?? 5 * 60_000;
  const batchSize = options.batchSize ?? 5;
  const startedAt = clock().getTime();
  const budgetMs = options.budgetMs ?? 45_000;
  const report: WorkerReport = { status: "OK", published: 0, failed: 0, deferred: 0, released: 0, recovered: 0, permalinksFilled: 0, stoppedEarly: false };

  if (!(await acquireLease(prisma, socialWorkerName, holderId, leaseMs, clock()))) return { ...report, status: "LOCKED" };
  try {
    report.recovered = await recoverStalePublishing(prisma, clock());
    report.permalinksFilled = await fillMissingPermalinks(prisma, client, clock());
    const settings = parseSocialSettings((await prisma.siteSetting.findUnique({ where: { key: socialSettingsKey }, select: { value: true } }))?.value);
    if (!settings.enabled) return { ...report, status: "DISABLED" };

    const now = clock();
    const scheduled = await prisma.socialPost.findMany({ where: { status: "SCHEDULED", scheduledAt: { lte: now } }, orderBy: { scheduledAt: "asc" }, take: 25, select: { id: true, scheduledAt: true, autoPost: true } });
    const retries = await prisma.socialPost.findMany({
      where: { status: "FAILED", lastErrorKind: { in: retryKinds }, nextAttemptAt: { lte: now }, attempts: { lt: maxAutoAttempts } },
      orderBy: { nextAttemptAt: "asc" }, take: 10, select: { id: true, scheduledAt: true, autoPost: true }
    });
    const queue = [...scheduled.map((post) => ({ ...post, retry: false })), ...retries.map((post) => ({ ...post, retry: true }))];

    let attempted = 0;
    for (const item of queue) {
      if (attempted >= batchSize) break;
      if (clock().getTime() - startedAt > budgetMs) { report.stoppedEarly = true; break; }
      if (!(await renewLease(prisma, socialWorkerName, holderId, leaseMs, clock()))) { report.stoppedEarly = true; break; }

      if (!item.retry && !item.autoPost && item.scheduledAt && clock().getTime() - item.scheduledAt.getTime() > maxLateMs) {
        if (await releaseScheduledPost(prisma, item.id, "SCHEDULE_MISSED", "The scheduled time passed by more than 6 hours. Reschedule this post.")) report.released += 1;
        continue;
      }
      const result = await publishPost(prisma, client, item.id, null, options);
      if (result.ok) { attempted += 1; report.published += 1; continue; }
      if (result.deferred) {
        report.deferred += 1;
        if (item.retry) await prisma.socialPost.updateMany({ where: { id: item.id, status: "FAILED" }, data: { nextAttemptAt: new Date(clock().getTime() + 15 * 60_000) } });
        continue;
      }
      const current = await prisma.socialPost.findUnique({ where: { id: item.id }, select: { status: true } });
      if (current?.status === "FAILED" && result.status === "FAILED") { attempted += 1; report.failed += 1; continue; }
      if (current?.status === "UNKNOWN") { attempted += 1; report.failed += 1; continue; }
      // Blocked for a permanent reason such as an ended campaign window: stop retrying and hand it back to an admin.
      if (current?.status === "SCHEDULED") {
        if (await releaseScheduledPost(prisma, item.id, "SCHEDULE_BLOCKED", result.error)) report.released += 1;
      } else if (current?.status === "FAILED") {
        await prisma.socialPost.updateMany({ where: { id: item.id, status: "FAILED" }, data: { nextAttemptAt: null, lastError: result.error.slice(0, 500) } });
      }
    }
    return report;
  } finally {
    await releaseLease(prisma, socialWorkerName, holderId);
  }
}
