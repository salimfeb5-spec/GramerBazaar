"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { AddressRegionFields } from "@/components/AddressRegionFields";
import { AddressAutocomplete } from "@/components/AddressAutocomplete";
import { validateVendorShippingAddress, type VendorAddressField } from "@/lib/vendor-shipping-address";
import { useI18n } from "@/components/I18nProvider";

type FieldErrors = Partial<Record<VendorAddressField | "shopName" | "description", string>>;

export function VendorApplication({ initialCountry, initialState, initialDistrict }: { initialCountry?: string; initialState?: string; initialDistrict?: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const { update: updateSession } = useSession();
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);

  function clear(field: keyof FieldErrors) {
    setFieldErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();

    // Validate everything before sending, and show every problem at once.
    const nextErrors: FieldErrors = validateVendorShippingAddress({
      addressLine: text("addressLine"),
      city: text("city"),
      state: text("state"),
      postalCode: text("postalCode"),
      country: text("countryCode")
    });
    if (text("shopName").length < 2) nextErrors.shopName = "Shop name is required.";
    if (text("description").length < 20) nextErrors.description = "Describe what you make or sell in at least 20 characters.";
    setFieldErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) {
      setError(t("Please complete the highlighted fields. Your shipping address is required so customers can be charged the correct shipping."));
      event.currentTarget.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }

    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/vendor/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: text("shopName"),
          description: text("description"),
          countryCode: text("countryCode"),
          state: text("state"),
          district: text("district"),
          city: text("city"),
          addressLine: text("addressLine"),
          addressLine2: text("addressLine2"),
          postalCode: text("postalCode")
        })
      });
      const body = await response.json().catch(() => null) as { error?: string; fieldErrors?: FieldErrors; redirectTo?: string } | null;
      if (!response.ok) {
        if (body?.fieldErrors) setFieldErrors(body.fieldErrors);
        throw new Error(body?.error ?? "Application failed.");
      }
      // The browser's cached session still says CUSTOMER; re-read it so the header and every
      // "Sell" link switch to the seller destination immediately (role now VENDOR in the database).
      await updateSession().catch(() => undefined);
      router.replace(body?.redirectTo ?? "/vendor/products/new");
      router.refresh();
      return;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Application failed.");
      setBusy(false);
    }
  }

  const fieldError = (field: keyof FieldErrors) => fieldErrors[field]
    ? <span id={`apply-${field}-error`} className="field-error-message" role="alert">{fieldErrors[field]}</span>
    : null;
  const invalid = (field: keyof FieldErrors) => ({
    "aria-invalid": Boolean(fieldErrors[field]),
    "aria-describedby": fieldErrors[field] ? `apply-${field}-error` : undefined,
    onChange: () => clear(field)
  });

  return <form className="form-card" style={{ width: "100%", margin: 0 }} onSubmit={submit} noValidate>
    <h2>{t("Apply to become a seller")}</h2>
    <p className="subpage-lead">{t("Tell our team about your shop. New seller profiles are reviewed before products can be published.")}</p>
    {error && <div role="alert" className="form-error">{t(error)}</div>}
    <div className="form-field"><label htmlFor="shopName">{t("Shop name")}</label><input id="shopName" name="shopName" required minLength={2} maxLength={100} {...invalid("shopName")} />{fieldError("shopName")}</div>
    <div className="form-field"><label htmlFor="description">{t("What do you make or sell?")}</label><textarea id="description" name="description" required minLength={20} maxLength={1000} rows={4} {...invalid("description")} />{fieldError("description")}</div>

    <h3 style={{ marginBottom: 4 }}>{t("Shipping address")}</h3>
    <p style={{ marginTop: 0 }}>{t("Where your orders ship from. All fields are required. We use this address to calculate shipping rates for your customers.")}</p>
    <div className="form-field"><label htmlFor="addressLine">{t("Street Address")}</label><AddressAutocomplete id="addressLine" name="addressLine" required minLength={5} maxLength={250} fields={{ country: "countryCode" }} aria-invalid={Boolean(fieldErrors.addressLine)} aria-describedby={fieldErrors.addressLine ? "apply-addressLine-error" : undefined} onValueChange={() => clear("addressLine")} />{fieldError("addressLine")}</div>
    <div className="form-field"><label htmlFor="addressLine2">{t("Apartment, suite, unit (optional)")}</label><input id="addressLine2" name="addressLine2" autoComplete="address-line2" maxLength={250} /></div>
    <div className="form-field"><label htmlFor="city">{t("City")}</label><input id="city" name="city" autoComplete="address-level2" required minLength={2} maxLength={100} {...invalid("city")} />{fieldError("city")}</div>
    <div onChange={(event) => { const name = (event.target as HTMLInputElement).name; if (name === "state") clear("state"); if (name === "countryCode") { clear("country"); clear("postalCode"); } }}>
      <AddressRegionFields countryName="countryCode" initialCountry={initialCountry} initialState={initialState} initialDistrict={initialDistrict} stateRequired lockCountry countryError={fieldErrors.country} stateError={fieldErrors.state} />
    </div>
    <div className="form-field"><label htmlFor="postalCode">{t("ZIP Code")}</label><input id="postalCode" name="postalCode" autoComplete="postal-code" inputMode="text" required minLength={2} maxLength={20} {...invalid("postalCode")} />{fieldError("postalCode")}</div>

    <button className="button-primary" disabled={busy}>{busy ? t("Sending…") : t("Submit seller application")}</button>
  </form>;
}
