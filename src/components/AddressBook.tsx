"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { AddressRegionFields } from "@/components/AddressRegionFields";
import { AddressAutocomplete } from "@/components/AddressAutocomplete";
import { useI18n } from "@/components/I18nProvider";

type Address = {
  id: string;
  label: string;
  recipientName: string;
  phone: string;
  addressLine: string;
  addressLine2: string | null;
  city: string;
  state: string | null;
  district: string | null;
  postalCode: string | null;
  country: string;
  isDefault: boolean;
};

export function AddressBook({ addresses }: { addresses: Address[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [formKey, setFormKey] = useState(0);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    const fields = new FormData(form);
    try {
      const response = await fetch("/api/account/addresses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...Object.fromEntries(fields.entries()), isDefault: fields.has("isDefault") })
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Address could not be saved.");
      form.reset();
      setFormKey((key) => key + 1);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Address could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function updateAddress(id: string, method: "PATCH" | "DELETE", body?: unknown) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/account/addresses/${id}`, {
        method,
        ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})
      });
      const responseBody: unknown = await response.json();
      if (!response.ok) throw new Error(typeof responseBody === "object" && responseBody !== null && "error" in responseBody ? String(responseBody.error) : "Address update failed.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Address update failed.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    {error && <p role="alert" className="form-error">{t(error)}</p>}
    <div className="portal-grid">{addresses.map((address) => <article className="portal-card" key={address.id}>
      <h2>{address.label}{address.isDefault ? t(" · Default") : ""}</h2>
      <p>{address.recipientName} · {address.phone}<br />{address.addressLine}{address.addressLine2 ? `, ${address.addressLine2}` : ""}<br />{[address.city, address.district, address.state, address.postalCode, address.country].filter(Boolean).join(", ")}</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {!address.isDefault && <button className="button-outline" disabled={busy} onClick={() => updateAddress(address.id, "PATCH", { isDefault: true })}>{t("Make default")}</button>}
        <button className="button-outline" disabled={busy} onClick={() => updateAddress(address.id, "DELETE")}>{t("Remove")}</button>
      </div>
    </article>)}</div>
    {!addresses.length && <div className="empty-state">{t("You haven’t saved a delivery address yet.")}</div>}
    <form className="form-card" style={{ width: "100%", margin: "20px 0" }} onSubmit={submit}>
      <h2>{t("Add a delivery address")}</h2>
      <div className="form-field"><label htmlFor="label">{t("Label")}</label><input id="label" name="label" defaultValue="Home" required maxLength={40} /></div>
      <div className="form-field"><label htmlFor="recipientName">{t("Recipient")}</label><input id="recipientName" name="recipientName" required minLength={2} maxLength={100} /></div>
      <div className="form-field"><label htmlFor="phone">{t("Mobile number")}</label><input id="phone" name="phone" type="tel" inputMode="tel" placeholder={t("01XXXXXXXXX")} required minLength={10} maxLength={30} /></div>
      <div className="form-field"><label htmlFor="addressLine">{t("Street address")}</label><AddressAutocomplete key={formKey} id="addressLine" name="addressLine" required minLength={5} maxLength={250} /></div>
      <div className="form-field"><label htmlFor="addressLine2">{t("Apartment, suite, etc. (optional)")}</label><input id="addressLine2" name="addressLine2" maxLength={250} /></div>
      <div className="form-field"><label htmlFor="city">{t("City")}</label><input id="city" name="city" autoComplete="address-level2" required minLength={2} maxLength={100} /></div>
      <AddressRegionFields key={formKey} />
      <div className="form-field"><label htmlFor="postalCode">{t("ZIP / postal code (optional)")}</label><input id="postalCode" name="postalCode" autoComplete="postal-code" maxLength={20} /></div>
      <label><input type="checkbox" name="isDefault" value="true" />{" "}{t("Make this my default address")}</label>
      <p><button className="button-primary" disabled={busy}>{busy ? t("Saving…") : t("Save address")}</button></p>
    </form>
  </>;
}
