import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

type CampaignStatisticsRow = {
  campaign: string;
  sent: bigint;
  delivered: bigint;
  opened: bigint;
  clicked: bigint;
  bounced: bigint;
  complained: bigint;
};

export const marketingDeliveryStatisticsQuery = Prisma.sql`
    SELECT m."campaign",
      COUNT(*) FILTER (WHERE m."acceptedAt" IS NOT NULL OR EXISTS (SELECT 1 FROM "MarketingEmailEvent" e WHERE e."marketingEmailId" = m."id")) AS "sent",
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM "MarketingEmailEvent" e WHERE e."marketingEmailId" = m."id" AND e."type" = 'email.delivered')) AS "delivered",
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM "MarketingEmailEvent" e WHERE e."marketingEmailId" = m."id" AND e."type" = 'email.opened')) AS "opened",
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM "MarketingEmailEvent" e WHERE e."marketingEmailId" = m."id" AND e."type" = 'email.clicked')) AS "clicked",
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM "MarketingEmailEvent" e WHERE e."marketingEmailId" = m."id" AND e."type" = 'email.bounced')) AS "bounced",
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM "MarketingEmailEvent" e WHERE e."marketingEmailId" = m."id" AND e."type" = 'email.complained')) AS "complained"
    FROM "MarketingEmail" m
    GROUP BY m."campaign"
    ORDER BY m."campaign"
  `;

export async function getMarketingDeliveryStatistics() {
  const rows = await prisma.$queryRaw<CampaignStatisticsRow[]>(marketingDeliveryStatisticsQuery);
  return rows.map((row) => ({
    campaign: row.campaign,
    sent: Number(row.sent),
    delivered: Number(row.delivered),
    opened: Number(row.opened),
    clicked: Number(row.clicked),
    bounced: Number(row.bounced),
    complained: Number(row.complained)
  }));
}
