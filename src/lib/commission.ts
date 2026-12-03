import { prisma } from "@/lib/prisma";

const DEFAULT_COMMISSION_RATE = 5;

export async function getCommissionRate() {
  const saved = await prisma.siteSetting.findUnique({
    where: { key: "marketplace_commission_rate" },
    select: { value: true }
  });
  const configured = Number(saved?.value ?? process.env.MARKETPLACE_COMMISSION_RATE ?? DEFAULT_COMMISSION_RATE);
  if (!Number.isFinite(configured) || configured < 0 || configured > 50) {
    throw new Error("Marketplace commission rate must be a number from 0 to 50.");
  }
  return configured;
}
