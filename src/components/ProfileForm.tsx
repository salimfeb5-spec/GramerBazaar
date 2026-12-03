"use client";

import { FormEvent, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { AddressRegionFields } from "@/components/AddressRegionFields";
import { AddressAutocomplete } from "@/components/AddressAutocomplete";
import { VipBadge } from "@/components/VipBadge";
import { validateVendorShippingAddress } from "@/lib/vendor-shipping-address";
import { useI18n } from "@/components/I18nProvider";

export type ProfileData = {
  role: "CUSTOMER" | "VENDOR";
  isVip?: boolean;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  about: string;
  image: string | null;
  addressLine: string;
  addressLine2: string;
  city: string;
  state: string;
  district: string;
  postalCode: string;
  country: string;
};

function responseError(body: unknown, fallback: string) {
  return typeof body === "object" && body !== null && "error" in body ? String(body.error) : fallback;
}

export function ProfileForm({ profile }: { profile: ProfileData }) {
  const { t } = useI18n();
  const router = useRouter();
  const { update } = useSession();
  const [profileMessage, setProfileMessage] = useState("");
  const [profileError, setProfileError] = useState("");
  const [passwordMessage, setPasswordMessage] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [profileFieldErrors, setProfileFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function submitProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const phone = String(fields.get("phone") ?? "").trim();
    const postalCode = String(fields.get("postalCode") ?? "").trim();
    const validationErrors: Record<string, string> = {
      ...(phone.length >= 7 && phone.length <= 30 ? {} : { phone: "Enter a phone number between 7 and 30 characters." }),
      ...(postalCode.length >= 2 && postalCode.length <= 20 ? {} : { postalCode: "Enter a postal code between 2 and 20 characters." }),
      // Vendors: the full ship-from address is required for shipping rates.
      ...(profile.role === "VENDOR" ? validateVendorShippingAddress({
        addressLine: String(fields.get("addressLine") ?? ""),
        city: String(fields.get("city") ?? ""),
        state: String(fields.get("state") ?? ""),
        postalCode,
        country: String(fields.get("country") ?? "")
      }) : {})
    };
    if (Object.keys(validationErrors).length) {
      setProfileFieldErrors(validationErrors);
      setProfileError(profile.role === "VENDOR" ? "Please complete your shipping address. Customers can't buy products that need shipping until it is complete." : "Please fix the highlighted fields.");
      setProfileMessage("");
      form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    setProfileFieldErrors({});
    setBusy(true);
    setProfileMessage("");
    setProfileError("");
    try {
      const response = await fetch("/api/account/profile", { method: "PATCH", body: new FormData(form) });
      const body: unknown = await response.json();
      if (!response.ok) {
        if (typeof body === "object" && body !== null && "fieldErrors" in body && typeof body.fieldErrors === "object" && body.fieldErrors) {
          setProfileFieldErrors(body.fieldErrors as Record<string, string>);
        }
        throw new Error(responseError(body, "Update failed."));
      }
      setProfileMessage(t("Your profile has been updated."));
      await update();
      router.refresh();
    } catch (caught) {
      setProfileError(caught instanceof Error ? caught.message : "We could not update your profile.");
    } finally {
      setBusy(false);
    }
  }

  async function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    if (fields.get("newPassword") !== fields.get("confirmPassword")) {
      setPasswordError(t("The new password entries do not match."));
      setPasswordMessage("");
      return;
    }
    setBusy(true);
    setPasswordMessage("");
    setPasswordError("");
    try {
      const response = await fetch("/api/account/profile/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: fields.get("currentPassword"),
          newPassword: fields.get("newPassword")
        })
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(responseError(body, "Password change failed."));
      form.reset();
      setPasswordMessage(t("Your password has been changed."));
    } catch (caught) {
      setPasswordError(caught instanceof Error ? caught.message : "We could not change your password.");
    } finally {
      setBusy(false);
    }
  }

  const customer = profile.role === "CUSTOMER";
  const vendor = profile.role === "VENDOR";
  const addressRequired = customer || vendor;
  const fieldError = (field: string) => profileFieldErrors[field]
    ? <span id={`profile-${field}-error`} className="field-error-message" role="alert">{profileFieldErrors[field]}</span>
    : null;
  const clearFieldError = (field: string) => setProfileFieldErrors((current) => ({ ...current, [field]: "" }));
  return <section className="profile-management">
    <form className="form-card profile-form" onSubmit={submitProfile} noValidate={vendor}>
      <h2>{t("Profile details")}</h2>
      {profile.isVip && <p><VipBadge /></p>}
      {profile.image === "/api/account/profile/image" && <Image className="profile-picture-preview" src={profile.image} alt={t("Current profile picture")} width={88} height={88} unoptimized />}
      <div className="profile-grid">
        <div className="form-field"><label htmlFor="profile-first-name">{t("First name")}</label><input id="profile-first-name" name="firstName" defaultValue={profile.firstName} autoComplete="given-name" required maxLength={80} /></div>
        <div className="form-field"><label htmlFor="profile-last-name">{t("Last name")}</label><input id="profile-last-name" name="lastName" defaultValue={profile.lastName} autoComplete="family-name" required maxLength={80} /></div>
        <div className="form-field"><label htmlFor="profile-phone">{t("Mobile phone")}</label><input id="profile-phone" name="phone" type="tel" inputMode="tel" placeholder={t("01XXXXXXXXX")} defaultValue={profile.phone} autoComplete="tel" required minLength={10} maxLength={30} aria-invalid={Boolean(profileFieldErrors.phone)} aria-describedby={profileFieldErrors.phone ? "profile-phone-error" : undefined} onChange={() => setProfileFieldErrors((current) => ({ ...current, phone: "" }))} />{profileFieldErrors.phone && <span id="profile-phone-error" className="field-error-message" role="alert">{profileFieldErrors.phone}</span>}</div>
        <div className="form-field"><label htmlFor="profile-image">{t("Profile picture (optional)")}</label><input id="profile-image" name="image" type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" /><small>{t("JPG, PNG, or WEBP; maximum 5 MB.")}</small></div>
      </div>
      <div className="form-field"><label htmlFor="profile-about">{t("About (optional)")}</label><textarea id="profile-about" name="about" defaultValue={profile.about} maxLength={1000} rows={4} /></div>
      <h3 id="shipping-address">{customer ? t("Default address") : t("Shipping address")}</h3>
      {vendor && <p style={{ marginTop: 0 }}>{t("Where your orders ship from. Street Address, City, State, ZIP Code and Country are required to calculate shipping rates.")}</p>}
      <div className="profile-grid">
        <div className="form-field"><label htmlFor="profile-address-line">{vendor ? t("Street Address") : `Address line 1${customer ? "" : " (optional)"}`}</label><AddressAutocomplete id="profile-address-line" name="addressLine" defaultValue={profile.addressLine} required={addressRequired} minLength={addressRequired ? 5 : undefined} maxLength={250} aria-invalid={Boolean(profileFieldErrors.addressLine)} aria-describedby={profileFieldErrors.addressLine ? "profile-addressLine-error" : undefined} onValueChange={() => clearFieldError("addressLine")} />{fieldError("addressLine")}</div>
        <div className="form-field"><label htmlFor="profile-address-line-2">{t("Address line 2 (optional)")}</label><input id="profile-address-line-2" name="addressLine2" defaultValue={profile.addressLine2} autoComplete="address-line2" maxLength={250} /></div>
        <div className="form-field"><label htmlFor="profile-city">{t("City")}{addressRequired ? "" : t(" (optional)")}</label><input id="profile-city" name="city" defaultValue={profile.city} autoComplete="address-level2" required={addressRequired} minLength={addressRequired ? 2 : undefined} maxLength={100} aria-invalid={Boolean(profileFieldErrors.city)} aria-describedby={profileFieldErrors.city ? "profile-city-error" : undefined} onChange={() => clearFieldError("city")} />{fieldError("city")}</div>
        <div style={{ display: "contents" }} onChange={(event) => { const name = (event.target as HTMLInputElement).name; if (name === "state" || name === "country") { clearFieldError(name); clearFieldError("postalCode"); } }}>
          <AddressRegionFields initialCountry={profile.country} initialState={profile.state} initialDistrict={profile.district} stateRequired={vendor} countryError={profileFieldErrors.country || undefined} stateError={profileFieldErrors.state || undefined} />
        </div>
        <div className="form-field"><label htmlFor="profile-postal-code">{vendor ? t("ZIP Code") : t("Postal code")}</label><input id="profile-postal-code" name="postalCode" type="text" defaultValue={profile.postalCode} autoComplete="postal-code" required minLength={2} maxLength={20} aria-invalid={Boolean(profileFieldErrors.postalCode)} aria-describedby={profileFieldErrors.postalCode ? "profile-zip-error" : undefined} onChange={() => setProfileFieldErrors((current) => ({ ...current, postalCode: "" }))} />{profileFieldErrors.postalCode && <span id="profile-zip-error" className="field-error-message" role="alert">{profileFieldErrors.postalCode}</span>}</div>
      </div>
      {profileError && <p role="alert" className="form-error">{profileError}</p>}
      {profileMessage && <p role="status" className="notice">{profileMessage}</p>}
      <button className="button-primary" disabled={busy}>{busy ? t("Saving…") : t("Update profile")}</button>
    </form>

    <section className="form-card profile-form">
      <h2>{t("Email address")}</h2>
      <div className="form-field"><label htmlFor="profile-email">{t("Email address (permanent)")}</label><input id="profile-email" type="email" value={profile.email} readOnly disabled /></div>
      <p>{t("Email addresses are permanent and cannot be changed.")}</p>
    </section>

    <form className="form-card profile-form" onSubmit={submitPassword}>
      <h2>{t("Change password")}</h2>
      <div className="profile-grid">
        <div className="form-field"><label htmlFor="profile-current-password">{t("Current password")}</label><input id="profile-current-password" name="currentPassword" type="password" autoComplete="current-password" required maxLength={128} /></div>
        <div className="form-field"><label htmlFor="profile-new-password">{t("New password")}</label><input id="profile-new-password" name="newPassword" type="password" autoComplete="new-password" required minLength={10} maxLength={128} /></div>
        <div className="form-field"><label htmlFor="profile-confirm-password">{t("Confirm new password")}</label><input id="profile-confirm-password" name="confirmPassword" type="password" autoComplete="new-password" required minLength={10} maxLength={128} /></div>
      </div>
      <small>{t("Use at least 10 characters with lowercase, uppercase, and numeric characters.")}</small>
      {passwordError && <p role="alert" className="form-error">{passwordError}</p>}
      {passwordMessage && <p role="status" className="notice">{passwordMessage}</p>}
      <button className="button-outline" disabled={busy}>{busy ? t("Updating…") : t("Change password")}</button>
    </form>
  </section>;
}
