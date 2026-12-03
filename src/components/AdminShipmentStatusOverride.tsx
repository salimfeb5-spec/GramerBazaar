"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { ShipmentStatus } from "@prisma/client";
import { adminShipmentStatuses, adminShipmentStatusLabels } from "@/lib/admin-shipment-status";
import { useI18n } from "@/components/I18nProvider";

export function AdminShipmentStatusOverride({ shipmentId, status }: {
  shipmentId: string;
  status: ShipmentStatus;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const initialStatus = adminShipmentStatuses.includes(status as typeof adminShipmentStatuses[number]) ? status : "";
  const [selectedStatus, setSelectedStatus] = useState(initialStatus);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function saveStatus() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/shipments/${encodeURIComponent(shipmentId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: selectedStatus, reason })
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        throw new Error(typeof body === "object" && body !== null && "error" in body
          ? String(body.error)
          : "Shipment status update failed.");
      }
      setReason("");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Shipment status update failed.");
    } finally {
      setBusy(false);
    }
  }

  return <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", alignItems: "end", gap: 8, marginTop: 10 }}>
    <div className="form-field" style={{ margin: 0 }}>
      <label htmlFor={`shipment-status-${shipmentId}`}>{t("Manual shipment status")}</label>
      <select
        id={`shipment-status-${shipmentId}`}
        value={selectedStatus}
        onChange={(event) => setSelectedStatus(event.target.value as typeof adminShipmentStatuses[number] | "")}
        required
      >
        <option value="" disabled>{t("Choose a status")}</option>
        {adminShipmentStatuses.map((option) => <option key={option} value={option}>{t(adminShipmentStatusLabels[option])}</option>)}
      </select>
    </div>
    <div className="form-field" style={{ margin: 0 }}>
      <label htmlFor={`shipment-reason-${shipmentId}`}>{t("Reason for change")}</label>
      <input
        id={`shipment-reason-${shipmentId}`}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        minLength={5}
        maxLength={1000}
        required
        placeholder={t("Explain the status override")}
      />
    </div>
    <button
      type="button"
      className="button-primary"
      disabled={busy || !selectedStatus || reason.trim().length < 5}
      onClick={saveStatus}
    >
      {busy ? t("Saving…") : t("Save Status")}
    </button>
    {error && <span role="alert" className="form-error">{t(error)}</span>}
  </div>;
}
