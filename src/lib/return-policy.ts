import { prisma } from "@/lib/prisma";

export type ReturnRefundPolicy = {
  customerFaultRefundPercent: number;
  vendorHandlingFeePercent: number;
  marketplaceProcessingFeePercent: number;
};

const defaults: ReturnRefundPolicy = {
  customerFaultRefundPercent: 85,
  vendorHandlingFeePercent: 10,
  marketplaceProcessingFeePercent: 5
};

export async function getReturnRefundPolicy(): Promise<ReturnRefundPolicy> {
  const settings = await prisma.siteSetting.findMany({
    where: {
      key: {
        in: [
          "return_customer_fault_refund_percent",
          "return_vendor_handling_fee_percent",
          "return_marketplace_processing_fee_percent"
        ]
      }
    },
    select: { key: true, value: true }
  });
  const values = new Map(settings.map((setting) => [setting.key, Number(setting.value)]));
  const policy = {
    customerFaultRefundPercent: values.get("return_customer_fault_refund_percent") ?? defaults.customerFaultRefundPercent,
    vendorHandlingFeePercent: values.get("return_vendor_handling_fee_percent") ?? defaults.vendorHandlingFeePercent,
    marketplaceProcessingFeePercent: values.get("return_marketplace_processing_fee_percent") ?? defaults.marketplaceProcessingFeePercent
  };
  if (Object.values(policy).some((value) => !Number.isFinite(value) || value < 0 || value > 100)) {
    throw new Error("Return refund policy percentages must each be between 0 and 100.");
  }
  return policy;
}

export async function customerFaultRefundLimit(productAmount: number) {
  const policy = await getReturnRefundPolicy();
  return Math.round(productAmount * policy.customerFaultRefundPercent) / 100;
}

