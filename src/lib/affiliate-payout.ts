import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { affiliateOrderClearRows } from "@/lib/affiliate-eligibility";
import { formatCurrency } from "@/lib/currency";

export const AFFILIATE_MINIMUM_PAYOUT = new Prisma.Decimal("1.00");
const LEASE_MS = 5 * 60 * 1000;
const IDEMPOTENCY_WINDOW_MS = 23 * 60 * 60 * 1000;
const MAX_EARNINGS_PER_PAYOUT = 100;
const FAILURE_BACKOFF_MS = 6 * 60 * 60 * 1000;
const STRIPE_CHECK_LIMIT = 25;

export type AffiliateTransfer = {
  id: string;
  amount: number;
  currency: string;
  destination?: string | { id: string } | null;
  metadata?: Record<string, string> | null;
  reversed?: boolean;
  amount_reversed?: number;
};

export type AffiliateStripeClient = {
  transfers: {
    list(params: { transfer_group: string; limit: number }): Promise<{ data: AffiliateTransfer[] }>;
    create(
      params: {
        amount: number;
        currency: string;
        destination: string;
        transfer_group: string;
        metadata: Record<string, string>;
      },
      options: { idempotencyKey: string }
    ): Promise<AffiliateTransfer>;
    retrieve(id: string): Promise<AffiliateTransfer>;
  };
  accounts: {
    retrieve(id: string): Promise<{
      details_submitted?: boolean;
      payouts_enabled?: boolean;
      capabilities?: { transfers?: string } | null;
    }>;
  };
};

export type AffiliatePayoutExecution =
  | { status: "paid"; transferId: string | null }
  | { status: "failed"; reason: string }
  | { status: "retry"; reason: string }
  | { status: "unknown"; reason: string }
  | { status: "review"; reason: string }
  | { status: "skipped" };

const toCents = (amount: Prisma.Decimal) => amount.mul(100).toDecimalPlaces(0).toNumber();
const transferGroup = (payoutId: string) => `affiliate_payout_${payoutId}`;
const destinationId = (transfer: AffiliateTransfer) =>
  typeof transfer.destination === "string" ? transfer.destination : transfer.destination?.id;

async function lockRows(transaction: Prisma.TransactionClient, table: "OrderItem" | "AffiliateEarning", ids: string[]) {
  if (ids.length === 0) return;
  const sorted = [...ids].sort();
  await transaction.$queryRaw(Prisma.sql`SELECT "id" FROM ${Prisma.raw(`"${table}"`)} WHERE "id" IN (${Prisma.join(sorted)}) ORDER BY "id" FOR UPDATE`);
}

async function lockWallet(transaction: Prisma.TransactionClient, affiliateId: string) {
  await transaction.$queryRaw`SELECT "affiliateId" FROM "AffiliateWallet" WHERE "affiliateId" = ${affiliateId} FOR UPDATE`;
}

async function addEvent(transaction: Prisma.TransactionClient, payoutId: string, type: string, message: string) {
  await transaction.affiliatePayoutEvent.create({ data: { payoutId, type, message: message.slice(0, 500) } });
}

async function settlePaid(
  transaction: Prisma.TransactionClient,
  payoutId: string,
  transfer: { id: string; status: string } | null,
  now: Date
): Promise<"settled" | "already" | "conflict"> {
  const reference = await transaction.affiliatePayout.findUniqueOrThrow({
    where: { id: payoutId },
    select: { affiliateId: true, items: { select: { earningId: true } } }
  });
  await lockRows(transaction, "AffiliateEarning", reference.items.map((item) => item.earningId));
  await lockWallet(transaction, reference.affiliateId);
  const payout = await transaction.affiliatePayout.findUniqueOrThrow({ where: { id: payoutId }, include: { items: true } });
  if (payout.status === "PAID") return "already";
  if (payout.status !== "PROCESSING") return "conflict";

  for (const item of payout.items) {
    const updated = await transaction.affiliateEarning.updateMany({
      where: { id: item.earningId, status: "PROCESSING" },
      data: { status: "PAID" }
    });
    if (updated.count !== 1) throw new Error("Affiliate earning is not in the processing payout state.");
    await transaction.affiliateEarningEntry.create({
      data: {
        earningId: item.earningId,
        type: "PAYOUT",
        amount: item.amount,
        idempotencyKey: `affiliate-payout-${payout.id}-${item.earningId}`
      }
    });
  }
  const wallet = await transaction.affiliateWallet.updateMany({
    where: { affiliateId: payout.affiliateId, processingBalance: { gte: payout.grossAmount } },
    data: { processingBalance: { decrement: payout.grossAmount }, paidBalance: { increment: payout.grossAmount } }
  });
  if (wallet.count !== 1) throw new Error("Affiliate wallet does not cover the processing payout.");
  await transaction.affiliatePayout.update({
    where: { id: payout.id },
    data: {
      status: "PAID",
      paidAt: now,
      stripeTransferId: transfer?.id ?? payout.stripeTransferId,
      transferStatus: transfer?.status ?? payout.transferStatus,
      outcomeUnknown: false,
      leaseUntil: null,
      failureReason: null
    }
  });
  await addEvent(transaction, payout.id, "PAID", transfer ? `Stripe transfer ${transfer.id} confirmed.` : "Payout fully offset by recovery balance.");
  await transaction.notification.create({
    data: {
      userId: payout.affiliateId,
      href: "/affiliate",
      title: "Affiliate payout sent",
      message: payout.amount.greaterThan(0)
        ? `Your affiliate payout of ${formatCurrency(Number(payout.amount))} was sent to your Stripe account.`
        : `Your affiliate payout of ${formatCurrency(Number(payout.grossAmount))} was applied to an earlier refund balance.`
    },
    select: { id: true }
  });
  return "settled";
}

async function releasePayout(
  transaction: Prisma.TransactionClient,
  payoutId: string,
  finalStatus: "FAILED" | "REVERSED",
  reason: string,
  options: { hold?: boolean } = {}
) {
  const reference = await transaction.affiliatePayout.findUniqueOrThrow({
    where: { id: payoutId },
    select: { affiliateId: true, items: { select: { earningId: true } } }
  });
  await lockRows(transaction, "AffiliateEarning", reference.items.map((item) => item.earningId));
  await lockWallet(transaction, reference.affiliateId);
  const payout = await transaction.affiliatePayout.findUniqueOrThrow({ where: { id: payoutId }, include: { items: true } });
  if (payout.status === "FAILED" || payout.status === "REVERSED") return false;
  if (payout.status === "PAID" && finalStatus !== "REVERSED") return false;
  const wasPaid = payout.status === "PAID";

  let restored = new Prisma.Decimal(0);
  let reversedSinceClaim = new Prisma.Decimal(0);
  for (const item of payout.items) {
    const earning = await transaction.affiliateEarning.findUniqueOrThrow({ where: { id: item.earningId } });
    const remaining = earning.amount.sub(earning.reversedAmount);
    restored = restored.add(remaining);
    reversedSinceClaim = reversedSinceClaim.add(item.amount.sub(remaining));
    await transaction.affiliateEarning.update({
      where: { id: earning.id },
      data: { status: remaining.greaterThan(0) ? "APPROVED" : "REVERSED" }
    });
    if (wasPaid) {
      await transaction.affiliateEarningEntry.create({
        data: {
          earningId: earning.id,
          type: "PAYOUT_REVERSAL",
          amount: item.amount.negated(),
          idempotencyKey: `affiliate-payout-reversal-${payout.id}-${earning.id}`
        }
      });
    }
  }
  const wallet = await transaction.affiliateWallet.findUniqueOrThrow({ where: { affiliateId: payout.affiliateId } });
  const source = wasPaid ? wallet.paidBalance : wallet.processingBalance;
  if (source.lessThan(payout.grossAmount)) throw new Error("Affiliate wallet does not cover the payout being released.");
  const recovery = Prisma.Decimal.max(0, wallet.recoveryBalance.add(payout.recoveryApplied).sub(reversedSinceClaim));
  await transaction.affiliateWallet.update({
    where: { affiliateId: payout.affiliateId },
    data: {
      approvedBalance: { increment: restored },
      recoveryBalance: recovery,
      ...(wasPaid ? { paidBalance: { decrement: payout.grossAmount } } : { processingBalance: { decrement: payout.grossAmount } }),
      ...(options.hold ? { payoutHold: true } : {})
    }
  });
  await transaction.affiliatePayout.update({
    where: { id: payout.id },
    data: { status: finalStatus, failureReason: reason.slice(0, 500), leaseUntil: null, outcomeUnknown: false }
  });
  await addEvent(transaction, payout.id, finalStatus, reason);
  return true;
}

async function flagForReview(client: PrismaClient, payoutId: string, affiliateId: string, reason: string) {
  await client.$transaction(async (transaction) => {
    await lockWallet(transaction, affiliateId);
    await transaction.affiliateWallet.update({ where: { affiliateId }, data: { payoutHold: true } });
    await transaction.affiliatePayout.update({
      where: { id: payoutId },
      data: { outcomeUnknown: true, failureReason: reason.slice(0, 500), leaseUntil: null }
    });
    await addEvent(transaction, payoutId, "REVIEW_REQUIRED", reason);
  });
}

export async function claimAffiliatePayout(client: PrismaClient, affiliateId: string, now = new Date()) {
  return client.$transaction(async (transaction) => {
    const candidates = await transaction.affiliateEarning.findMany({
      where: { affiliateId, status: "APPROVED" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: MAX_EARNINGS_PER_PAYOUT,
      select: { id: true, orderItemId: true }
    });
    if (candidates.length === 0) return null;
    await lockRows(transaction, "OrderItem", candidates.map((candidate) => candidate.orderItemId));
    await lockRows(transaction, "AffiliateEarning", candidates.map((candidate) => candidate.id));
    await lockWallet(transaction, affiliateId);

    const wallet = await transaction.affiliateWallet.findUnique({ where: { affiliateId } });
    if (!wallet || wallet.payoutHold) return null;
    if (await transaction.affiliatePayout.findFirst({ where: { affiliateId, status: "PROCESSING" }, select: { id: true } })) return null;
    const affiliate = await transaction.user.findFirst({
      where: { id: affiliateId, role: "AFFILIATE", isActive: true, emailVerified: { not: null } },
      select: { id: true }
    });
    const account = await transaction.affiliatePayoutAccount.findUnique({ where: { userId: affiliateId } });
    if (!affiliate || !account || !account.transfersEnabled || !account.payoutsEnabled || !account.detailsSubmitted) return null;

    const earnings = await transaction.affiliateEarning.findMany({
      where: { id: { in: candidates.map((candidate) => candidate.id) }, status: "APPROVED" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }]
    });
    const payable: Array<{ id: string; remaining: Prisma.Decimal }> = [];
    for (const earning of earnings) {
      const remaining = earning.amount.sub(earning.reversedAmount);
      if (!remaining.greaterThan(0)) continue;
      if ((await affiliateOrderClearRows(transaction, earning.orderItemId, now)).length !== 1) continue;
      payable.push({ id: earning.id, remaining });
    }
    if (payable.length === 0) return null;

    const gross = payable.reduce((sum, item) => sum.add(item.remaining), new Prisma.Decimal(0));
    const offset = Prisma.Decimal.min(wallet.recoveryBalance, gross);
    const net = gross.sub(offset);
    if (net.greaterThan(0) && net.lessThan(AFFILIATE_MINIMUM_PAYOUT)) return null;

    const moved = await transaction.affiliateWallet.updateMany({
      where: { affiliateId, approvedBalance: { gte: gross }, recoveryBalance: { gte: offset } },
      data: {
        approvedBalance: { decrement: gross },
        processingBalance: { increment: gross },
        recoveryBalance: { decrement: offset }
      }
    });
    if (moved.count !== 1) throw new Error("Affiliate wallet does not cover the approved earnings being paid out.");
    const marked = await transaction.affiliateEarning.updateMany({
      where: { id: { in: payable.map((item) => item.id) }, status: "APPROVED" },
      data: { status: "PROCESSING" }
    });
    if (marked.count !== payable.length) throw new Error("Affiliate earnings changed while claiming a payout.");

    const id = randomUUID();
    await transaction.affiliatePayout.create({
      data: {
        id,
        affiliateId,
        stripeAccountId: account.stripeAccountId,
        grossAmount: gross,
        recoveryApplied: offset,
        amount: net,
        status: "PROCESSING",
        idempotencyKey: `affiliate-payout-${id}`
      }
    });
    await transaction.affiliatePayoutItem.createMany({
      data: payable.map((item) => ({ payoutId: id, earningId: item.id, amount: item.remaining }))
    });
    await addEvent(transaction, id, "CLAIMED", `Claimed ${payable.length} earning(s): gross ${formatCurrency(Number(gross))}, recovery ${formatCurrency(Number(offset))}, transfer ${formatCurrency(Number(net))}.`);
    if (net.isZero()) await settlePaid(transaction, id, null, now);
    return id;
  });
}

function classifyStripeError(error: unknown): "definite" | "rate" | "unknown" {
  const type = typeof error === "object" && error !== null && "type" in error ? String((error as { type: unknown }).type) : "";
  if (["StripeInvalidRequestError", "StripePermissionError", "StripeAuthenticationError"].includes(type)) return "definite";
  if (type === "StripeRateLimitError") return "rate";
  return "unknown";
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Unknown Stripe error").slice(0, 500);

type LoadedPayout = Prisma.AffiliatePayoutGetPayload<{ include: { items: true } }>;

function transferMatches(payout: LoadedPayout, transfer: AffiliateTransfer) {
  return transfer.amount === toCents(payout.amount) &&
    transfer.currency.toLowerCase() === payout.currency.toLowerCase() &&
    destinationId(transfer) === payout.stripeAccountId;
}

async function adoptExistingTransfer(client: PrismaClient, payout: LoadedPayout, transfer: AffiliateTransfer, now: Date): Promise<AffiliatePayoutExecution> {
  if (!transferMatches(payout, transfer)) {
    const reason = `Stripe transfer ${transfer.id} does not match the payout amount or destination.`;
    await flagForReview(client, payout.id, payout.affiliateId, reason);
    return { status: "review", reason };
  }
  if (transfer.reversed || (transfer.amount_reversed ?? 0) > 0) {
    const reason = `Stripe transfer ${transfer.id} has been reversed.`;
    if (transfer.reversed) {
      await client.$transaction((transaction) => releasePayout(transaction, payout.id, "REVERSED", reason, { hold: true }));
      return { status: "failed", reason };
    }
    await flagForReview(client, payout.id, payout.affiliateId, reason);
    return { status: "review", reason };
  }
  const result = await client.$transaction((transaction) => settlePaid(transaction, payout.id, { id: transfer.id, status: "paid" }, now));
  if (result === "conflict") {
    const reason = `Stripe transfer ${transfer.id} exists for a payout that is no longer processing.`;
    await flagForReview(client, payout.id, payout.affiliateId, reason).catch(() => undefined);
    return { status: "review", reason };
  }
  return { status: "paid", transferId: transfer.id };
}

async function findPayoutTransfers(stripe: AffiliateStripeClient, payout: LoadedPayout) {
  const list = await stripe.transfers.list({ transfer_group: transferGroup(payout.id), limit: 10 });
  return list.data.filter((transfer) => transfer.metadata?.affiliatePayoutId === payout.id);
}

export async function executeAffiliatePayout(
  client: PrismaClient,
  stripe: AffiliateStripeClient,
  payoutId: string,
  now = new Date()
): Promise<AffiliatePayoutExecution> {
  const leased = await client.affiliatePayout.updateMany({
    where: { id: payoutId, status: "PROCESSING", OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] },
    data: { leaseUntil: new Date(now.getTime() + LEASE_MS), lastAttemptAt: now, attemptCount: { increment: 1 } }
  });
  if (leased.count !== 1) return { status: "skipped" };
  const payout = await client.affiliatePayout.findUniqueOrThrow({ where: { id: payoutId }, include: { items: true } });
  const wallet = await client.affiliateWallet.findUniqueOrThrow({ where: { affiliateId: payout.affiliateId } });
  const release = async (reason: string) => {
    await client.$transaction((transaction) => releasePayout(transaction, payout.id, "FAILED", reason));
    return { status: "failed", reason } as const;
  };
  const defer = async (reason: string, unknown: boolean): Promise<AffiliatePayoutExecution> => {
    await client.$transaction(async (transaction) => {
      await transaction.affiliatePayout.update({
        where: { id: payout.id },
        data: { leaseUntil: null, failureReason: reason.slice(0, 500), ...(unknown ? { outcomeUnknown: true } : {}) }
      });
      await addEvent(transaction, payout.id, unknown ? "OUTCOME_UNKNOWN" : "RETRY_SCHEDULED", reason);
    });
    return { status: unknown ? "unknown" : "retry", reason };
  };

  if (!payout.firstAttemptAt) {
    for (const item of payout.items) {
      const earning = await client.affiliateEarning.findUniqueOrThrow({ where: { id: item.earningId }, select: { orderItemId: true } });
      const clear = await client.$transaction((transaction) => affiliateOrderClearRows(transaction, earning.orderItemId, now));
      if (clear.length !== 1) return release("An earning is no longer eligible for payout.");
    }
    await client.affiliatePayout.update({ where: { id: payout.id }, data: { firstAttemptAt: now } });
    payout.firstAttemptAt = now;
  }

  let matches: AffiliateTransfer[];
  try {
    matches = await findPayoutTransfers(stripe, payout);
  } catch (error) {
    return defer(`Could not look up Stripe transfers: ${messageOf(error)}`, false);
  }
  if (matches.length > 1) {
    const reason = `${matches.length} Stripe transfers exist for this payout.`;
    await flagForReview(client, payout.id, payout.affiliateId, reason);
    return { status: "review", reason };
  }
  if (matches.length === 1) return adoptExistingTransfer(client, payout, matches[0], now);

  if (payout.outcomeUnknown && now.getTime() - payout.firstAttemptAt.getTime() > IDEMPOTENCY_WINDOW_MS) {
    return release("No Stripe transfer was found after an unknown outcome and the idempotency window expired.");
  }

  // A hold blocks new transfers but not adopting or releasing one that already exists.
  if (wallet.payoutHold) {
    await client.affiliatePayout.update({ where: { id: payout.id }, data: { leaseUntil: null } });
    return { status: "review", reason: "Affiliate payouts are on hold pending admin review." };
  }

  try {
    const account = await stripe.accounts.retrieve(payout.stripeAccountId);
    if (!account.details_submitted || !account.payouts_enabled || account.capabilities?.transfers !== "active") {
      return release("The affiliate Stripe account can no longer receive transfers.");
    }
  } catch (error) {
    if (classifyStripeError(error) === "definite") return release(`Stripe rejected the affiliate account: ${messageOf(error)}`);
    return defer(`Could not verify the affiliate Stripe account: ${messageOf(error)}`, false);
  }

  let transfer: AffiliateTransfer;
  try {
    transfer = await stripe.transfers.create(
      {
        amount: toCents(payout.amount),
        currency: payout.currency.toLowerCase(),
        destination: payout.stripeAccountId,
        transfer_group: transferGroup(payout.id),
        metadata: { affiliatePayoutId: payout.id, affiliateId: payout.affiliateId }
      },
      { idempotencyKey: payout.idempotencyKey }
    );
  } catch (error) {
    const kind = classifyStripeError(error);
    if (kind === "definite") return release(`Stripe rejected the transfer: ${messageOf(error)}`);
    return defer(messageOf(error), kind === "unknown");
  }
  return adoptExistingTransfer(client, payout, transfer, now);
}

// Admin resolution of a payout that needs review: settles from Stripe's records or releases the earnings.
export async function resolveAffiliatePayout(client: PrismaClient, stripe: AffiliateStripeClient, payoutId: string, now = new Date()) {
  const payout = await client.affiliatePayout.findUniqueOrThrow({ where: { id: payoutId }, include: { items: true } });
  if (payout.status !== "PROCESSING") throw new Error("Only processing payouts can be resolved.");
  const matches = await findPayoutTransfers(stripe, payout);
  if (matches.length > 1) throw new Error("Multiple Stripe transfers exist for this payout; resolve them in Stripe first.");
  if (matches.length === 1) return adoptExistingTransfer(client, payout, matches[0], now);
  if (payout.leaseUntil && payout.leaseUntil > now) throw new Error("A transfer attempt is still in progress; try again shortly.");
  if (payout.firstAttemptAt && now.getTime() - payout.firstAttemptAt.getTime() <= IDEMPOTENCY_WINDOW_MS) {
    throw new Error("No transfer was found, but Stripe may still complete an earlier request. Use Retry, which is safe, or wait for the 23-hour idempotency window to end.");
  }
  await client.$transaction((transaction) => releasePayout(transaction, payout.id, "FAILED", "Admin confirmed no Stripe transfer exists."));
  return { status: "failed", reason: "Admin confirmed no Stripe transfer exists." } as const;
}

export async function releaseAffiliatePayoutHold(client: PrismaClient, affiliateId: string) {
  const unresolved = await client.affiliatePayout.count({ where: { affiliateId, status: "PROCESSING", outcomeUnknown: true } });
  if (unresolved > 0) throw new Error("Resolve payouts with unknown outcomes before releasing the hold.");
  await client.affiliateWallet.update({ where: { affiliateId }, data: { payoutHold: false } });
}

export async function retryAffiliatePayout(client: PrismaClient, stripe: AffiliateStripeClient, payoutId: string, now = new Date()) {
  await client.affiliatePayout.updateMany({ where: { id: payoutId, status: "PROCESSING" }, data: { leaseUntil: null } });
  return executeAffiliatePayout(client, stripe, payoutId, now);
}

export async function handleAffiliateTransferEvent(client: PrismaClient, transfer: AffiliateTransfer, now = new Date()) {
  const payoutId = transfer.metadata?.affiliatePayoutId;
  if (!payoutId) return false;
  const payout = await client.affiliatePayout.findUnique({ where: { id: payoutId }, include: { items: true } });
  if (!payout) return false;
  if (payout.status === "REVERSED") return true;
  if (payout.status === "FAILED") {
    // A transfer for a released payout means the earnings could be paid twice.
    if (!transfer.reversed && !(transfer.amount_reversed && transfer.amount_reversed > 0)) {
      await client.$transaction(async (transaction) => {
        await lockWallet(transaction, payout.affiliateId);
        await transaction.affiliateWallet.update({ where: { affiliateId: payout.affiliateId }, data: { payoutHold: true } });
        await addEvent(transaction, payout.id, "STRAY_TRANSFER", `Stripe transfer ${transfer.id} exists for a payout that was released; reverse it in Stripe and reconcile.`);
      });
    }
    return true;
  }
  if (payout.status === "PAID" && !transfer.reversed && !(transfer.amount_reversed && transfer.amount_reversed > 0)) return true;
  if (payout.status === "PAID" && payout.stripeTransferId !== transfer.id) {
    await flagForReview(client, payout.id, payout.affiliateId, `Unexpected Stripe transfer ${transfer.id} for a paid payout.`);
    return true;
  }
  await adoptExistingTransfer(client, payout, transfer, now);
  return true;
}

export async function processAffiliatePayouts(client: PrismaClient, stripe: AffiliateStripeClient, now = new Date()) {
  const summary = { retried: 0, claimed: 0, paid: 0, failed: 0, errors: 0 };
  const track = (result: AffiliatePayoutExecution) => {
    if (result.status === "paid") summary.paid++;
    if (result.status === "failed") summary.failed++;
  };
  const stuck = await client.affiliatePayout.findMany({
    where: { status: "PROCESSING", OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] },
    select: { id: true },
    orderBy: { createdAt: "asc" },
    take: 50
  });
  for (const payout of stuck) {
    try {
      summary.retried++;
      track(await executeAffiliatePayout(client, stripe, payout.id, now));
    } catch {
      summary.errors++;
    }
  }
  const recentFailures = await client.affiliatePayout.findMany({
    where: { status: "FAILED", lastAttemptAt: { gt: new Date(now.getTime() - FAILURE_BACKOFF_MS) } },
    select: { affiliateId: true },
    distinct: ["affiliateId"]
  });
  const backedOff = new Set(recentFailures.map((payout) => payout.affiliateId));
  const affiliates = (await client.affiliateEarning.findMany({
    where: { status: "APPROVED", affiliate: { affiliateWallet: { is: { payoutHold: false } } } },
    select: { affiliateId: true },
    distinct: ["affiliateId"],
    take: 200
  })).filter((row) => !backedOff.has(row.affiliateId)).slice(0, 50);
  for (const { affiliateId } of affiliates) {
    try {
      const id = await claimAffiliatePayout(client, affiliateId, now);
      if (!id) continue;
      summary.claimed++;
      const payout = await client.affiliatePayout.findUniqueOrThrow({ where: { id }, select: { status: true } });
      if (payout.status === "PAID") {
        summary.paid++;
        continue;
      }
      track(await executeAffiliatePayout(client, stripe, id, now));
    } catch {
      summary.errors++;
    }
  }
  return summary;
}

export type AffiliateReconciliationIssue = { kind: string; affiliateId?: string; payoutId?: string; earningId?: string; message: string };

export async function reconcileAffiliatePayouts(client: PrismaClient, stripe?: AffiliateStripeClient, now = new Date()) {
  const issues: AffiliateReconciliationIssue[] = [];
  const zero = new Prisma.Decimal(0);
  const [wallets, earnings, processingItems, paidItems] = await Promise.all([
    client.affiliateWallet.findMany(),
    client.affiliateEarning.groupBy({ by: ["affiliateId", "status"], where: { status: { in: ["PENDING", "APPROVED"] } }, _sum: { amount: true, reversedAmount: true } }),
    client.affiliatePayoutItem.groupBy({ by: ["payoutId"], where: { payout: { status: "PROCESSING" } }, _sum: { amount: true } }),
    client.affiliatePayoutItem.groupBy({ by: ["payoutId"], where: { payout: { status: "PAID" } }, _sum: { amount: true } })
  ]);
  const payoutOwners = await client.affiliatePayout.findMany({
    where: { status: { in: ["PROCESSING", "PAID"] } },
    select: { id: true, affiliateId: true, status: true }
  });
  const owner = new Map(payoutOwners.map((payout) => [payout.id, payout]));
  const expected = new Map<string, { PENDING: Prisma.Decimal; APPROVED: Prisma.Decimal; PROCESSING: Prisma.Decimal; PAID: Prisma.Decimal }>();
  const bucket = (affiliateId: string) => {
    if (!expected.has(affiliateId)) expected.set(affiliateId, { PENDING: zero, APPROVED: zero, PROCESSING: zero, PAID: zero });
    return expected.get(affiliateId)!;
  };
  for (const row of earnings) {
    const entry = bucket(row.affiliateId);
    entry[row.status as "PENDING" | "APPROVED"] = (row._sum.amount ?? zero).sub(row._sum.reversedAmount ?? zero);
  }
  for (const [rows, key] of [[processingItems, "PROCESSING"], [paidItems, "PAID"]] as const) {
    for (const row of rows) {
      const payout = owner.get(row.payoutId);
      if (!payout) continue;
      const entry = bucket(payout.affiliateId);
      entry[key] = entry[key].add(row._sum.amount ?? zero);
    }
  }
  const walletByAffiliate = new Map(wallets.map((wallet) => [wallet.affiliateId, wallet]));
  for (const affiliateId of new Set([...walletByAffiliate.keys(), ...expected.keys()])) {
    const wallet = walletByAffiliate.get(affiliateId);
    const want = expected.get(affiliateId) ?? { PENDING: zero, APPROVED: zero, PROCESSING: zero, PAID: zero };
    const pairs: Array<[string, Prisma.Decimal, Prisma.Decimal]> = [
      ["pendingBalance", wallet?.pendingBalance ?? zero, want.PENDING],
      ["approvedBalance", wallet?.approvedBalance ?? zero, want.APPROVED],
      ["processingBalance", wallet?.processingBalance ?? zero, want.PROCESSING],
      ["paidBalance", wallet?.paidBalance ?? zero, want.PAID]
    ];
    for (const [field, actual, wanted] of pairs) {
      if (!actual.equals(wanted)) {
        issues.push({ kind: "WALLET_MISMATCH", affiliateId, message: `${field} is ${formatCurrency(Number(actual))} but earnings and payouts total ${formatCurrency(Number(wanted))}.` });
      }
    }
    if (wallet?.payoutHold) issues.push({ kind: "PAYOUT_HOLD", affiliateId, message: "Payouts are on hold pending admin review." });
  }

  const ledger = await client.$queryRaw<Array<{ id: string; affiliateId: string; status: string; amount: Prisma.Decimal; reversedAmount: Prisma.Decimal; accrual: Prisma.Decimal; reversal: Prisma.Decimal; payout: Prisma.Decimal; payoutReversal: Prisma.Decimal; paidItems: Prisma.Decimal }>>`
    SELECT e."id", e."affiliateId", e."status", e."amount", e."reversedAmount",
      COALESCE(SUM(l."amount") FILTER (WHERE l."type" = 'ACCRUAL'), 0) AS "accrual",
      COALESCE(SUM(l."amount") FILTER (WHERE l."type" = 'REVERSAL'), 0) AS "reversal",
      COALESCE(SUM(l."amount") FILTER (WHERE l."type" = 'PAYOUT'), 0) AS "payout",
      COALESCE(SUM(l."amount") FILTER (WHERE l."type" = 'PAYOUT_REVERSAL'), 0) AS "payoutReversal",
      COALESCE((SELECT SUM(pi."amount") FROM "AffiliatePayoutItem" pi JOIN "AffiliatePayout" p ON p."id" = pi."payoutId" WHERE pi."earningId" = e."id" AND p."status" = 'PAID'), 0) AS "paidItems"
    FROM "AffiliateEarning" e LEFT JOIN "AffiliateEarningEntry" l ON l."earningId" = e."id"
    GROUP BY e."id"
  `;
  for (const row of ledger) {
    const accrual = new Prisma.Decimal(row.accrual);
    const reversal = new Prisma.Decimal(row.reversal);
    const net = new Prisma.Decimal(row.payout).add(new Prisma.Decimal(row.payoutReversal));
    if (!accrual.equals(row.amount)) issues.push({ kind: "LEDGER_MISMATCH", earningId: row.id, affiliateId: row.affiliateId, message: `Accrual entries total ${formatCurrency(Number(accrual))} but the earning is ${formatCurrency(Number(new Prisma.Decimal(row.amount)))}.` });
    if (!reversal.negated().equals(row.reversedAmount)) issues.push({ kind: "LEDGER_MISMATCH", earningId: row.id, affiliateId: row.affiliateId, message: `Reversal entries total ${formatCurrency(Number(reversal))} but reversedAmount is ${formatCurrency(Number(new Prisma.Decimal(row.reversedAmount)))}.` });
    if (!net.equals(row.paidItems)) issues.push({ kind: "LEDGER_MISMATCH", earningId: row.id, affiliateId: row.affiliateId, message: `Net payout entries are ${formatCurrency(Number(net))} but paid payout items total ${formatCurrency(Number(new Prisma.Decimal(row.paidItems)))}.` });
  }

  const payouts = await client.affiliatePayout.findMany({
    where: { OR: [{ status: "PROCESSING" }, { status: "PAID", stripeTransferId: { not: null } }] },
    orderBy: { createdAt: "desc" },
    take: 200
  });
  let stripeChecks = 0;
  for (const payout of payouts) {
    if (payout.status === "PROCESSING") {
      if (payout.outcomeUnknown) issues.push({ kind: "OUTCOME_UNKNOWN", payoutId: payout.id, affiliateId: payout.affiliateId, message: payout.failureReason ?? "Transfer outcome is unknown." });
      else if (payout.leaseUntil === null && now.getTime() - payout.createdAt.getTime() > 60 * 60 * 1000) issues.push({ kind: "STUCK_PAYOUT", payoutId: payout.id, affiliateId: payout.affiliateId, message: "Payout has been processing for over an hour." });
      continue;
    }
    if (!stripe || !payout.stripeTransferId || stripeChecks >= STRIPE_CHECK_LIMIT) continue;
    stripeChecks++;
    try {
      const transfer = await stripe.transfers.retrieve(payout.stripeTransferId);
      const loaded = { ...payout, items: [] } as LoadedPayout;
      if (!transferMatches(loaded, transfer)) issues.push({ kind: "STRIPE_MISMATCH", payoutId: payout.id, affiliateId: payout.affiliateId, message: `Stripe transfer ${transfer.id} differs from the recorded amount or destination.` });
      else if (transfer.reversed || (transfer.amount_reversed ?? 0) > 0) issues.push({ kind: "STRIPE_REVERSED", payoutId: payout.id, affiliateId: payout.affiliateId, message: `Stripe transfer ${transfer.id} was reversed but the payout is still paid.` });
    } catch (error) {
      issues.push({ kind: "STRIPE_LOOKUP_FAILED", payoutId: payout.id, affiliateId: payout.affiliateId, message: messageOf(error) });
    }
  }
  return { ok: issues.length === 0, checkedAt: now, issues };
}
