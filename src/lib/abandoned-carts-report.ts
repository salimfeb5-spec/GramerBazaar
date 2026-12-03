import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/** Abandoned / recovered carts (signed-in customers) and the reminder emails sent for them. */
export async function abandonedCartReport() {
  const [summary] = await prisma.$queryRaw<Array<{ open: bigint; recovered30: bigint; abandoned30: bigint; recoveredValue: Prisma.Decimal | null }>>`
    SELECT
      (SELECT count(*) FROM "MarketingCartState" s JOIN "MarketingCartRevision" r ON r."id" = s."revisionId" WHERE r."closedAt" IS NULL AND r."recoveredAt" IS NULL AND r."createdAt" < now() - interval '1 hour') AS open,
      (SELECT count(*) FROM "MarketingCartRevision" r WHERE r."recoveredAt" > now() - interval '30 days') AS "recovered30",
      (SELECT count(*) FROM "MarketingCartRevision" r WHERE r."createdAt" > now() - interval '30 days' AND r."createdAt" < now() - interval '1 hour') AS "abandoned30",
      (SELECT sum(o."total") FROM "Order" o JOIN "MarketingCartRevision" r ON r."id" = o."marketingCartRevisionId" WHERE o."paymentStatus" = 'PAID' AND r."recoveredAt" > now() - interval '30 days'
        AND EXISTS (SELECT 1 FROM "MarketingQueueItem" q WHERE q."cartRevisionId" = r."id" AND q."status" = 'ACCEPTED')) AS "recoveredValue"`;
  const carts = await prisma.$queryRaw<Array<{ revisionId: string; email: string; name: string | null; createdAt: Date; items: bigint; value: Prisma.Decimal | null; reminders: bigint; marketing: boolean }>>`
    SELECT r."id" AS "revisionId", u."email", u."name", r."createdAt",
      (SELECT sum(c."quantity") FROM "CartItem" c WHERE c."userId" = u."id") AS items,
      (SELECT sum(c."quantity" * p."price") FROM "CartItem" c JOIN "Product" p ON p."id" = c."productId" WHERE c."userId" = u."id") AS value,
      (SELECT count(*) FROM "MarketingQueueItem" q WHERE q."cartRevisionId" = r."id" AND q."status" = 'ACCEPTED') AS reminders,
      u."marketingEmailsEnabled" AS marketing
    FROM "MarketingCartState" s
    JOIN "MarketingCartRevision" r ON r."id" = s."revisionId"
    JOIN "User" u ON u."id" = s."userId"
    WHERE r."closedAt" IS NULL AND r."recoveredAt" IS NULL AND r."createdAt" < now() - interval '1 hour' AND u."email" IS NOT NULL
    ORDER BY r."createdAt" DESC LIMIT 100`;
  const abandoned = Number(summary?.abandoned30 ?? 0);
  const recovered = Number(summary?.recovered30 ?? 0);
  return {
    open: Number(summary?.open ?? 0),
    abandoned30: abandoned,
    recovered30: recovered,
    recoveryRate: abandoned ? recovered / abandoned : 0,
    recoveredValue: Number(summary?.recoveredValue ?? 0),
    carts: carts.map((cart) => ({ ...cart, items: Number(cart.items ?? 0), value: Number(cart.value ?? 0), reminders: Number(cart.reminders) }))
  };
}
