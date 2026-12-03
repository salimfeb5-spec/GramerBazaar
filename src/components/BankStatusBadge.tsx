"use client";

import { bankStatusLabel, type BankAccountStatus } from "@/lib/bank-account-status";
import { useI18n } from "@/components/I18nProvider";

/** ✅ Bank Account Connected / ⚠ Bank Account Not Connected (with "setup not finished" when started). */
export function BankStatusBadge({ status }: { status: BankAccountStatus }) {
  const { t } = useI18n();
  const connected = status === "CONNECTED";
  return <span className={`bank-status ${connected ? "bank-status-ok" : "bank-status-warn"}`}>
    <span aria-hidden="true">{connected ? "✅" : "⚠"}</span>
    {t(bankStatusLabel[status])}
    {status === "INCOMPLETE" && <small>{t("Stripe setup not finished")}</small>}
  </span>;
}
