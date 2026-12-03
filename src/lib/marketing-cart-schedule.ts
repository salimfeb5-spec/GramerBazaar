import { createHash } from "node:crypto";

type CartLine = { productId: string; quantity: number; variant?: string | null };

export function cartFingerprint(lines: CartLine[]) {
  const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  const canonical = lines.map((line) => [line.productId, line.variant ?? "", line.quantity] as const)
    .sort((a, b) => compare(a[0], b[0]) || compare(a[1], b[1]) || a[2] - b[2]);
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

/** Due times of the cart reminders (hours after the cart last changed), strictly increasing. */
export function cartReminderDueTimes(lastActivity: Date, ...hours: number[]): Date[] {
  if (!Number.isFinite(lastActivity.getTime()) || !hours.length ||
      hours.some((value, index) => !Number.isInteger(value) || value < 1 || value > 8760 || (index > 0 && value <= hours[index - 1]))) {
    throw new Error("Invalid abandoned-cart reminder schedule.");
  }
  const hour = 60 * 60 * 1000;
  return hours.map((value) => new Date(lastActivity.getTime() + value * hour));
}
