"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useI18n } from "@/components/I18nProvider";

type Dependency = { code: string; label: string; count: number; kind: "active" | "history" };
type Report = { dependencies: Dependency[]; activeCount: number; canHardDelete: boolean };
type Mode = "disable" | "delete" | null;

export function AccountActions({ id, label, status, approvedVendor, showProfileLinks = true, returnHref = "/admin/users" }: {
  id: string;
  label: string;
  status: "ACTIVE" | "DISABLED" | "DELETED";
  approvedVendor?: boolean | null;
  showProfileLinks?: boolean;
  returnHref?: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<Mode>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function close() {
    dialog.current?.close();
    setMode(null);
    setReport(null);
    setError("");
  }

  async function open(next: Exclude<Mode, null>) {
    setMode(next);
    setError("");
    dialog.current?.showModal();
    if (next === "delete") {
      try {
        const response = await fetch(`/api/admin/database/accounts/${id}`, { cache: "no-store" });
        const body = await response.json() as { deletion?: Report; error?: string };
        if (!response.ok || !body.deletion) throw new Error(body.error ?? "Could not check dependencies.");
        setReport(body.deletion);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Could not check dependencies.");
      }
    }
  }

  async function run(action: string, force = false) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/database/accounts/${id}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...(force ? { force: true } : {}) })
      });
      const body = await response.json() as { error?: string; report?: Report };
      if (!response.ok) {
        if (body.report) setReport(body.report);
        throw new Error(body.error ?? "Action failed.");
      }
      close();
      router.refresh();
      if (action === "hard_delete") router.push(returnHref);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  }

  const active = report?.dependencies.filter((item) => item.kind === "active") ?? [];
  const history = report?.dependencies.filter((item) => item.kind === "history") ?? [];

  return <div className="account-actions">
    {showProfileLinks && <>
      <Link className="button-outline" href={`/admin/database/${id}`}>{t("View Profile")}</Link>
      {status !== "DELETED" && <Link className="button-outline" href={`/admin/database/${id}#edit`}>{t("Edit")}</Link>}
    </>}
    {status === "ACTIVE" && <button type="button" className="button-outline" onClick={() => open("disable")}>{t("Disable")}</button>}
    {status === "DISABLED" && <button type="button" className="button-outline" disabled={busy} onClick={() => run("enable")}>{t("Enable")}</button>}
    {status === "DELETED" && <button type="button" className="button-outline" disabled={busy} onClick={() => run("restore")}>{t("Restore")}</button>}
    {status !== "DELETED" && <button type="button" className="button-outline account-danger" onClick={() => open("delete")}>{t("Delete")}</button>}
    {error && !mode && <p role="alert" className="form-error">{t(error)}</p>}
    <dialog ref={dialog} className="account-dialog" onClose={() => { setMode(null); setReport(null); }} aria-labelledby={`dialog-${id}`}>
      <h2 id={`dialog-${id}`}>{mode === "disable" ? t("Disable account?") : t("Delete account?")}</h2>
      <p><strong>{t(label)}</strong></p>
      {mode === "disable" && <>
        <p>{t("They will be signed out and unable to log in.")}{approvedVendor !== null && approvedVendor !== undefined ? t(" Vendor products are hidden and the vendor must be re-approved after enabling.") : ""}</p>
        <div className="account-dialog-actions">
          <button type="button" className="button-outline" onClick={close}>{t("Cancel")}</button>
          <button type="button" className="button-primary" disabled={busy} onClick={() => run("disable")}>{busy ? t("Working…") : t("Disable account")}</button>
        </div>
      </>}
      {mode === "delete" && <>
        {!report && !error && <p>{t("Checking orders, payouts, affiliate and social records…")}</p>}
        {report && active.length > 0 && <div role="alert" className="account-warning">
          <strong>{t("Active dependencies")}</strong>
          <ul>{active.map((item) => <li key={item.code}>{item.label}: {t.num(item.count)}</li>)}</ul>
          <p>{t("Cancel or settle these first. Or soft delete, which disables the account and keeps every record linked.")}</p>
        </div>}
        {report && history.length > 0 && <div className="account-warning">
          <strong>{t("Records that must be kept")}</strong>
          <ul>{history.map((item) => <li key={item.code}>{item.label}: {t.num(item.count)}</li>)}</ul>
          <p>{t("Permanent delete is blocked. Soft delete keeps order, payment and audit history.")}</p>
        </div>}
        {report && !report.dependencies.length && <p>{t("No linked records. This account can be permanently deleted. This cannot be undone.")}</p>}
        {error && <p role="alert" className="form-error">{t(error)}</p>}
        <div className="account-dialog-actions">
          <button type="button" className="button-outline" onClick={close}>{t("Cancel")}</button>
          {report && <button type="button" className="button-outline" disabled={busy} onClick={() => run("soft_delete", report.activeCount > 0)}>{busy ? t("Working…") : report.activeCount > 0 ? t("Soft delete anyway") : t("Soft delete")}</button>}
          {report?.canHardDelete && <button type="button" className="button-primary account-danger" disabled={busy} onClick={() => run("hard_delete")}>{t("Delete permanently")}</button>}
        </div>
      </>}
    </dialog>
  </div>;
}
