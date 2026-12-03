type Allocation = { amount: number; vendor: number; commission: number };

function assertCents(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("Refund allocation requires non-negative integer cents.");
}

export function allocateRefund(
  total: number,
  vendorTotal: number,
  commissionTotal: number,
  amount: number,
  previous: Allocation
) {
  for (const value of [total, vendorTotal, commissionTotal, amount, previous.amount, previous.vendor, previous.commission]) {
    assertCents(value);
  }
  if (!total || vendorTotal + commissionTotal !== total || previous.vendor + previous.commission !== previous.amount ||
      previous.amount + amount > total) {
    throw new Error("Refund shares do not reconcile with the order item; administrator review is required.");
  }
  const cumulative = previous.amount + amount;
  const cumulativeCommission = Number((BigInt(commissionTotal) * BigInt(cumulative) * 2n + BigInt(total)) / (2n * BigInt(total)));
  const commission = cumulativeCommission - previous.commission;
  const vendor = amount - commission;
  if (commission < 0 || vendor < 0 || previous.commission + commission > commissionTotal || previous.vendor + vendor > vendorTotal) {
    throw new Error("Previous refund shares do not reconcile with proportional allocation; administrator review is required.");
  }
  return { vendor, commission };
}
