import { bankStatusLabel, type BankAccountStatus } from "@/lib/bank-account-status";

/** ✅ Bank Account Connected / ⚠ Bank Account Not Connected (with "setup not finished" when started). */
export function BankStatusBadge({ status }: { status: BankAccountStatus }) {
  const connected = status === "CONNECTED";
  return <span className={`bank-status ${connected ? "bank-status-ok" : "bank-status-warn"}`}>
    <span aria-hidden="true">{connected ? "✅" : "⚠"}</span>
    {bankStatusLabel[status]}
    {status === "INCOMPLETE" && <small>Stripe setup not finished</small>}
  </span>;
}
