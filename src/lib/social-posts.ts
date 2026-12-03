import type { Prisma, PrismaClient, SocialApprovalAction, SocialPostStatus } from "@prisma/client";
import { MetaApiError, type MetaClient } from "@/lib/meta-client";
import { createXClient, readXConfig, XApiError, xPermalink, type XClient } from "@/lib/x-client";
import { productSocialImage } from "@/lib/social-image";
import { xAccessToken } from "@/lib/social-x-connection";
import { decryptSocialToken } from "@/lib/social-crypto";
import { accountContext, notifyAdmins } from "@/lib/social-connection";
import { checkFreshness, type SocialSnapshot } from "@/lib/social-content";
import { evaluateSocialProduct } from "@/lib/social-drafts";
import { classifyPublishError } from "@/lib/social-publish-errors";
import { parseSocialSettings, socialSettingsKey } from "@/lib/social-settings";
import { checkCaption, type SocialPlatformKey } from "@/lib/social-templates";
import { cancellableStatuses, canTransition, duplicateWindowMs, liveStatuses, publishableStatuses, staleReservationMs } from "@/lib/social-workflow";

// deferred means the post is fine but cannot go out yet (limit, duplicate window, switched off); the worker leaves it queued instead of failing it.
export type PostResult = { ok: true; status: SocialPostStatus; permalink?: string | null; message?: string } | { ok: false; error: string; status?: SocialPostStatus; deferred?: boolean };

// Tests replace the product evaluation; production always uses the Merchant Center check.
export const socialPostDeps = { evaluateProduct: evaluateSocialProduct };

type TransitionOptions = {
  actorId?: string | null;
  type: string;
  detail?: string | null;
  approval?: { action: SocialApprovalAction; reason?: string | null };
  data?: Prisma.SocialPostUpdateManyMutationInput;
};

// Compare-and-set: the update only applies if the post is still in one of the expected statuses, so concurrent actions cannot both win.
async function transition(prisma: PrismaClient, postId: string, from: SocialPostStatus[], to: SocialPostStatus, options: TransitionOptions) {
  return prisma.$transaction(async (tx) => {
    const current = await tx.socialPost.findUnique({ where: { id: postId }, select: { status: true } });
    if (!current || !from.includes(current.status) || !canTransition(current.status, to)) return false;
    const updated = await tx.socialPost.updateMany({ where: { id: postId, status: current.status }, data: { ...options.data, status: to } });
    if (updated.count !== 1) return false;
    await tx.socialPostEvent.create({
      data: { postId, actorId: options.actorId ?? null, type: options.type, fromStatus: current.status, toStatus: to, detail: options.detail?.slice(0, 500) ?? null }
    });
    if (options.approval && options.actorId) {
      await tx.socialPostApproval.create({ data: { postId, actorId: options.actorId, action: options.approval.action, reason: options.approval.reason ?? null } });
    }
    return true;
  });
}

const postInclude = {
  campaign: { select: { status: true, startsAt: true, endsAt: true } },
  account: { select: { id: true, platform: true, externalId: true, parentPageId: true, name: true, username: true, status: true, isEnabled: true, dailyLimit: true, pageTokenCipher: true, connectionId: true, connection: { select: { id: true, status: true } } } }
} satisfies Prisma.SocialPostInclude;

type LoadedPost = Prisma.SocialPostGetPayload<{ include: typeof postInclude }>;

const loadPost = (prisma: PrismaClient, postId: string) => prisma.socialPost.findUnique({ where: { id: postId }, include: postInclude });

type Check = { ok: true } | { ok: false; error: string; stale?: boolean };

// Shared by submit, approve and publish so an old approval can never push out outdated content.
async function checkContent(prisma: PrismaClient, post: LoadedPost): Promise<Check> {
  const problems = checkCaption(post.caption, post.account.platform as SocialPlatformKey);
  if (problems.length) return { ok: false, error: problems[0] };
  if (post.account.platform === "INSTAGRAM" && !post.mediaUrls.length) return { ok: false, error: "Instagram posts need an image." };
  if (!post.productId) return { ok: true };
  const current = await socialPostDeps.evaluateProduct(prisma, post.productId);
  const freshness = checkFreshness(post.snapshot as Partial<SocialSnapshot> | null, current);
  if (freshness.status === "FRESH") return { ok: true };
  return { ok: false, stale: true, error: freshness.reason.includes("new draft") ? freshness.reason : `${freshness.reason} Create a new draft and get it approved again.` };
}

function checkAccount(account: LoadedPost["account"]): Check {
  const provider = account.platform === "X" ? "X" : "Meta";
  if (account.status === "NEEDS_ATTENTION") return { ok: false, error: `This account needs attention. Reconnect ${provider} before publishing.` };
  if (account.status !== "ACTIVE") return { ok: false, error: "This account is not active." };
  if (!account.isEnabled) return { ok: false, error: "This account is disabled." };
  if (account.connection.status !== "ACTIVE") return { ok: false, error: `The ${provider} connection is not active. Reconnect ${provider}.` };
  return { ok: true };
}

export async function submitPost(prisma: PrismaClient, postId: string, actorId: string): Promise<PostResult> {
  const post = await loadPost(prisma, postId);
  if (!post) return { ok: false, error: "Post not found." };
  if (post.status !== "DRAFT") return { ok: false, error: "Only drafts can be submitted.", status: post.status };
  const account = checkAccount(post.account);
  if (!account.ok) return account;
  const content = await checkContent(prisma, post);
  if (!content.ok) return content;
  const moved = await transition(prisma, postId, ["DRAFT"], "PENDING_APPROVAL", { actorId, type: "SUBMITTED", approval: { action: "SUBMIT" } });
  return moved ? { ok: true, status: "PENDING_APPROVAL" } : { ok: false, error: "The post changed. Refresh and try again." };
}

export async function approvePost(prisma: PrismaClient, postId: string, actorId: string): Promise<PostResult> {
  const post = await loadPost(prisma, postId);
  if (!post) return { ok: false, error: "Post not found." };
  if (post.status !== "PENDING_APPROVAL") return { ok: false, error: "Only pending posts can be approved.", status: post.status };
  const account = checkAccount(post.account);
  if (!account.ok) return account;
  const content = await checkContent(prisma, post);
  if (!content.ok) return content;
  const moved = await transition(prisma, postId, ["PENDING_APPROVAL"], "APPROVED", { actorId, type: "APPROVED", approval: { action: "APPROVE" } });
  return moved ? { ok: true, status: "APPROVED" } : { ok: false, error: "The post changed. Refresh and try again." };
}

export async function rejectPost(prisma: PrismaClient, postId: string, actorId: string, reason: string): Promise<PostResult> {
  const trimmed = reason.trim();
  if (!trimmed) return { ok: false, error: "A rejection reason is required." };
  const moved = await transition(prisma, postId, ["PENDING_APPROVAL"], "REJECTED", { actorId, type: "REJECTED", detail: trimmed, approval: { action: "REJECT", reason: trimmed.slice(0, 500) } });
  return moved ? { ok: true, status: "REJECTED" } : { ok: false, error: "Only pending posts can be rejected." };
}

export async function cancelPost(prisma: PrismaClient, postId: string, actorId: string): Promise<PostResult> {
  const moved = await transition(prisma, postId, cancellableStatuses, "CANCELLED", { actorId, type: "CANCELLED", approval: { action: "CANCEL" } });
  return moved ? { ok: true, status: "CANCELLED" } : { ok: false, error: "This post can no longer be cancelled." };
}

export const maxAutoAttempts = 3;
export const maxLateMs = 6 * 60 * 60 * 1000;
const maxScheduleAheadMs = 90 * 24 * 60 * 60 * 1000;

// A campaign window is checked when scheduling and again at publish time, so ending a campaign stops queued posts.
function checkCampaignWindow(campaign: LoadedPost["campaign"], at: Date): Check {
  if (!campaign) return { ok: true };
  if (campaign.status === "CANCELLED" || campaign.status === "ENDED") return { ok: false, error: "The campaign is no longer running." };
  if (campaign.startsAt && at < campaign.startsAt) return { ok: false, error: "The campaign has not started yet." };
  if (campaign.endsAt && at > campaign.endsAt) return { ok: false, error: "The campaign window has ended." };
  return { ok: true };
}

const utcDayStart = (date: Date) => {
  const start = new Date(date);
  start.setUTCHours(0, 0, 0, 0);
  return start;
};

const dailyLimitFor = (settings: { maxPostsPerDay: number }, account: { dailyLimit: number }) => Math.min(settings.maxPostsPerDay, account.dailyLimit);

async function loadSettings(prisma: PrismaClient) {
  return parseSocialSettings((await prisma.siteSetting.findUnique({ where: { key: socialSettingsKey }, select: { value: true } }))?.value);
}

// Scheduling reserves a slot, so the per-day limit also counts posts already scheduled for that UTC day.
export async function schedulePost(prisma: PrismaClient, postId: string, actorId: string, scheduledAt: Date, now = new Date()): Promise<PostResult> {
  if (Number.isNaN(scheduledAt.getTime())) return { ok: false, error: "Choose a valid date and time." };
  if (scheduledAt.getTime() < now.getTime() + 60_000) return { ok: false, error: "Schedule at least one minute in the future." };
  if (scheduledAt.getTime() > now.getTime() + maxScheduleAheadMs) return { ok: false, error: "Schedule no more than 90 days ahead." };
  const post = await loadPost(prisma, postId);
  if (!post) return { ok: false, error: "Post not found." };
  if (post.status !== "APPROVED" && post.status !== "SCHEDULED") return { ok: false, error: "Only approved posts can be scheduled.", status: post.status };
  const account = checkAccount(post.account);
  if (!account.ok) return account;
  const window = checkCampaignWindow(post.campaign, scheduledAt);
  if (!window.ok) return window;
  const content = await checkContent(prisma, post);
  if (!content.ok) {
    if (content.stale) {
      await transition(prisma, postId, ["APPROVED", "SCHEDULED"], "DRAFT", { actorId, type: "REAPPROVAL_REQUIRED", detail: content.error, data: { scheduledAt: null }, approval: { action: "REQUIRE_REAPPROVAL", reason: content.error.slice(0, 500) } });
    }
    return content;
  }
  const settings = await loadSettings(prisma);
  const day = utcDayStart(scheduledAt);
  const nextDay = new Date(day.getTime() + 24 * 60 * 60 * 1000);
  const booked = await prisma.socialPost.count({
    where: { accountId: post.accountId, id: { not: post.id }, OR: [{ status: "SCHEDULED", scheduledAt: { gte: day, lt: nextDay } }, { status: "PUBLISHED", publishedAt: { gte: day, lt: nextDay } }] }
  });
  const limit = dailyLimitFor(settings, post.account);
  if (booked >= limit) return { ok: false, error: `That day already has ${limit} posts for this account.` };
  const detail = scheduledAt.toISOString();
  if (post.status === "SCHEDULED") {
    const updated = await prisma.$transaction(async (tx) => {
      const changed = await tx.socialPost.updateMany({ where: { id: postId, status: "SCHEDULED" }, data: { scheduledAt, nextAttemptAt: null } });
      if (changed.count === 1) await tx.socialPostEvent.create({ data: { postId, actorId, type: "RESCHEDULED", fromStatus: "SCHEDULED", toStatus: "SCHEDULED", detail } });
      return changed.count === 1;
    });
    return updated ? { ok: true, status: "SCHEDULED" } : { ok: false, error: "The post changed. Refresh and try again." };
  }
  const moved = await transition(prisma, postId, ["APPROVED"], "SCHEDULED", { actorId, type: "SCHEDULED", detail, data: { scheduledAt, nextAttemptAt: null } });
  return moved ? { ok: true, status: "SCHEDULED" } : { ok: false, error: "The post changed. Refresh and try again." };
}

export async function unschedulePost(prisma: PrismaClient, postId: string, actorId: string): Promise<PostResult> {
  const moved = await transition(prisma, postId, ["SCHEDULED"], "APPROVED", { actorId, type: "UNSCHEDULED", data: { scheduledAt: null } });
  return moved ? { ok: true, status: "APPROVED" } : { ok: false, error: "Only scheduled posts can be unscheduled." };
}

async function postsToday(prisma: PrismaClient, accountId: string, excludeId: string) {
  const start = utcDayStart(new Date());
  return prisma.socialPost.count({
    where: { accountId, id: { not: excludeId }, OR: [{ status: "PUBLISHED", publishedAt: { gte: start } }, { status: { in: ["PUBLISHING", "UNKNOWN"] }, reservedAt: { gte: start } }] }
  });
}

export type PublishOptions = {
  confirmNotPosted?: boolean; sleep?: (ms: number) => Promise<void>; pollAttempts?: number;
  /** X client; defaults to one built from X_CLIENT_ID / X_CLIENT_SECRET. */
  xClient?: XClient | null;
  /** Loads the post image (X needs the bytes). Defaults to an HTTPS fetch of the image URL. */
  fetchImage?: (url: string) => Promise<Buffer>;
};

const maxXImageBytes = 5 * 1024 * 1024;

async function defaultFetchImage(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new MetaApiError(`The post image could not be loaded (HTTP ${response.status}).`, 0);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > maxXImageBytes) throw new MetaApiError("The post image is larger than 5 MB.", 400);
  return bytes;
}

function resolveXClient(options: PublishOptions) {
  if (options.xClient !== undefined) return options.xClient;
  const config = readXConfig();
  return config ? createXClient(config) : null;
}

// Publish Now and Retry both land here. Every guard runs before the post is reserved, so a blocked post never reaches Meta.
export async function publishPost(prisma: PrismaClient, client: MetaClient | null, postId: string, actorId: string | null, options: PublishOptions = {}): Promise<PostResult> {
  const post = await loadPost(prisma, postId);
  if (!post) return { ok: false, error: "Post not found." };
  if (post.status === "PUBLISHED") return { ok: false, error: "This post is already published.", status: post.status };
  if (post.status === "CANCELLED") return { ok: false, error: "This post was cancelled.", status: post.status };
  if (!publishableStatuses.includes(post.status)) return { ok: false, error: "This post is not approved for publishing.", status: post.status };
  if (post.status === "UNKNOWN" && !options.confirmNotPosted) {
    return { ok: false, error: "Meta did not confirm this post. Check the account, then confirm it was not posted before retrying.", status: post.status };
  }

  const settings = await loadSettings(prisma);
  if (!settings.enabled) return { ok: false, error: "Social publishing is switched off in settings.", deferred: true };

  const account = checkAccount(post.account);
  if (!account.ok) return { ...account, deferred: true };
  if (!post.account.pageTokenCipher) return { ok: false, error: post.account.platform === "X" ? "No X token is stored. Reconnect X." : "No Page token is stored for this account. Reconnect Meta.", deferred: true };
  const xClient = post.account.platform === "X" ? resolveXClient(options) : null;
  if (post.account.platform === "X" && !xClient) return { ok: false, error: "X is not configured (X_CLIENT_ID / X_CLIENT_SECRET).", deferred: true };
  if (post.account.platform !== "X" && !client) return { ok: false, error: "Meta is not configured (META_APP_ID / META_APP_SECRET).", deferred: true };
  const window = checkCampaignWindow(post.campaign, new Date());
  if (!window.ok) return window;

  const content = await checkContent(prisma, post);
  if (!content.ok) {
    if (content.stale) {
      await transition(prisma, postId, ["APPROVED", "SCHEDULED", "FAILED"], "DRAFT", { actorId, type: "REAPPROVAL_REQUIRED", detail: content.error, data: { scheduledAt: null, nextAttemptAt: null }, approval: actorId ? { action: "REQUIRE_REAPPROVAL", reason: content.error.slice(0, 500) } : undefined });
    }
    return content;
  }

  const limit = dailyLimitFor(settings, post.account);
  if ((await postsToday(prisma, post.accountId, post.id)) >= limit) return { ok: false, error: `The daily limit of ${limit} posts for this account is reached.`, deferred: true };

  if (post.productId) {
    const duplicate = await prisma.socialPost.findFirst({
      where: { id: { not: post.id }, accountId: post.accountId, productId: post.productId, status: { in: liveStatuses }, updatedAt: { gte: new Date(Date.now() - duplicateWindowMs) } },
      select: { id: true }
    });
    if (duplicate) return { ok: false, error: "This product was already posted to this account in the last 24 hours.", deferred: true };
  }

  const previousStatus = post.status;
  const reserved = await transition(prisma, postId, ["APPROVED", "SCHEDULED", "FAILED", "UNKNOWN"], "PUBLISHING", {
    actorId, type: previousStatus === "FAILED" || previousStatus === "UNKNOWN" ? "RETRY_STARTED" : "PUBLISH_STARTED",
    data: { reservedAt: new Date(), attempts: { increment: 1 }, lastError: null, lastErrorKind: null, nextAttemptAt: null }
  });
  if (!reserved) return { ok: false, error: "This post is already being published or changed. Refresh and try again." };

  const snapshot = (post.snapshot ?? {}) as Record<string, unknown>;
  let externalId: string | null = null;
  let stage: "prepare" | "publish" = "prepare";
  if (post.account.platform === "X" && xClient) {
    try {
      const accessToken = await xAccessToken(prisma, xClient, { id: post.account.id, externalId: post.account.externalId, pageTokenCipher: post.account.pageTokenCipher, connectionId: post.account.connectionId });
      const mediaIds: string[] = [];
      const image = post.mediaUrls[0];
      if (image) {
        let bytes: Buffer;
        try {
          // The product photo is read straight from the database (same JPEG Meta fetches from /api/social/image).
          bytes = options.fetchImage ? await options.fetchImage(image) : post.productId ? await productSocialImage(prisma, post.productId) : await defaultFetchImage(image);
        } catch (error) {
          throw new XApiError(`The product image could not be prepared for X: ${error instanceof Error ? error.message : "unknown error"}`, 0);
        }
        mediaIds.push(await xClient.uploadImage(accessToken, bytes));
      }
      stage = "publish";
      externalId = (await xClient.createPost(accessToken, post.caption, mediaIds)).id;
    } catch (error) {
      return handleFailure(prisma, post, error, stage, actorId);
    }
    const permalink = xPermalink(post.account.username, externalId);
    await prisma.socialPost.update({ where: { id: postId }, data: { externalPostId: externalId } }).catch(() => undefined);
    await transition(prisma, postId, ["PUBLISHING"], "PUBLISHED", { actorId, type: "PUBLISHED", detail: externalId, data: { externalPostId: externalId, permalink, publishedAt: new Date(), lastError: null } });
    return { ok: true, status: "PUBLISHED", permalink };
  }
  if (!client) return handleFailure(prisma, post, new MetaApiError("Meta is not configured.", 0), "prepare", actorId);
  const token = decryptSocialToken(post.account.pageTokenCipher, accountContext(post.account.platform, post.account.externalId));
  try {
    const image = post.mediaUrls[0];
    if (post.account.platform === "FACEBOOK_PAGE") {
      stage = "publish";
      const result = image
        ? await client.publishPagePhoto(post.account.externalId, token, image, post.caption)
        : await client.publishPageText(post.account.externalId, token, post.caption);
      externalId = result.postId;
    } else {
      let container = previousStatus === "FAILED" && typeof snapshot.publishContainerId === "string" ? snapshot.publishContainerId : null;
      if (!container) {
        container = await client.createInstagramContainer(post.account.externalId, token, image, post.caption);
        await prisma.socialPost.update({ where: { id: postId }, data: { snapshot: { ...snapshot, publishContainerId: container } as Prisma.InputJsonValue } });
      }
      const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
      const attempts = options.pollAttempts ?? 10;
      let status = "IN_PROGRESS";
      for (let index = 0; index < attempts; index += 1) {
        status = await client.instagramContainerStatus(container, token);
        if (status === "FINISHED") break;
        if (status === "ERROR" || status === "EXPIRED") throw new MetaApiError(`Instagram could not process the image (${status}).`, 400, 100);
        await sleep(2000);
      }
      if (status !== "FINISHED") throw new MetaApiError("Instagram is still processing the image.", 400, 100, 2207027);
      stage = "publish";
      externalId = (await client.publishInstagramContainer(post.account.externalId, token, container)).postId;
    }
  } catch (error) {
    return handleFailure(prisma, post, error, stage, actorId);
  }

  // The post is live at this point; record the id first so reconciliation can finish the job even if the next write fails.
  await prisma.socialPost.update({ where: { id: postId }, data: { externalPostId: externalId } }).catch(() => undefined);
  const permalink = await client.getPermalink(externalId, token, post.account.platform === "INSTAGRAM" ? "INSTAGRAM" : "FACEBOOK_PAGE").catch(() => null);
  await transition(prisma, postId, ["PUBLISHING"], "PUBLISHED", { actorId, type: "PUBLISHED", detail: externalId, data: { externalPostId: externalId, permalink, publishedAt: new Date(), lastError: null } });
  return { ok: true, status: "PUBLISHED", permalink };
}

async function handleFailure(prisma: PrismaClient, post: LoadedPost, error: unknown, stage: "prepare" | "publish", actorId: string | null): Promise<PostResult> {
  const failure = classifyPublishError(error);
  // A write that may have succeeded must never be retried blindly; an admin has to confirm.
  const ambiguous = failure.kind === "AMBIGUOUS" && stage === "publish";
  const status: SocialPostStatus = ambiguous ? "UNKNOWN" : "FAILED";
  const message = failure.kind === "AMBIGUOUS" && !ambiguous ? "Meta did not respond while preparing the post. Retry." : failure.message;
  // Only transient and rate-limit failures are retried by the worker, with growing delays; everything else waits for an admin.
  const autoRetry = !ambiguous && (failure.kind === "TRANSIENT" || failure.kind === "RATE_LIMIT" || (failure.kind === "AMBIGUOUS" && stage === "prepare"));
  const delayMs = (failure.kind === "RATE_LIMIT" ? 30 : 5) * 60_000 * 2 ** Math.max(0, post.attempts);
  await transition(prisma, post.id, ["PUBLISHING"], status, {
    actorId, type: ambiguous ? "PUBLISH_UNKNOWN" : "PUBLISH_FAILED", detail: `${failure.kind}: ${message}`,
    data: { lastError: message, lastErrorKind: failure.kind, nextAttemptAt: autoRetry ? new Date(Date.now() + delayMs) : null }
  });
  if (failure.kind === "RECONNECT") {
    await prisma.socialAccount.update({ where: { id: post.accountId }, data: { status: "NEEDS_ATTENTION", lastError: message } });
    if (failure.code === 190 || post.account.platform === "X") await prisma.socialConnection.update({ where: { id: post.account.connectionId }, data: { status: "EXPIRED", lastError: message } });
    const provider = post.account.platform === "X" ? "X" : "Meta";
    await notifyAdmins(prisma, "Social account needs attention", `${post.account.name}: publishing failed because ${provider} access was lost. Reconnect ${provider}.`);
  }
  return { ok: false, error: message, status };
}

// Used by the worker when a scheduled post can no longer go out as planned. The post stays approved so an admin can reschedule it.
export async function releaseScheduledPost(prisma: PrismaClient, postId: string, type: string, detail: string) {
  return transition(prisma, postId, ["SCHEDULED"], "APPROVED", { type, detail, data: { scheduledAt: null, lastError: detail.slice(0, 500) } });
}

// Posts stuck in PUBLISHING (crashed worker, lost response) cannot be trusted either way, so they need manual confirmation.
export async function recoverStalePublishing(prisma: PrismaClient, now = new Date()) {
  const stale = await prisma.socialPost.findMany({ where: { status: "PUBLISHING", reservedAt: { lt: new Date(now.getTime() - staleReservationMs) } }, select: { id: true, externalPostId: true } });
  let recovered = 0;
  for (const post of stale) {
    // An id was already stored, so Meta accepted the post and only the final bookkeeping was lost.
    const moved = post.externalPostId
      ? await transition(prisma, post.id, ["PUBLISHING"], "PUBLISHED", { type: "RECONCILED_PUBLISHED", detail: post.externalPostId, data: { publishedAt: now, lastError: null } })
      : await transition(prisma, post.id, ["PUBLISHING"], "UNKNOWN", { type: "PUBLISH_STALE", detail: "The publish attempt never reported back.", data: { lastError: "The publish attempt never reported back. Check the account before retrying." } });
    if (moved) recovered += 1;
  }
  return recovered;
}

const queueSelect = {
  id: true, caption: true, status: true, mediaUrls: true, snapshot: true, createdAt: true, updatedAt: true, publishedAt: true, scheduledAt: true,
  externalPostId: true, permalink: true, attempts: true, lastError: true, lastErrorKind: true, nextAttemptAt: true, productId: true,
  campaign: { select: { name: true, startsAt: true, endsAt: true } },
  account: { select: { id: true, name: true, platform: true, status: true, isEnabled: true } },
  createdBy: { select: { name: true, email: true } }
} satisfies Prisma.SocialPostSelect;

export async function listPostQueue(prisma: PrismaClient, statuses?: SocialPostStatus[], take = 100) {
  await recoverStalePublishing(prisma);
  return prisma.socialPost.findMany({
    where: { status: { in: statuses?.length ? statuses : ["PENDING_APPROVAL", "APPROVED", "SCHEDULED", "PUBLISHING", "PUBLISHED", "FAILED", "UNKNOWN", "REJECTED"] } },
    orderBy: { updatedAt: "desc" }, take, select: queueSelect
  });
}

export async function listPostEvents(prisma: PrismaClient, postId: string) {
  return prisma.socialPostEvent.findMany({ where: { postId }, orderBy: { createdAt: "asc" }, select: { id: true, type: true, fromStatus: true, toStatus: true, detail: true, createdAt: true, actorId: true } });
}
