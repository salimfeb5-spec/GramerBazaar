"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { carrierOptions } from "@/lib/carriers";
import { MARKET_COUNTRY } from "@/lib/market";
import { useI18n } from "@/components/I18nProvider";

/** Couriers with automatic EasyPost tracking (US). */
const EASYPOST_CARRIERS = ["USPS", "UPS", "FEDEX", "DHL"];
/** Bangladeshi couriers: no tracking API yet, so they are recorded as "OTHER" with the courier's name. */
const LOCAL_COURIERS = ["PATHAO", "STEADFAST", "REDX", "PAPERFLY", "SUNDARBAN", "SA_PARIBAHAN", "ECOURIER", "BANGLADESH_POST"];
const shownCarriers = MARKET_COUNTRY === "BD" ? [...LOCAL_COURIERS, "DHL", "OTHER"] : [...EASYPOST_CARRIERS, "OTHER"];
const easyPostCarrierOptions = carrierOptions.filter((option) => shownCarriers.includes(option.value));
const isLocalCourier = (value: string) => LOCAL_COURIERS.includes(value);
const carrierLabel = (value: string) => carrierOptions.find((option) => option.value === value)?.label ?? value;

export function VendorShipmentForm({ orderId, carrier = "", trackingNumber = "" }: {
  orderId: string;
  carrier?: string;
  trackingNumber?: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const savedCarrier = carrier.toUpperCase();
  const [selectedCarrier, setSelectedCarrier] = useState(easyPostCarrierOptions.some((option) => option.value === savedCarrier) ? savedCarrier : easyPostCarrierOptions[0]?.value ?? "OTHER");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    const fields = new FormData(form);
    try {
      const response = await fetch(`/api/vendor/shipments/${encodeURIComponent(orderId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          carrier: isLocalCourier(String(fields.get("carrier"))) ? "OTHER" : fields.get("carrier"),
          trackingNumber: fields.get("trackingNumber"),
          courierName: String(fields.get("courierName") ?? "").trim() || (isLocalCourier(String(fields.get("carrier"))) ? carrierLabel(String(fields.get("carrier"))) : fields.get("courierName")),
          shippingNotes: fields.get("shippingNotes")
        })
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Shipment update failed.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Shipment update failed.");
    } finally {
      setBusy(false);
    }
  }

  return <form onSubmit={submit} style={{ display: "flex", flexWrap: "wrap", alignItems: "end", gap: 8, marginTop: 12 }}>
    <div className="form-field" style={{ margin: 0 }}><label htmlFor={`carrier-${orderId}`}>{t("Carrier")}</label><select id={`carrier-${orderId}`} name="carrier" required value={selectedCarrier} onChange={(event) => setSelectedCarrier(event.target.value)}>{easyPostCarrierOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></div>
    <div className="form-field" style={{ margin: 0 }}><label htmlFor={`tracking-${orderId}`}>{t("Tracking number")}</label><input id={`tracking-${orderId}`} name="trackingNumber" required minLength={4} maxLength={120} defaultValue={trackingNumber} /></div>
    <div className="form-field" style={{ margin: 0 }}><label htmlFor={`courier-${orderId}`}>{t("Courier name")}{selectedCarrier === "OTHER" ? t(" (required)") : t(" (optional)")}</label><input id={`courier-${orderId}`} name="courierName" required={selectedCarrier === "OTHER"} maxLength={120} /></div>
    <div className="form-field" style={{ margin: 0 }}><label htmlFor={`notes-${orderId}`}>{t("Shipping notes (visible to customer)")}</label><textarea id={`notes-${orderId}`} name="shippingNotes" maxLength={1000} /></div>
    {(selectedCarrier === "OTHER" || isLocalCourier(selectedCarrier)) && <p>{t("Automatic tracking is unavailable for this courier. An administrator must confirm delivery.")}</p>}
    <button className="button-primary" disabled={busy}>{busy ? t("Registering tracking…") : t("Mark as Shipped")}</button>
    {error && <span role="alert" className="form-error">{t(error)}</span>}
  </form>;
}
