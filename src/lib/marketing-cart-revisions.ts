import { Prisma } from "@prisma/client";
import { cartFingerprint } from "@/lib/marketing-cart-schedule";

type CartLine = { productId: string; quantity: number; variant?: string | null };

export async function lockMarketingCart(transaction: Prisma.TransactionClient, userId: string) {
  await transaction.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
}

export async function updateMarketingCartRevision(transaction: Prisma.TransactionClient, userId: string, lines: CartLine[]) {
  const state = await transaction.marketingCartState.findUnique({ where: { userId }, include: { revision: true } });
  const fingerprint = lines.length ? cartFingerprint(lines) : null;
  if (state?.revision && !state.revision.closedAt && !state.revision.recoveredAt && state.revision.fingerprint === fingerprint) return;
  if (!state?.revision && !fingerprint) return;
  const now = new Date();
  if (state?.revision) {
    await transaction.marketingCartRevision.updateMany({
      where: { id: state.revision.id, userId, closedAt: null },
      data: { closedAt: now }
    });
  }
  const revision = fingerprint
    ? await transaction.marketingCartRevision.create({ data: { userId, fingerprint, createdAt: now }, select: { id: true } })
    : null;
  await transaction.marketingCartState.upsert({
    where: { userId },
    create: { userId, revisionId: revision?.id ?? null },
    update: { revisionId: revision?.id ?? null }
  });
}

export async function checkoutMarketingCartRevision(transaction: Prisma.TransactionClient, userId: string, lines: CartLine[]) {
  const state = await transaction.marketingCartState.findUnique({ where: { userId }, include: { revision: true } });
  if (!state?.revision || state.revision.userId !== userId || state.revision.closedAt || state.revision.recoveredAt) return null;
  const rows = await transaction.cartItem.findMany({ where: { userId }, select: { productId: true, variantKey: true, quantity: true } });
  const savedFingerprint = cartFingerprint(rows.map((row) => ({ productId: row.productId, variant: row.variantKey, quantity: row.quantity })));
  const requestedFingerprint = cartFingerprint(lines);
  return savedFingerprint === requestedFingerprint && requestedFingerprint === state.revision.fingerprint ? state.revision.id : null;
}

export async function recoverMarketingCartRevision(transaction: Prisma.TransactionClient, userId: string, revisionId: string) {
  return transaction.marketingCartRevision.updateMany({
    where: { id: revisionId, userId, recoveredAt: null },
    data: { recoveredAt: new Date() }
  });
}
