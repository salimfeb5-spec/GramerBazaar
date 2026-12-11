/**
 * Admin → Orders & Customers → Coupon: exactly 5 coupon slots (Coupon table, slot 1-5).
 * A coupon is a code + a discount percent (0-100). No expiry, no usage limit, no customer
 * restriction; it applies to every product. Codes match case-insensitively.
 *
 *   discountAmount = orderTotal × discountPercent ÷ 100   (rounded to 2 decimals)
 *   finalTotal     = orderTotal − discountAmount           (never below 0)
 *
 * orderTotal is what the customer would pay without the coupon: products + delivery (+ tax).
 * The marketplace funds the discount: vendor earnings, commissions and payouts are unchanged.
 */
import type { PrismaClient } from "@prisma/client";

export const COUPON_SLOT_COUNT = 5;
export const COUPON_CODE_MAX = 40;

export type CouponSlot = { slot: number; code: string; percent: number | null };

export class CouponError extends Error {
  constructor(message: string) { super(message); this.name = "CouponError"; }
}

/** Trimmed code, internal spaces collapsed. */
export function cleanCouponCode(code: string) {
  return code.trim().replace(/\s+/g, " ");
}

/** Case-insensitive lookup key. */
export function couponKey(code: string) {
  return cleanCouponCode(code).toUpperCase();
}

export function validPercent(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Discount for an order total. 100% → the whole total; never more than the total. */
export function couponDiscount(orderTotal: number, percent: number) {
  if (!(orderTotal > 0) || !validPercent(percent)) return { discountAmount: 0, finalTotal: Math.max(0, round2(orderTotal || 0)) };
  const discountAmount = Math.min(round2(orderTotal), round2((orderTotal * percent) / 100));
  return { discountAmount, finalTotal: Math.max(0, round2(orderTotal - discountAmount)) };
}

/** All 5 slots in order; empty slots have code "" and percent null. */
export async function listCouponSlots(db: Pick<PrismaClient, "coupon">): Promise<CouponSlot[]> {
  const rows = await db.coupon.findMany({ orderBy: { slot: "asc" } });
  const bySlot = new Map(rows.map((row) => [row.slot, row]));
  return Array.from({ length: COUPON_SLOT_COUNT }, (_, index) => {
    const row = bySlot.get(index + 1);
    return { slot: index + 1, code: row?.code ?? "", percent: row ? Number(row.percent) : null };
  });
}

/**
 * Saves one slot. An empty code clears the slot. Codes must be unique across slots
 * (case-insensitive) so a customer's code always means exactly one discount.
 */
export async function saveCouponSlot(db: Pick<PrismaClient, "coupon">, input: { slot: number; code: string; percent: number | null }, actorId: string) {
  if (!Number.isInteger(input.slot) || input.slot < 1 || input.slot > COUPON_SLOT_COUNT) throw new CouponError("Choose a coupon slot from 1 to 5.");
  const code = cleanCouponCode(input.code ?? "");
  if (!code) {
    await db.coupon.deleteMany({ where: { slot: input.slot } });
    return { slot: input.slot, code: "", percent: null } satisfies CouponSlot;
  }
  if (code.length > COUPON_CODE_MAX) throw new CouponError(`The coupon code can be at most ${COUPON_CODE_MAX} characters.`);
  if (!validPercent(input.percent)) throw new CouponError("The discount must be between 0 and 100%.");
  const percent = round2(input.percent);
  const key = couponKey(code);
  const clash = await db.coupon.findUnique({ where: { codeKey: key }, select: { slot: true } });
  if (clash && clash.slot !== input.slot) throw new CouponError(`Coupon slot ${clash.slot} already uses this code.`);
  await db.coupon.upsert({
    where: { slot: input.slot },
    create: { slot: input.slot, code, codeKey: key, percent, updatedById: actorId },
    update: { code, codeKey: key, percent, updatedById: actorId }
  });
  return { slot: input.slot, code, percent } satisfies CouponSlot;
}

/** The coupon for a customer-entered code, or null when no slot has it. */
export async function findCoupon(db: Pick<PrismaClient, "coupon">, input: string) {
  const key = couponKey(input ?? "");
  if (!key || key.length > COUPON_CODE_MAX) return null;
  const row = await db.coupon.findUnique({ where: { codeKey: key } });
  return row ? { code: row.code, percent: Number(row.percent) } : null;
}

export const INVALID_COUPON_MESSAGE = "This coupon code is not valid.";
