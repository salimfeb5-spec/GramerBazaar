"use client";

import { Crown } from "lucide-react";
import { useI18n } from "@/components/I18nProvider";

export function VipBadge() {
  const { t } = useI18n();
  return <span className="order-shipment-badge"><Crown size={16} aria-hidden="true" />{" "}{t("VIP Customer")}</span>;
}
