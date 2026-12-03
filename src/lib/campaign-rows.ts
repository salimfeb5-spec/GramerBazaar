import { prisma } from "@/lib/prisma";
import type { CampaignRow } from "@/components/CampaignManager";

/** Campaigns with totals across their runs, for the admin tables. */
export async function campaignRows(channels: string[]): Promise<CampaignRow[]> {
  const campaigns = await prisma.marketingCampaign.findMany({
    where: { channel: { in: channels } },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: { runs: { select: { emailsSent: true, pushSent: true, failed: true, status: true } } }
  });
  return campaigns.map((campaign) => ({
    id: campaign.id, name: campaign.name, channel: campaign.channel, audience: campaign.audience, frequency: campaign.frequency, subject: campaign.subject,
    enabled: campaign.enabled, nextRunAt: campaign.nextRunAt?.toISOString() ?? null, lastRunAt: campaign.lastRunAt?.toISOString() ?? null,
    emailsSent: campaign.runs.reduce((sum, run) => sum + run.emailsSent, 0),
    pushSent: campaign.runs.reduce((sum, run) => sum + run.pushSent, 0),
    failed: campaign.runs.reduce((sum, run) => sum + run.failed, 0),
    running: campaign.runs.some((run) => run.status === "RUNNING")
  }));
}
