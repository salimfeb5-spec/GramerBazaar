"use client";
import { useI18n } from "@/components/I18nProvider";

export function PackingSlipActions({ orderId }: { orderId: string }) {
  const { t } = useI18n();
  return <div className="packing-slip-actions">
    <button className="button-outline" type="button" onClick={() => window.print()}>{t("Print order sheet")}</button>
    <a className="button-primary" href={`/api/vendor/orders/${orderId}/packing-slip`}>{t("Download PDF")}</a>
  </div>;
}
