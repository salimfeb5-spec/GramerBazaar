import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { marketingSettingsKey, parseMarketingSettings, type MarketingSettings } from "@/lib/marketing-settings";

type EligibilityCheck = (transaction: Prisma.TransactionClient, item: { id: string; userId: string; campaign: string }) => Promise<boolean>;

const campaignSettings = {
  ABANDONED_CART: "abandonedCart",
  BROWSE_ABANDONMENT: "browse",
  RECOMMENDATIONS: "recommendations",
  BACK_IN_STOCK: "backInStock",
  PRICE_DROP: "priceDrop",
  WIN_BACK: "winBack"
} as const satisfies Record<string, keyof MarketingSettings>;

function isCampaignEnabled(campaign: string, settings: MarketingSettings) {
  if (!Object.hasOwn(campaignSettings, campaign)) return false;
  const key = campaignSettings[campaign as keyof typeof campaignSettings];
  return settings[key].enabled;
}

export async function reserveMarketingItem(id: string, isEligible: EligibilityCheck, client: PrismaClient = prisma) {
  return client.$transaction(async (transaction) => {
    const initial = await transaction.marketingQueueItem.findUnique({ where: { id }, select: { userId: true } });
    if (!initial) return { status: "NOT_FOUND" } as const;
    await transaction.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${initial.userId} FOR UPDATE`;
    const item = await transaction.marketingQueueItem.findUnique({ where: { id } });
    const user = await transaction.user.findUnique({
      where: { id: initial.userId },
      select: { role: true, isActive: true, marketingEmailsEnabled: true, email: true, emailVerified: true }
    });
    const [{ now }] = await transaction.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS "now"`;
    if (!item || item.status !== "QUEUED") return { status: "NOT_QUEUED" } as const;
    if (item.scheduledAt > now) return { status: "NOT_DUE" } as const;
    if (!user || user.role !== "CUSTOMER" || !user.isActive || !user.email || !user.emailVerified || !user.marketingEmailsEnabled) {
      return { status: "INELIGIBLE" } as const;
    }
    const stored = await transaction.siteSetting.findUnique({ where: { key: marketingSettingsKey }, select: { value: true } });
    const settings = parseMarketingSettings(stored?.value ?? null);
    if (!settings.enabled || !isCampaignEnabled(item.campaign, settings)) return { status: "DISABLED" } as const;
    const day = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const week = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const [dayCount, weekCount] = await Promise.all([
      transaction.marketingQueueItem.count({ where: { userId: item.userId, status: { in: ["RESERVED", "ACCEPTED", "UNKNOWN"] }, reservedAt: { gt: day } } }),
      transaction.marketingQueueItem.count({ where: { userId: item.userId, status: { in: ["RESERVED", "ACCEPTED", "UNKNOWN"] }, reservedAt: { gt: week } } })
    ]);
    if (dayCount >= settings.maxPerDay || weekCount >= settings.maxPerWeek) return { status: "FREQUENCY_LIMIT" } as const;
    if (!(await isEligible(transaction, item))) return { status: "INELIGIBLE" } as const;
    await transaction.marketingQueueItem.update({ where: { id }, data: { status: "RESERVED", reservedAt: now } });
    return { status: "RESERVED", email: user.email, reservedAt: now } as const;
  });
}
