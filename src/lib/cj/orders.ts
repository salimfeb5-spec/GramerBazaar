/**
 * CJ order fulfillment.
 *
 *   customer pays on GramerBazaar ──► queueCjOrderForPaidOrder   (DB only, inside the payment flow)
 *                                ──► CREATE_ORDER job ──► createCjOrderRemote  (CJ createOrderV2, payType 3 = create only)
 *   admin Approve ──► approveCjOrder        (no CJ call)
 *   admin Pay     ──► payCjOrder            (the only code that spends CJ wallet money; single attempt, never automatic)
 *   webhook/cron  ──► syncCjOrder           (status, cost, tracking → existing shipment pipeline)
 *   admin Cancel  ──► cancelCjOrder         (CJ deleteOrder while unpaid)
 *
 * Status (CjOrder.status):
 *   QUEUED → CREATING → CREATED (awaiting approval) → APPROVED → PAYING → PAID → SHIPPED → DELIVERED
 *   PAY_UNCONFIRMED: CJ did not answer the pay call; never re-paid automatically, resync decides.
 *   NEEDS_ATTENTION: something an admin must look at (attentionReason). CANCELLED: done, nothing to pay.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { estimateCjOrderFreight, type CjCall } from "@/lib/cj/catalog";
import { CjApiError } from "@/lib/cj/client";
import { CjJobPermanentError, enqueueCjJob } from "@/lib/cj/jobs";
import { cjLog } from "@/lib/cj/log";
import { applyCjTracking, type CjTrackingEffects } from "@/lib/cj/tracking";
import { cjFulfilledVendorIds } from "@/lib/cj/official-store";

export type CjOrderDeps = {
  db: PrismaClient;
  call: CjCall;
  log?: typeof cjLog;
  notifyAdmins?: (title: string, body: string) => Promise<void>;
  env?: Record<string, string | undefined>;
  tracking?: CjTrackingEffects;
};

export class CjOrderActionError extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
    this.name = "CjOrderActionError";
  }
}

export const CJ_OPEN_STATUSES = ["CREATED", "APPROVED", "PAYING", "PAY_UNCONFIRMED", "PAID", "PROCESSING", "SHIPPED", "NEEDS_ATTENTION"] as const;
const PAID_AT_CJ = new Set(["UNSHIPPED", "PENDING", "PROCESSING", "SHIPPED", "DELIVERED"]);
const UNPAID_AT_CJ = new Set(["CREATED", "IN_CART", "UNPAID"]);
const DELETABLE_AT_CJ = new Set(["CREATED", "IN_CART"]);

/**
 * unitPrice is in USD (converted from the BDT price with the product's exchange rate) so it compares with CJ costs.
 * shippingMethod: the CJ method behind the delivery option the customer chose; fromCountry: source warehouse.
 */
type Line = { orderItemId: string; productId: string; vid: string | null; quantity: number; unitPrice: number; cjUnitCost: number | null; cjUnitCostEstimate: number | null; unitPriceBdt?: number; shippingPaidUsd?: number; shippingMethod?: string | null; fromCountry?: string | null };

const money = (value: number) => Math.round(value * 100) / 100;
const num = (value: unknown) => {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
};
const str = (value: unknown) => (typeof value === "string" ? value.trim() : value === null || value === undefined ? "" : String(value).trim());

/**
 * Sandbox unless explicitly live: previews and tests never create real CJ orders.
 * Live requires CJ_ORDER_SANDBOX=false (set it on Production only, after the final review).
 */
export function cjOrderSandbox(env: Record<string, string | undefined> = process.env) {
  const flag = env.CJ_ORDER_SANDBOX?.trim().toLowerCase();
  if (flag === "false" || flag === "0") return false;
  return true;
}

function describe(error: unknown) {
  if (error instanceof CjApiError) return `CJ${error.code ? ` ${error.code}` : ""}: ${error.message}`;
  return error instanceof Error ? error.message : "Unexpected error.";
}

// CJ fulfils CJ-linked items of the Official Store and of every Sub-Admin store.
const cjVendorIds = (db: Pick<PrismaClient, "cjConnection" | "vendor">) => cjFulfilledVendorIds(db);

// ---- 1. Queue (runs inside the payment completion flow: DB only, fast) -------------------------

/** Creates the QUEUED CjOrder + CREATE_ORDER job for a newly paid order with CJ items. Idempotent. */
/**
 * Orders that go to CJ: paid online, or cash on delivery (customer pays the courier on delivery, so the
 * order is fulfilled while its payment is still PENDING). Cancelled / refunded / failed orders never do.
 */
export function isCjFulfillableOrder(order: { paymentStatus: string; status: string; paymentMethod?: string | null }) {
  if (["CANCELLED", "REFUNDED"].includes(order.status)) return false;
  if (order.paymentStatus === "PAID") return true;
  return order.paymentMethod === "CASH_ON_DELIVERY" && order.paymentStatus === "PENDING";
}

export async function queueCjOrderForPaidOrder(db: PrismaClient, orderId: string, log: typeof cjLog = cjLog) {
  const vendorIds = await cjVendorIds(db);
  if (!vendorIds.length) return null;
  const order = await db.order.findUnique({
    where: { id: orderId },
    select: { id: true, orderNumber: true, paymentStatus: true, status: true, paymentMethod: true, items: { where: { vendorId: { in: vendorIds } }, select: { id: true, productId: true, productVariantId: true, quantity: true, unitPrice: true, shippingMethod: true, shippingCost: true } } }
  });
  if (!order || !isCjFulfillableOrder(order) || !order.items.length) return null;
  const links = await db.cjProductLink.findMany({
    where: { productId: { in: [...new Set(order.items.map((item) => item.productId))] } },
    select: { productId: true, estShippingCost: true, cjProductCost: true, warehouseCountry: true, exchangeRateUsed: true, logisticName: true, variants: { select: { cjVid: true, productVariantId: true, cjCost: true } } }
  });
  if (!links.length) return null;
  const byProduct = new Map(links.map((link) => [link.productId, link]));
  const lines: Line[] = [];
  for (const item of order.items) {
    const link = byProduct.get(item.productId);
    if (!link) continue;
    const variant = item.productVariantId
      ? link.variants.find((entry) => entry.productVariantId === item.productVariantId)
      : link.variants.length === 1 ? link.variants[0] : link.variants.find((entry) => entry.productVariantId === null);
    const rate = Number(link.exchangeRateUsed ?? 0) > 0 ? Number(link.exchangeRateUsed) : 1;
    lines.push({
      orderItemId: item.id, productId: item.productId, vid: variant?.cjVid ?? null, quantity: item.quantity,
      unitPrice: money(Number(item.unitPrice) / rate), unitPriceBdt: Number(item.unitPrice),
      shippingPaidUsd: item.shippingCost === null ? 0 : money(Number(item.shippingCost) / rate),
      cjUnitCost: null, cjUnitCostEstimate: variant ? Number(variant.cjCost) : Number(link.cjProductCost),
      shippingMethod: item.shippingMethod ?? link.logisticName ?? null, fromCountry: link.warehouseCountry
    });
  }
  if (!lines.length) return null;
  // USD: item prices plus the delivery fees the customer paid for these lines (both converted from BDT).
  const customerAmount = money(lines.reduce((sum, line) => sum + line.unitPrice * line.quantity + (line.shippingPaidUsd ?? 0), 0));
  const shippingEstimate = Math.max(0, ...lines.map((line) => Number(byProduct.get(line.productId)?.estShippingCost ?? 0)));
  const estimatedCost = money(lines.reduce((sum, line) => sum + (line.cjUnitCostEstimate ?? 0) * line.quantity, 0) + shippingEstimate);
  let row: { id: string; status: string };
  try {
    row = await db.cjOrder.create({
      data: { orderId, status: "QUEUED", customerAmount, estimatedCost, lineItems: lines as unknown as Prisma.InputJsonValue, isSandbox: cjOrderSandbox() },
      select: { id: true, status: true }
    });
  } catch (error) {
    if ((error as { code?: string })?.code !== "P2002") throw error;
    const existing = await db.cjOrder.findUniqueOrThrow({ where: { orderId }, select: { id: true, status: true } });
    return { cjOrderRowId: existing.id, created: false };
  }
  await enqueueCjJob(db, "CREATE_ORDER", { payload: { cjOrderRowId: row.id }, dedupeKey: `create-order:${row.id}` });
  await log("ORDER", "INFO", `Order ${order.orderNumber} has ${lines.length} CJ line(s): queued for CJ (customer paid $${customerAmount.toFixed(2)}, estimated CJ cost $${estimatedCost.toFixed(2)}).`, { ref: orderId });
  return { cjOrderRowId: row.id, created: true };
}

// ---- 2. Create the unpaid CJ order ------------------------------------------------------------

function countryName(code: string) {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

async function needsAttention(deps: CjOrderDeps, id: string, orderNumber: string, reason: string, extra: Prisma.CjOrderUpdateInput = {}) {
  const log = deps.log ?? cjLog;
  await deps.db.cjOrder.update({ where: { id }, data: { status: "NEEDS_ATTENTION", attentionReason: reason.slice(0, 1000), lastError: reason.slice(0, 1000), ...extra } });
  await log("ORDER", "ERROR", `Order ${orderNumber}: ${reason}`, { ref: id });
  await deps.notifyAdmins?.("CJ order needs attention", `Order ${orderNumber}: ${reason}`).catch(() => undefined);
}

export async function createCjOrderRemote(deps: CjOrderDeps, cjOrderRowId: string) {
  const log = deps.log ?? cjLog;
  const row = await deps.db.cjOrder.findUnique({
    where: { id: cjOrderRowId },
    include: { order: { select: { id: true, orderNumber: true, paymentStatus: true, status: true, paymentMethod: true, recipientName: true, phone: true, addressLine: true, addressLine2: true, city: true, state: true, district: true, country: true, postalCode: true } } }
  });
  if (!row) throw new CjJobPermanentError("CJ order record no longer exists.");
  if (row.cjOrderId) return { skipped: "already created", cjOrderId: row.cjOrderId };
  const staleCreating = row.status === "CREATING" && row.updatedAt.getTime() < Date.now() - 10 * 60_000;
  const claimed = await deps.db.cjOrder.updateMany({
    where: { id: row.id, cjOrderId: null, OR: [{ status: { in: ["QUEUED", "NEEDS_ATTENTION"] } }, ...(staleCreating ? [{ status: "CREATING" }] : [])] },
    data: { status: "CREATING", attempts: { increment: 1 }, attentionReason: null }
  });
  if (claimed.count !== 1) return { skipped: `status ${row.status}` };
  const order = row.order;

  if (!isCjFulfillableOrder(order)) {
    await deps.db.cjOrder.update({ where: { id: row.id }, data: { status: "CANCELLED", cancelledAt: new Date(), attentionReason: "Customer order is no longer paid or was cancelled; no CJ order was created." } });
    await log("ORDER", "WARN", `Order ${order.orderNumber} is ${order.paymentStatus}/${order.status}: CJ order not created.`, { ref: row.id });
    return { skipped: "order not paid" };
  }
  const country = str(order.country).toUpperCase();
  // Bangladeshi addresses often have no postal code; every other country still needs one.
  const missing = [["name", order.recipientName], ["address", order.addressLine], ["city", order.city], ["state", order.state], ["country", country], ...(country === "BD" ? [] : [["ZIP code", order.postalCode]])].filter(([, value]) => !str(value)).map(([label]) => label);
  if (missing.length) {
    await needsAttention(deps, row.id, order.orderNumber, `Shipping address is missing ${missing.join(", ")}. Fix the address, then Retry.`);
    throw new CjJobPermanentError("Incomplete shipping address.");
  }
  const lines = (Array.isArray(row.lineItems) ? row.lineItems : []) as unknown as Line[];
  const unmapped = lines.filter((line) => !line.vid);
  if (!lines.length || unmapped.length) {
    await needsAttention(deps, row.id, order.orderNumber, `${unmapped.length || "All"} item(s) are not linked to a CJ variant. Re-import or relink the product, then Retry.`);
    throw new CjJobPermanentError("Unmapped CJ variants.");
  }

  try {
    const products = lines.map((line) => ({ vid: line.vid!, quantity: line.quantity }));
    // Ship from the source warehouse of the items (most common), with the method the customer chose when CJ still offers it.
    const mostCommon = (values: Array<string | null | undefined>) => {
      const counts = new Map<string, number>();
      for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
      return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    };
    const fromCountry = mostCommon(lines.map((line) => line.fromCountry)) ?? "CN";
    const wanted = mostCommon(lines.map((line) => line.shippingMethod));
    const freight = await estimateCjOrderFreight(deps.call, products, fromCountry, country).catch(() => ({ chosen: null, options: [] as Array<{ logisticName: string }> }));
    const logisticName = (wanted && freight.options.some((option) => option.logisticName === wanted) ? wanted : null) ?? freight.chosen?.logisticName ?? wanted ?? null;
    if (!logisticName) {
      await needsAttention(deps, row.id, order.orderNumber, `CJ has no shipping method from the ${fromCountry} warehouse to ${country}.`);
      throw new CjJobPermanentError("No CJ shipping method.");
    }
    const sandbox = cjOrderSandbox(deps.env);
    const body = {
      orderNumber: order.orderNumber.slice(0, 50),
      shippingCountryCode: country,
      shippingCountry: countryName(country).slice(0, 50),
      shippingProvince: str(order.state).slice(0, 50),
      shippingCity: str(order.city).slice(0, 50),
      ...(str(order.district) ? { shippingCounty: str(order.district).slice(0, 50) } : {}),
      ...(str(order.postalCode) ? { shippingZip: str(order.postalCode).slice(0, 20) } : {}),
      ...(str(order.phone) ? { shippingPhone: str(order.phone).replace(/[^\d+]/g, "").slice(0, 20) } : {}),
      shippingCustomerName: str(order.recipientName).slice(0, 50),
      shippingAddress: str(order.addressLine).slice(0, 500),
      ...(str(order.addressLine2) ? { shippingAddress2: str(order.addressLine2).slice(0, 500) } : {}),
      payType: 3,
      isSandbox: sandbox ? 1 : 0,
      logisticName,
      fromCountryCode: fromCountry,
      products: lines.map((line) => ({ vid: line.vid, quantity: line.quantity, storeLineItemId: line.orderItemId }))
    };
    let data: Record<string, unknown>;
    try {
      data = await deps.call<Record<string, unknown>>("/shopping/order/createOrderV2", { method: "POST", body });
    } catch (error) {
      // A retry after a lost response: CJ already has this order number. Adopt it instead of duplicating.
      if (error instanceof CjApiError && /ORDER_CODE_EXIST|already exist/i.test(`${error.message} ${error.code ?? ""}`)) {
        data = await deps.call<Record<string, unknown>>("/shopping/order/getOrderDetail", { query: { orderId: order.orderNumber } });
      } else throw error;
    }
    const cjOrderId = str(data.orderId) || str(data.cjOrderId);
    if (!cjOrderId) throw new CjApiError("CJ did not return an order id.", null, 200, null, "/shopping/order/createOrderV2");
    const productInfo = Array.isArray(data.productInfoList) ? (data.productInfoList as Array<Record<string, unknown>>) : [];
    const priced = lines.map((line) => ({ ...line, cjUnitCost: num(productInfo.find((info) => str(info.storeLineItemId) === line.orderItemId)?.price) }));
    const cjCost = num(data.orderAmount) ?? num(data.actualPayment);
    const intercept = Array.isArray(data.interceptOrderReasons) ? (data.interceptOrderReasons as Array<Record<string, unknown>>).map((reason) => str(reason.message)).filter(Boolean) : [];
    const problem = data.logisticsMiss === true ? "CJ could not assign the shipping method." : intercept.length ? `CJ flagged the order: ${intercept.join("; ")}` : cjCost === null ? "CJ did not return the order cost yet; resync before paying." : null;
    await deps.db.cjOrder.update({
      where: { id: row.id },
      data: {
        cjOrderId, shipmentOrderId: str(data.shipmentOrderId) || null, cjStatus: str(data.orderStatus) || "CREATED",
        cjCost, productCost: num(data.productAmount), shippingCost: num(data.postageAmount), logisticName, isSandbox: sandbox,
        lineItems: priced as unknown as Prisma.InputJsonValue, lastError: null, lastSyncedAt: new Date(),
        status: problem ? "NEEDS_ATTENTION" : "CREATED", attentionReason: problem
      }
    });
    const profit = cjCost === null ? null : money(Number(row.customerAmount) - cjCost);
    await log("ORDER", problem ? "WARN" : "INFO", `CJ order created (unpaid${sandbox ? ", sandbox" : ""}) for ${order.orderNumber}: CJ cost ${cjCost === null ? "unknown" : `$${cjCost.toFixed(2)}`}, customer paid $${Number(row.customerAmount).toFixed(2)}${profit === null ? "" : `, profit $${profit.toFixed(2)}`}.${problem ? ` ${problem}` : ""}`, { ref: row.id, detail: { cjOrderId, logisticName } });
    await deps.notifyAdmins?.(problem ? "CJ order needs attention" : "CJ order awaiting approval", `Order ${order.orderNumber}: CJ cost ${cjCost === null ? "unknown" : `$${cjCost.toFixed(2)}`}${profit !== null && profit < 0 ? ` (LOSS $${(-profit).toFixed(2)})` : ""}. ${problem ?? "Approve and pay it in CJ Integration → Orders."}`).catch(() => undefined);
    return { cjOrderId, cjCost, status: problem ? "NEEDS_ATTENTION" : "CREATED" };
  } catch (error) {
    if (error instanceof CjJobPermanentError) throw error;
    if (error instanceof CjApiError && error.isDefiniteRejection && !error.isAuthError) {
      await needsAttention(deps, row.id, order.orderNumber, `CJ rejected the order: ${describe(error)}`);
      throw new CjJobPermanentError(describe(error));
    }
    // Network / timeout / CJ 5xx / auth: back to the queue; the job retries with backoff.
    await deps.db.cjOrder.update({ where: { id: row.id }, data: { status: "QUEUED", lastError: describe(error).slice(0, 1000) } });
    throw error;
  }
}

// ---- 3. Admin approval and payment ------------------------------------------------------------

async function loadForAction(db: PrismaClient, id: string) {
  const row = await db.cjOrder.findUnique({ where: { id }, include: { order: { select: { orderNumber: true, paymentStatus: true, status: true, paymentMethod: true } } } });
  if (!row) throw new CjOrderActionError("CJ order not found.", 404);
  return row;
}

function assertCustomerOrderPaid(row: Awaited<ReturnType<typeof loadForAction>>) {
  if (!isCjFulfillableOrder(row.order)) {
    throw new CjOrderActionError(`Order ${row.order.orderNumber} is ${row.order.paymentStatus.toLowerCase()} / ${row.order.status.toLowerCase()} on GramerBazaar. Do not pay CJ; cancel the CJ order instead.`);
  }
}

export async function approveCjOrder(deps: Pick<CjOrderDeps, "db" | "log">, id: string, actorId: string) {
  const log = deps.log ?? cjLog;
  const row = await loadForAction(deps.db, id);
  if (row.status !== "CREATED") throw new CjOrderActionError(`Only orders awaiting approval can be approved (this one is ${row.status}).`);
  if (!row.cjOrderId || row.cjCost === null) throw new CjOrderActionError("CJ has not priced this order yet. Resync first.");
  assertCustomerOrderPaid(row);
  const updated = await deps.db.cjOrder.updateMany({ where: { id, status: "CREATED" }, data: { status: "APPROVED", approvedAt: new Date(), approvedById: actorId } });
  if (updated.count !== 1) throw new CjOrderActionError("The order changed meanwhile. Refresh and try again.");
  await log("AUDIT", "INFO", `Approved CJ order for ${row.order.orderNumber} (CJ cost $${Number(row.cjCost).toFixed(2)}).`, { ref: id, actorId });
  return { status: "APPROVED" };
}

/**
 * Pays an APPROVED CJ order from the CJ wallet. The admin must confirm the exact amount shown.
 * Single attempt, no automatic retry. An unclear answer → PAY_UNCONFIRMED (resync decides).
 */
export async function payCjOrder(deps: CjOrderDeps, id: string, actorId: string, input: { confirmAmount: number; allowLoss?: boolean }) {
  const log = deps.log ?? cjLog;
  const row = await loadForAction(deps.db, id);
  if (row.status !== "APPROVED") throw new CjOrderActionError(row.status === "CREATED" ? "Approve the order before paying." : `This order cannot be paid (status ${row.status}).`);
  if (!row.cjOrderId || row.cjCost === null) throw new CjOrderActionError("CJ has not priced this order yet. Resync first.");
  assertCustomerOrderPaid(row);
  const cost = Number(row.cjCost);
  if (Math.abs(cost - input.confirmAmount) > 0.004) throw new CjOrderActionError(`The CJ cost is now $${cost.toFixed(2)}, not $${input.confirmAmount.toFixed(2)}. Review the new amount and confirm again.`);
  if (cost > Number(row.customerAmount) && !input.allowLoss) throw new CjOrderActionError(`CJ cost $${cost.toFixed(2)} is more than the customer paid ($${Number(row.customerAmount).toFixed(2)}). Tick "pay anyway" to accept the loss.`);

  const connection = await deps.db.cjConnection.findUnique({ where: { id: "default" }, select: { emergencyStop: true } });
  if (connection?.emergencyStop) throw new CjOrderActionError("Emergency stop is ON. No payments are sent to CJ.");

  // Fresh CJ state before any money moves.
  const detail = await deps.call<Record<string, unknown>>("/shopping/order/getOrderDetail", { query: { orderId: row.cjOrderId } });
  const cjStatus = str(detail.orderStatus);
  const liveCost = num(detail.orderAmount);
  if (liveCost !== null && Math.abs(liveCost - cost) > 0.004) {
    await deps.db.cjOrder.update({ where: { id }, data: { cjCost: liveCost, cjStatus, status: "CREATED", approvedAt: null, approvedById: null, lastSyncedAt: new Date() } });
    throw new CjOrderActionError(`CJ changed the cost from $${cost.toFixed(2)} to $${liveCost.toFixed(2)}. The order needs approval again.`);
  }
  if (cjStatus === "CANCELLED") throw new CjOrderActionError("CJ cancelled this order. Nothing was paid.");
  if (PAID_AT_CJ.has(cjStatus)) {
    await deps.db.cjOrder.update({ where: { id }, data: { status: "PAID", cjStatus, paidAt: new Date(), paidById: actorId, payStartedAt: new Date() } });
    await log("PAYMENT", "WARN", `CJ order for ${row.order.orderNumber} was already paid on CJ (status ${cjStatus}); no new payment sent.`, { ref: id, actorId });
    return { status: "PAID", alreadyPaid: true };
  }
  const balance = await deps.call<Record<string, unknown>>("/shopping/pay/getBalance").catch(() => null);
  const available = num(balance?.amount);
  if (available !== null && available < cost) throw new CjOrderActionError(`CJ wallet balance is $${available.toFixed(2)}; this order needs $${cost.toFixed(2)}. Add funds in CJ first.`);

  const claimed = await deps.db.cjOrder.updateMany({ where: { id, status: "APPROVED", approvedAt: { not: null } }, data: { status: "PAYING", payStartedAt: new Date(), lastError: null } });
  if (claimed.count !== 1) throw new CjOrderActionError("Another admin is paying this order, or it changed. Refresh the page.");
  await log("AUDIT", "INFO", `Pay CJ order clicked for ${row.order.orderNumber}: $${cost.toFixed(2)}.`, { ref: id, actorId });

  try {
    if (UNPAID_AT_CJ.has(cjStatus) && cjStatus !== "UNPAID") {
      await deps.call("/shopping/order/confirmOrder", { method: "PATCH", body: { orderId: row.cjOrderId } });
    }
    try {
      await deps.call("/shopping/pay/payBalance", { method: "POST", body: { orderId: row.cjOrderId }, attempts: 1 });
    } catch (error) {
      // Definitely rejected (nothing paid) because CJ wants the parent-order call: one V2 attempt.
      if (error instanceof CjApiError && error.isDefiniteRejection && row.shipmentOrderId && /parent|sub.?order|shipment|payBalanceV2|V2/i.test(error.message)) {
        await deps.call("/shopping/pay/payBalanceV2", { method: "POST", body: { shipmentOrderId: row.shipmentOrderId }, attempts: 1 });
      } else throw error;
    }
  } catch (error) {
    if (error instanceof CjApiError && error.isDefiniteRejection) {
      await deps.db.cjOrder.update({ where: { id }, data: { status: "APPROVED", payStartedAt: null, lastError: describe(error).slice(0, 1000) } });
      await log("PAYMENT", "ERROR", `CJ refused the payment for ${row.order.orderNumber}: ${describe(error)}. Nothing was paid.`, { ref: id, actorId });
      throw new CjOrderActionError(`CJ refused the payment: ${describe(error)}. Nothing was paid.`, 502);
    }
    await deps.db.cjOrder.update({ where: { id }, data: { status: "PAY_UNCONFIRMED", lastError: describe(error).slice(0, 1000), attentionReason: "CJ did not confirm the payment. Do not pay again: click Resync to check whether it went through." } });
    await log("PAYMENT", "ERROR", `Payment for ${row.order.orderNumber} is UNCONFIRMED (${describe(error)}). Resync before doing anything else.`, { ref: id, actorId });
    await deps.notifyAdmins?.("CJ payment unconfirmed", `Order ${row.order.orderNumber}: CJ did not confirm the $${cost.toFixed(2)} payment. Open CJ Integration → Orders and click Resync. Do not pay again.`).catch(() => undefined);
    throw new CjOrderActionError("CJ did not confirm the payment. Do NOT pay again — click Resync to check whether it went through.", 502);
  }
  await deps.db.cjOrder.update({ where: { id }, data: { status: "PAID", paidAt: new Date(), paidById: actorId, attentionReason: null } });
  await log("PAYMENT", "INFO", `Paid CJ order for ${row.order.orderNumber}: $${cost.toFixed(2)} from the CJ wallet${row.isSandbox ? " (sandbox, simulated)" : ""}.`, { ref: id, actorId });
  await enqueueCjJob(deps.db, "SYNC_ORDER", { payload: { cjOrderRowId: id }, dedupeKey: `sync-order:${id}`, runAt: new Date(Date.now() + 60_000) });
  return { status: "PAID" };
}

/** Cancel while CJ has not been paid. A paid CJ order must be cancelled inside CJ. */
export async function cancelCjOrder(deps: CjOrderDeps, id: string, actorId: string) {
  const log = deps.log ?? cjLog;
  const row = await loadForAction(deps.db, id);
  if (["PAID", "PROCESSING", "SHIPPED", "DELIVERED", "PAYING", "PAY_UNCONFIRMED"].includes(row.status)) {
    throw new CjOrderActionError(row.status === "PAY_UNCONFIRMED" || row.status === "PAYING" ? "Resync first: the payment may have gone through." : "This CJ order is paid. Cancel it inside CJ (and refund the customer here if needed).");
  }
  if (row.status === "CANCELLED") return { status: "CANCELLED" };
  if (row.status === "CREATING") throw new CjOrderActionError("The CJ order is being created right now. Try again in a minute.");
  if (row.cjOrderId) {
    const detail = await deps.call<Record<string, unknown>>("/shopping/order/getOrderDetail", { query: { orderId: row.cjOrderId } });
    const cjStatus = str(detail.orderStatus);
    if (PAID_AT_CJ.has(cjStatus)) {
      await deps.db.cjOrder.update({ where: { id }, data: { cjStatus, lastSyncedAt: new Date() } });
      throw new CjOrderActionError(`CJ shows this order as ${cjStatus} (paid). Cancel it inside CJ.`);
    }
    if (cjStatus && cjStatus !== "CANCELLED") {
      if (!DELETABLE_AT_CJ.has(cjStatus)) throw new CjOrderActionError(`CJ status is ${cjStatus}; CJ only allows API cancellation before confirmation. Cancel it inside CJ.`);
      await deps.call("/shopping/order/deleteOrder", { method: "DELETE", query: { orderId: row.cjOrderId } });
    }
  }
  await deps.db.cjOrder.update({ where: { id }, data: { status: "CANCELLED", cjStatus: row.cjOrderId ? "CANCELLED" : row.cjStatus, cancelledAt: new Date(), cancelledById: actorId, attentionReason: null } });
  await deps.db.cjJob.updateMany({ where: { dedupeKey: `create-order:${id}`, status: { in: ["PENDING", "DEAD", "FAILED"] } }, data: { status: "CANCELLED", finishedAt: new Date() } });
  await log("AUDIT", "WARN", `Cancelled CJ order for ${row.order.orderNumber}. The customer is not refunded automatically: use the order refund tools if needed.`, { ref: id, actorId });
  return { status: "CANCELLED" };
}

/** Admin: retry creating a CJ order that failed (NEEDS_ATTENTION without a CJ id). */
export async function retryCjOrderCreation(deps: Pick<CjOrderDeps, "db" | "log">, id: string, actorId: string) {
  const log = deps.log ?? cjLog;
  const row = await loadForAction(deps.db, id);
  if (row.cjOrderId) throw new CjOrderActionError("The CJ order already exists. Use Resync instead.");
  if (!["NEEDS_ATTENTION", "QUEUED"].includes(row.status)) throw new CjOrderActionError(`Cannot retry an order in status ${row.status}.`);
  assertCustomerOrderPaid(row);
  await deps.db.cjOrder.update({ where: { id }, data: { status: "QUEUED", attentionReason: null } });
  await deps.db.cjJob.updateMany({ where: { dedupeKey: `create-order:${id}`, status: { in: ["DEAD", "FAILED"] } }, data: { status: "CANCELLED", finishedAt: new Date() } });
  await enqueueCjJob(deps.db, "CREATE_ORDER", { payload: { cjOrderRowId: id }, dedupeKey: `create-order:${id}` });
  await log("AUDIT", "INFO", `Retry CJ order creation for ${row.order.orderNumber}.`, { ref: id, actorId });
  return { status: "QUEUED" };
}

// ---- 4. Status + tracking sync ----------------------------------------------------------------

export async function syncCjOrder(deps: CjOrderDeps, id: string) {
  const log = deps.log ?? cjLog;
  const row = await deps.db.cjOrder.findUnique({ where: { id }, include: { order: { select: { id: true, orderNumber: true, paymentStatus: true, status: true, paymentMethod: true } } } });
  if (!row) throw new CjJobPermanentError("CJ order record no longer exists.");
  if (!row.cjOrderId) {
    if (row.status === "QUEUED") await enqueueCjJob(deps.db, "CREATE_ORDER", { payload: { cjOrderRowId: id }, dedupeKey: `create-order:${id}` });
    return { status: row.status, changed: false };
  }
  let detail: Record<string, unknown>;
  try {
    detail = await deps.call<Record<string, unknown>>("/shopping/order/getOrderDetail", { query: { orderId: row.cjOrderId } });
  } catch (error) {
    await deps.db.cjOrder.update({ where: { id }, data: { lastError: describe(error).slice(0, 1000), lastSyncedAt: new Date() } });
    throw error;
  }
  const cjStatus = str(detail.orderStatus) || row.cjStatus || "";
  const update: Prisma.CjOrderUncheckedUpdateInput = {
    cjStatus, lastSyncedAt: new Date(), lastError: null,
    trackingProvider: str(detail.trackingProvider) || row.trackingProvider,
    logisticName: str(detail.logisticName) || row.logisticName,
    trackingNumber: str(detail.trackNumber) || row.trackingNumber
  };
  const paidish = ["PAID", "PROCESSING", "SHIPPED", "DELIVERED"].includes(row.status);
  if (!paidish) {
    const cost = num(detail.orderAmount);
    if (cost !== null) Object.assign(update, { cjCost: cost, productCost: num(detail.productAmount) ?? row.productCost, shippingCost: num(detail.postageAmount) ?? row.shippingCost });
  }
  let status = row.status;
  const customerGone = !isCjFulfillableOrder(row.order);
  if (cjStatus === "CANCELLED") {
    status = paidish || row.status === "PAY_UNCONFIRMED" ? "NEEDS_ATTENTION" : "CANCELLED";
    if (status === "NEEDS_ATTENTION") update.attentionReason = "CJ cancelled an order that was paid. Check the CJ wallet refund and whether the customer needs a refund.";
    else update.cancelledAt = row.cancelledAt ?? new Date();
  } else if (PAID_AT_CJ.has(cjStatus)) {
    if (["PAYING", "PAY_UNCONFIRMED", "APPROVED"].includes(row.status)) {
      Object.assign(update, { paidAt: row.paidAt ?? new Date(), paidById: row.paidById ?? row.approvedById, payStartedAt: row.payStartedAt ?? new Date(), attentionReason: null });
      status = "PAID";
    } else if (["CREATED", "NEEDS_ATTENTION"].includes(row.status) && !row.approvedAt) {
      status = "PROCESSING";
      update.attentionReason = "Paid directly in CJ (not through the Pay button).";
    }
    if (cjStatus === "SHIPPED" && ["PAID", "PROCESSING"].includes(status)) { status = "SHIPPED"; update.shippedAt = row.shippedAt ?? new Date(); }
    if (cjStatus === "DELIVERED") { status = "DELIVERED"; update.shippedAt = row.shippedAt ?? new Date(); update.deliveredAt = row.deliveredAt ?? new Date(); }
  } else if (UNPAID_AT_CJ.has(cjStatus)) {
    if (row.status === "PAYING" || row.status === "PAY_UNCONFIRMED") {
      status = "APPROVED";
      Object.assign(update, { payStartedAt: null, attentionReason: null });
      await log("PAYMENT", "WARN", `Resync: CJ shows ${row.order.orderNumber} as ${cjStatus}; the earlier payment did not go through. It can be paid again.`, { ref: id });
    }
    if (customerGone && !["CANCELLED"].includes(status)) {
      status = "NEEDS_ATTENTION";
      update.attentionReason = `Customer order is ${row.order.paymentStatus.toLowerCase()} / ${row.order.status.toLowerCase()}. Cancel this CJ order (it is unpaid).`;
    }
  }
  update.status = status;
  await deps.db.cjOrder.update({ where: { id }, data: update });
  if (status !== row.status) await log("ORDER", status === "NEEDS_ATTENTION" ? "WARN" : "INFO", `CJ order for ${row.order.orderNumber}: ${row.status} → ${status} (CJ ${cjStatus}).`, { ref: id });
  if (status === "NEEDS_ATTENTION" && row.status !== "NEEDS_ATTENTION") await deps.notifyAdmins?.("CJ order needs attention", `Order ${row.order.orderNumber}: ${String(update.attentionReason ?? "check CJ")}`).catch(() => undefined);

  // Tracking: only once CJ has the parcel (paid and shipped/delivered or a tracking number).
  const trackNumber = str(detail.trackNumber);
  let tracking: Awaited<ReturnType<typeof applyCjTracking>> | null = null;
  if (PAID_AT_CJ.has(cjStatus) && (trackNumber || cjStatus === "DELIVERED")) {
    let lastMile: { lastMileCarrier: string | null; lastTrackNumber: string | null; deliveredAt: Date | null } = { lastMileCarrier: null, lastTrackNumber: null, deliveredAt: null };
    if (trackNumber) {
      const info = await deps.call<Array<Record<string, unknown>>>("/logistic/trackInfo", { query: { trackNumber } }).catch(() => null);
      const entry = Array.isArray(info) ? info.find((item) => str(item.trackingNumber) === trackNumber) ?? info[0] : null;
      if (entry) {
        const deliveryTime = str(entry.deliveryTime);
        lastMile = { lastMileCarrier: str(entry.lastMileCarrier) || null, lastTrackNumber: str(entry.lastTrackNumber) || null, deliveredAt: deliveryTime && !Number.isNaN(Date.parse(deliveryTime)) ? new Date(deliveryTime) : null };
      }
    }
    // One shipment per store: the Official Store and/or Sub-Admin stores with CJ items in this order.
    const vendorIds = await cjVendorIds(deps.db);
    const storeItems = vendorIds.length ? await deps.db.orderItem.findMany({
      where: { orderId: row.order.id, vendorId: { in: vendorIds }, product: { cjLink: { isNot: null } } },
      select: { vendorId: true }, distinct: ["vendorId"]
    }) : [];
    for (const { vendorId } of storeItems) {
      if (!vendorId) continue;
      const applied = await applyCjTracking(deps.db, {
        orderId: row.order.id, vendorId, cjStatus, trackNumber, trackingProvider: str(detail.trackingProvider) || null,
        logisticName: str(detail.logisticName) || null, ...lastMile
      }, deps.tracking ?? {}, log);
      tracking = tracking ? { ...applied, changed: tracking.changed || applied.changed } : applied;
    }
    if (tracking) {
      if (tracking.carrier) await deps.db.cjOrder.update({ where: { id }, data: { carrier: tracking.carrier.carrier, trackingNumber: tracking.carrier.trackingNumber, lastMileCarrier: lastMile.lastMileCarrier } });
      if (tracking.changed) await log("TRACKING", "INFO", `Tracking for ${row.order.orderNumber}: ${tracking.carrier?.label ?? "delivered"} ${tracking.carrier?.trackingNumber ?? ""}${tracking.delivered ? " — delivered" : ""}.`, { ref: id });
    }
  }
  return { status, cjStatus, changed: status !== row.status || Boolean(tracking?.changed), tracking: tracking ? { carrier: tracking.carrier?.label ?? null, delivered: tracking.delivered } : null };
}

/** CJ orders that still need status/tracking updates. */
export async function openCjOrderIds(db: PrismaClient, limit = 500) {
  const rows = await db.cjOrder.findMany({
    where: { cjOrderId: { not: null }, status: { in: [...CJ_OPEN_STATUSES] } },
    orderBy: [{ lastSyncedAt: { sort: "asc", nulls: "first" } }],
    take: limit,
    select: { id: true }
  });
  return rows.map((row) => row.id);
}
