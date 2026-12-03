import type { Prisma, PrismaClient } from "@prisma/client";
import { PUBLIC_PRODUCT_STATUSES } from "@/lib/product-status";
import {
  addToRun,
  evaluateProduct,
  feedFooter,
  feedHeader,
  itemToCsv,
  itemToJson,
  itemToXml,
  merchantSettingsKey,
  merchantStatusKey,
  newMerchantRun,
  parseMerchantSettings,
  parseMerchantStatus,
  type FeedFormat,
  type MerchantContext,
  type MerchantProductRow,
  type MerchantStatus,
  type MerchantSummary
} from "@/lib/google-merchant";

export const merchantBatchSize = 500;

export const productSelect = {
  id: true, name: true, slug: true, description: true, price: true, compareAt: true, currency: true, image: true, images: true,
  stock: true, status: true, isActive: true, isApproved: true, approvalStatus: true, rejectionReason: true, adultContentMatches: true,
  brand: true, gender: true, ageGroup: true, sku: true, barcode: true, shippingWeight: true, shippingIncluded: true,
  category: { select: { id: true, name: true, slug: true } },
  vendor: { select: { name: true, slug: true, isApproved: true } },
  media: { where: { type: "IMAGE" }, select: { id: true, type: true, position: true }, orderBy: { position: "asc" } },
  productVariants: { select: { id: true, size: true, color: true, stock: true }, orderBy: [{ size: "asc" }, { color: "asc" }], take: 10 }
} satisfies Prisma.ProductSelect;

export type BatchFetcher = (cursor: string | null, take: number) => Promise<MerchantProductRow[]>;

export function prismaBatchFetcher(client: PrismaClient, scope: "feed" | "all", vendorSlug?: string): BatchFetcher {
  const where: Prisma.ProductWhereInput = {
    ...(scope === "feed" ? { isApproved: true, approvalStatus: "APPROVED", isActive: true, status: { in: [...PUBLIC_PRODUCT_STATUSES] } } : {}),
    ...(vendorSlug ? { vendor: { slug: vendorSlug } } : {})
  };
  return (cursor, take) => client.product.findMany({
    where: { ...where, ...(cursor ? { id: { gt: cursor } } : {}) },
    orderBy: { id: "asc" },
    take,
    select: productSelect
  });
}

const encoder = new TextEncoder();

// Pulls one database batch per read so memory stays flat for very large catalogs.
export function streamMerchantFeed(format: FeedFormat, fetchBatch: BatchFetcher, context: MerchantContext, now = new Date(), batchSize = merchantBatchSize) {
  let cursor: string | null = null;
  let started = false;
  let finished = false;
  let first = true;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!started) {
        started = true;
        controller.enqueue(encoder.encode(feedHeader(format, context, now)));
        return;
      }
      if (finished) return;
      const rows = await fetchBatch(cursor, batchSize);
      let chunk = "";
      for (const row of rows) {
        for (const item of evaluateProduct(row, context).items) {
          if (format === "xml") chunk += itemToXml(item);
          else if (format === "csv") chunk += itemToCsv(item);
          else { chunk += `${first ? "" : ","}${itemToJson(item)}`; first = false; }
        }
      }
      if (rows.length < batchSize) {
        finished = true;
        chunk += feedFooter(format);
      } else cursor = rows[rows.length - 1].id;
      if (chunk) controller.enqueue(encoder.encode(chunk));
      if (finished) controller.close();
    }
  });
}

export type MerchantStore = { load(): Promise<MerchantStatus>; save(status: MerchantStatus): Promise<void> };

export function prismaMerchantStore(client: PrismaClient): MerchantStore {
  return {
    async load() {
      const stored = await client.siteSetting.findUnique({ where: { key: merchantStatusKey }, select: { value: true } });
      return parseMerchantStatus(stored?.value);
    },
    async save(status) {
      const value = JSON.stringify(status);
      await client.siteSetting.upsert({ where: { key: merchantStatusKey }, create: { key: merchantStatusKey, value }, update: { value } });
    }
  };
}

export async function loadMerchantSettings(client: PrismaClient) {
  const stored = await client.siteSetting.findUnique({ where: { key: merchantSettingsKey }, select: { value: true } });
  return parseMerchantSettings(stored?.value);
}

export type RefreshResult = { status: "completed" | "partial" | "busy"; processed: number; summary: MerchantSummary | null };

// Validates the whole catalog in resumable batches. A run that exceeds the time budget saves its cursor and
// continues on the next call, so catalogs of any size converge without a single long request.
export async function runMerchantRefresh(options: {
  fetchBatch: BatchFetcher;
  store: MerchantStore;
  context: MerchantContext;
  budgetMs?: number;
  batchSize?: number;
  restart?: boolean;
  now?: () => Date;
}): Promise<RefreshResult> {
  const clock = options.now ?? (() => new Date());
  const budgetMs = options.budgetMs ?? 45_000;
  const batchSize = options.batchSize ?? merchantBatchSize;
  const started = clock();
  const status = await options.store.load();
  if (status.run?.leaseUntil && new Date(status.run.leaseUntil) > started) return { status: "busy", processed: 0, summary: status.summary };
  const run = !options.restart && status.run ? status.run : newMerchantRun(started);
  let processed = 0;
  for (;;) {
    run.leaseUntil = new Date(clock().getTime() + budgetMs + 30_000).toISOString();
    await options.store.save({ ...status, run });
    const rows = await options.fetchBatch(run.cursor, batchSize);
    for (const row of rows) addToRun(run, row, evaluateProduct(row, options.context));
    processed += rows.length;
    if (rows.length < batchSize) break;
    run.cursor = rows[rows.length - 1].id;
    if (clock().getTime() - started.getTime() >= budgetMs) {
      run.leaseUntil = null;
      await options.store.save({ ...status, run });
      return { status: "partial", processed, summary: status.summary };
    }
  }
  const { startedAt: _startedAt, cursor: _cursor, leaseUntil: _leaseUntil, ...totals } = run;
  void _startedAt; void _cursor; void _leaseUntil;
  const summary: MerchantSummary = { ...totals, completedAt: clock().toISOString() };
  await options.store.save({ ...status, run: null, summary, lastRefreshAt: summary.completedAt });
  return { status: "completed", processed, summary };
}

// Records when the feed was last requested, at most once every five minutes.
export async function recordFeedFetch(store: MerchantStore, now = new Date()) {
  const status = await store.load();
  if (status.lastFetchAt && now.getTime() - new Date(status.lastFetchAt).getTime() < 5 * 60 * 1000) return;
  await store.save({ ...status, lastFetchAt: now.toISOString() });
}
