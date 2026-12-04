"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { signIn, useSession } from "next-auth/react";
import { PasswordField } from "@/components/PasswordField";
import { RichTextEditor } from "@/components/RichTextEditor";
import { SafeImage } from "@/components/SafeImage";
import { calculateProductPricing } from "@/lib/product-pricing";
import { MARKET_COUNTRY } from "@/lib/market";
import { formatCurrency } from "@/lib/currency";
import { useI18n } from "@/components/I18nProvider";
import { placeLabel } from "@/lib/i18n/places";
import { categoryNameLabel } from "@/lib/i18n/categories";

export type JoinCategory = { id: string; name: string };
export type JoinViewer = { kind: "guest" } | { kind: "customer"; name: string; email: string };

type Photo = { id: string; file: File; url: string };
type FieldErrors = Partial<Record<string, string>>;

const draftKey = "gramerbazaar-vendor-join-draft";
const textFields = ["fullName", "email", "businessName", "addressLine", "city", "state", "postalCode", "countryCode", "name", "categoryId", "vendorPrice", "stock", "shippingWeight", "shippingLength", "shippingWidth", "shippingHeight", "weightUnit", "lengthUnit"] as const;
const countries: Array<[string, string]> = [["BD", "Bangladesh"], ["IN", "India"], ["PK", "Pakistan"], ["US", "United States"], ["CA", "Canada"], ["GB", "United Kingdom"], ["AU", "Australia"]];

/** Downscales phone photos (often 4–10 MB) so all photos fit in one upload; keeps quality for product pages. */
async function shrinkPhoto(file: File, maxSide = 1800, quality = 0.86): Promise<File> {
  if (file.size < 900 * 1024) return file;
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("This photo could not be opened. Use a JPG, PNG or WEBP photo."));
      element.src = url;
    });
    const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, "") || "photo"}.jpg`, { type: "image/jpeg" });
  } finally {
    URL.revokeObjectURL(url);
  }
}

function Field({ id, label, error, hint, children, optional }: { id: string; label: string; error?: string; hint?: string; optional?: boolean; children: React.ReactNode }) {
  const { t, locale } = useI18n();
  return <div className={`join-field${error ? " has-error" : ""}`}>
    <label htmlFor={id}>{t(label)}{optional && <small>{" "}{t("(optional)")}</small>}</label>
    {children}
    {hint && !error && <small className="join-hint" id={`${id}-hint`}>{hint}</small>}
    {error && <small className="field-error-message" id={`${id}-error`} role="alert">{t(error)}</small>}
  </div>;
}

export function VendorJoinForm({ categories, viewer, commissionRate, oauth }: { categories: JoinCategory[]; viewer: JoinViewer; commissionRate: number; oauth: { google: boolean; facebook: boolean } }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const { update: updateSession } = useSession();
  const formRef = useRef<HTMLFormElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const photoInput = useId();
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [shippingIncluded, setShippingIncluded] = useState(true);
  const [hasVariants, setHasVariants] = useState(false);
  const [optionName, setOptionName] = useState("Size");
  const [optionValues, setOptionValues] = useState("");
  const [variantStock, setVariantStock] = useState<Record<string, string>>({});
  const [price, setPrice] = useState("");
  const [codeSentTo, setCodeSentTo] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [restored, setRestored] = useState(false);
  const [initialDescription, setInitialDescription] = useState<string | null>(null);
  const needsAccount = viewer.kind === "guest";

  // Text typed before "Continue with Google/Facebook" survives the sign-in round trip (photos must be re-added).
  useEffect(() => {
    let saved: Record<string, string> | null = null;
    try {
      const raw = window.sessionStorage.getItem(draftKey);
      if (raw) saved = JSON.parse(raw) as Record<string, string>;
    } catch {
      saved = null;
    }
    const form = formRef.current;
    if (saved && form) {
      for (const key of textFields) {
        const element = form.elements.namedItem(key);
        if ((element instanceof HTMLInputElement || element instanceof HTMLSelectElement) && typeof saved[key] === "string" && !element.value) element.value = saved[key];
      }
      if (saved.vendorPrice) setPrice(saved.vendorPrice);
      if (saved.shippingIncluded === "false") setShippingIncluded(false);
      if (saved.optionValues) { setHasVariants(true); setOptionValues(saved.optionValues); setOptionName(saved.optionName || "Size"); }
      if (saved.description) setInitialDescription(saved.description);
      setRestored(true);
      try { window.sessionStorage.removeItem(draftKey); } catch { /* storage unavailable */ }
    }
    if (!saved?.description) setInitialDescription("");
  }, []);

  useEffect(() => () => photos.forEach((photo) => URL.revokeObjectURL(photo.url)), [photos]);

  const values = optionValues.split(",").map((value) => value.trim()).filter(Boolean).filter((value, index, all) => all.findIndex((other) => other.toLowerCase() === value.toLowerCase()) === index).slice(0, 20);
  const listing = Number(price) > 0 ? calculateProductPricing(Number(price), commissionRate).listingPrice : null;

  function saveDraft() {
    const form = formRef.current;
    if (!form) return;
    const data = new FormData(form);
    const draft: Record<string, string> = {};
    for (const key of [...textFields, "description"] as const) {
      const value = data.get(key);
      if (typeof value === "string" && value) draft[key] = value.slice(0, 20000);
    }
    draft.shippingIncluded = String(shippingIncluded);
    if (hasVariants) { draft.optionName = optionName; draft.optionValues = optionValues; }
    try { window.sessionStorage.setItem(draftKey, JSON.stringify(draft)); } catch { /* storage unavailable */ }
  }

  async function social(provider: "google" | "facebook") {
    saveDraft();
    await signIn(provider, { callbackUrl: "/vendor/join?continue=1" });
  }

  async function addPhotos(list: FileList | null) {
    if (!list) return;
    setErrors((current) => ({ ...current, images: undefined }));
    const room = 7 - photos.length;
    const picked = Array.from(list).filter((file) => ["image/jpeg", "image/png", "image/webp"].includes(file.type)).slice(0, room);
    if (!picked.length) { setErrors((current) => ({ ...current, images: "Use JPG, PNG or WEBP photos (up to 7)." })); return; }
    setStatus("Preparing photos…");
    try {
      const prepared = await Promise.all(picked.map(async (file) => {
        const small = await shrinkPhoto(file);
        if (small.size > 5 * 1024 * 1024) throw new Error(`${file.name} is larger than 5 MB.`);
        return { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, file: small, url: URL.createObjectURL(small) };
      }));
      setPhotos((current) => [...current, ...prepared]);
    } catch (error) {
      setErrors((current) => ({ ...current, images: error instanceof Error ? error.message : "The photo could not be added." }));
    } finally {
      setStatus("");
    }
  }

  function removePhoto(id: string) {
    setPhotos((current) => {
      const photo = current.find((item) => item.id === id);
      if (photo) URL.revokeObjectURL(photo.url);
      return current.filter((item) => item.id !== id);
    });
  }

  async function sendCode(email: string) {
    const response = await fetch("/api/vendor/join/code", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
    const data = await response.json().catch(() => ({})) as { error?: string; email?: string };
    if (!response.ok) throw new Error(data.error ?? "The code could not be sent.");
    setCodeSentTo(data.email ?? email);
    setStatus(`We emailed a 6-digit code to ${data.email ?? email}. Enter it below, then press the button again.`);
    window.setTimeout(() => codeRef.current?.focus(), 50);
  }

  function clientCheck(data: FormData): FieldErrors {
    const found: FieldErrors = {};
    const value = (key: string) => String(data.get(key) ?? "").trim();
    if (needsAccount) {
      if (value("fullName").length < 2) found.fullName = "Enter your full name.";
      if (!/^\S+@\S+\.\S+$/.test(value("email"))) found.email = "Enter a valid email address.";
      const password = String(data.get("password") ?? "");
      if (password.length < 10 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) found.password = "Use at least 10 characters with uppercase, lowercase and a number.";
      if (password !== String(data.get("confirmPassword") ?? "")) found.confirmPassword = "Passwords do not match.";
    }
    if (value("addressLine").length < 5) found.addressLine = "Enter your street address.";
    if (!value("city")) found.city = "City is required.";
    if (!value("state")) found.state = "State is required.";
    if (!value("postalCode")) found.postalCode = "ZIP code is required.";
    if (value("name").length < 3) found.name = "Enter the product name.";
    if (!value("categoryId")) found.categoryId = "Choose a category.";
    if (!(Number(value("vendorPrice")) > 0)) found.vendorPrice = "Enter a price.";
    if (!photos.length) found.images = "Add at least one product photo.";
    if (!shippingIncluded && !(Number(value("shippingWeight")) > 0 && Number(value("shippingLength")) > 0 && Number(value("shippingWidth")) > 0 && Number(value("shippingHeight")) > 0)) found.shippingWeight = "Enter the package weight and size, or tick Shipping Included.";
    if (hasVariants && !values.length) found.variants = "Enter at least one option value, for example: Small, Medium, Large.";
    return found;
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setFormError(""); setErrors({});
    const data = new FormData(event.currentTarget);
    const found = clientCheck(data);
    const description = String(data.get("description") ?? "");
    const descriptionText = (() => { const element = document.createElement("div"); element.innerHTML = description; return (element.textContent ?? "").trim(); })();
    if (descriptionText.length < 10) found.description = "Describe the product in at least 10 characters.";
    if (Object.keys(found).length) {
      setErrors(found);
      setFormError(t("Please fix the highlighted fields."));
      window.setTimeout(() => formRef.current?.querySelector<HTMLElement>(".has-error input, .has-error select, .has-error [contenteditable]")?.focus(), 30);
      return;
    }
    setBusy(true);
    try {
      if (needsAccount && !String(data.get("code") ?? "").trim()) {
        await sendCode(String(data.get("email") ?? "").trim());
        return;
      }
      data.delete("images");
      for (const photo of photos) data.append("images", photo.file, photo.file.name);
      data.set("shippingIncluded", String(shippingIncluded));
      data.set("variants", hasVariants ? JSON.stringify(values.map((value) => ({ attributes: { [optionName.trim() || "Option"]: value }, stock: Math.max(0, Math.floor(Number(variantStock[value] ?? "0") || 0)) }))) : "");
      setStatus("Creating your shop and uploading photos…");
      const response = await fetch("/api/vendor/join", { method: "POST", body: data });
      const result = await response.json().catch(() => ({})) as { error?: string; fieldErrors?: FieldErrors; signInToken?: string | null };
      if (!response.ok) {
        setErrors(result.fieldErrors ?? {});
        setFormError(result.error ?? "We could not create your shop. Please try again.");
        setStatus("");
        return;
      }
      if (result.signInToken) {
        setStatus("Signing you in…");
        const signedIn = await signIn("vendor-join", { token: result.signInToken, redirect: false });
        if (signedIn?.error) { router.push("/login?callbackUrl=/vendor&joined=1"); return; }
      }
      // Refresh the cached session so the header stops offering onboarding (role is now VENDOR).
      await updateSession().catch(() => undefined);
      router.push("/vendor/join/success");
      router.refresh();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Something went wrong. Please try again.");
      setStatus("");
    } finally {
      setBusy(false);
    }
  }

  const describe = (id: string) => errors[id] ? `${id}-error` : undefined;

  return <form ref={formRef} className="join-form" onSubmit={submit} noValidate>
    {restored && <p className="mk-feedback" role="status">{t("Welcome back — your details were kept. Please add your product photos again.")}</p>}
    <div className="join-columns">
      <section className="join-card" aria-labelledby="join-account-heading">
        <h2 id="join-account-heading"><span className="join-step" aria-hidden="true">1</span>{" "}{t("Your seller account")}</h2>
        {viewer.kind === "customer" ? <p className="join-signed-in">{t("Signed in as")}{" "}<strong>{viewer.name || viewer.email}</strong>{viewer.name ? <> ({viewer.email})</> : null}{t(". We'll turn this account into your seller account.")}</p> : <>
          {(oauth.google || oauth.facebook) && <div className="join-social">
            {oauth.google && <button type="button" className="join-social-button" onClick={() => void social("google")}><span aria-hidden="true" className="join-social-icon">G</span>{t("Continue with Google")}</button>}
            {oauth.facebook && <button type="button" className="join-social-button" onClick={() => void social("facebook")}><span aria-hidden="true" className="join-social-icon join-social-fb">f</span>{t("Continue with Facebook")}</button>}
            <div className="divider">{t("or sign up with email")}</div>
          </div>}
          <Field id="fullName" label={t("Full name")} error={errors.fullName}><input id="fullName" name="fullName" autoComplete="name" required maxLength={80} aria-invalid={Boolean(errors.fullName)} aria-describedby={describe("fullName")} /></Field>
          <Field id="email" label={t("Email")} error={errors.email}><input id="email" name="email" type="email" autoComplete="email" required maxLength={254} aria-invalid={Boolean(errors.email)} aria-describedby={describe("email")} onChange={() => { if (codeSentTo) { setCodeSentTo(""); setStatus(""); } }} /></Field>
          <div className="join-two">
            <Field id="password" label={t("Password")} error={errors.password} hint="10+ characters, upper and lower case, a number"><PasswordField id="password" name="password" autoComplete="new-password" required minLength={10} maxLength={128} aria-invalid={Boolean(errors.password)} /></Field>
            <Field id="confirmPassword" label={t("Confirm password")} error={errors.confirmPassword}><PasswordField id="confirmPassword" name="confirmPassword" autoComplete="new-password" required minLength={10} maxLength={128} aria-invalid={Boolean(errors.confirmPassword)} /></Field>
          </div>
          {codeSentTo && <Field id="code" label={t("6-digit code sent to {email}", { email: codeSentTo })} error={errors.code} hint={t("Check your inbox (and spam folder).")}>
            <div className="join-code-row">
              <input ref={codeRef} id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required aria-invalid={Boolean(errors.code)} aria-describedby={describe("code")} />
              <button type="button" className="button-outline" disabled={busy} onClick={() => { const email = (formRef.current?.elements.namedItem("email") as HTMLInputElement | null)?.value ?? ""; setBusy(true); void sendCode(email).catch((error: unknown) => setFormError(error instanceof Error ? error.message : "The code could not be sent.")).finally(() => setBusy(false)); }}>{t("Send new code")}</button>
            </div>
          </Field>}
          <p className="join-small">{t("Already have an account?")}{" "}<Link href="/login?callbackUrl=/vendor/join">{t("Sign in")}</Link></p>
        </>}
        <Field id="businessName" label={t("Business name")} optional error={errors.businessName} hint={t("Shown as your store name. Leave empty to use your name.")}><input id="businessName" name="businessName" maxLength={100} autoComplete="organization" /></Field>
        <fieldset className="join-address">
          <legend>{t("Address")}{" "}<small>{t("(where you ship from — not shown to customers)")}</small></legend>
          <Field id="addressLine" label={t("Street address")} error={errors.addressLine}><input id="addressLine" name="addressLine" autoComplete="street-address" required maxLength={250} aria-invalid={Boolean(errors.addressLine)} aria-describedby={describe("addressLine")} /></Field>
          <div className="join-three">
            <Field id="city" label={t("City")} error={errors.city}><input id="city" name="city" autoComplete="address-level2" required maxLength={100} aria-invalid={Boolean(errors.city)} /></Field>
            <Field id="state" label={t("State")} error={errors.state}><input id="state" name="state" autoComplete="address-level1" required maxLength={100} aria-invalid={Boolean(errors.state)} /></Field>
            <Field id="postalCode" label={t("ZIP code")} error={errors.postalCode}><input id="postalCode" name="postalCode" autoComplete="postal-code" inputMode="numeric" required maxLength={20} aria-invalid={Boolean(errors.postalCode)} /></Field>
          </div>
          <Field id="countryCode" label={t("Country")} error={errors.countryCode}><select id="countryCode" value={MARKET_COUNTRY} disabled aria-readonly="true" autoComplete="country">{countries.filter(([code]) => code === MARKET_COUNTRY).map(([code, name]) => <option key={code} value={code}>{placeLabel(name, locale)}</option>)}</select><input type="hidden" name="countryCode" value={MARKET_COUNTRY} /></Field>
        </fieldset>
      </section>

      <section className="join-card" aria-labelledby="join-product-heading">
        <h2 id="join-product-heading"><span className="join-step" aria-hidden="true">2</span>{" "}{t("Your first product")}</h2>
        <Field id="name" label={t("Product name")} error={errors.name}><input id="name" name="name" required minLength={3} maxLength={120} aria-invalid={Boolean(errors.name)} aria-describedby={describe("name")} placeholder={t("e.g. Handwoven Jute Tote Bag")} /></Field>
        <Field id="categoryId" label={t("Category")} error={errors.categoryId}><select id="categoryId" name="categoryId" required defaultValue="" aria-invalid={Boolean(errors.categoryId)}><option value="" disabled>{t("Choose a category")}</option>{categories.map((category) => <option key={category.id} value={category.id}>{categoryNameLabel(category.name, locale)}</option>)}</select></Field>
        {initialDescription !== null && <RichTextEditor name="description" label={t("Product description")} required className="join-field join-description" initialHtml={initialDescription} maxTextLength={10000} error={errors.description} hint={t("What is it, what is it made of, sizes, what's included. Lists and tables are supported.")} onChange={() => setErrors((current) => current.description ? { ...current, description: undefined } : current)} />}
        <div className="join-two">
          <Field id="vendorPrice" label={t("Price (৳ BDT)")} error={errors.vendorPrice} hint={listing ? t(shippingIncluded ? "You receive {receive}. Customers pay {pay} with free shipping." : "You receive {receive}. Customers pay {pay} + shipping.", { receive: t.money(Number(price)), pay: t.money(Number(listing)) }) : t("The amount you receive per item.")}>
            <div className="join-money"><span aria-hidden="true">৳</span><input id="vendorPrice" name="vendorPrice" inputMode="decimal" type="number" min="0.01" step="0.01" required value={price} onChange={(event) => setPrice(event.target.value)} aria-invalid={Boolean(errors.vendorPrice)} aria-describedby={describe("vendorPrice")} /></div>
          </Field>
          {!hasVariants && <Field id="stock" label={t("Inventory quantity")} error={errors.stock}><input id="stock" name="stock" type="number" inputMode="numeric" min="0" step="1" defaultValue="1" required /></Field>}
        </div>
        <label className="join-check">
          <input type="checkbox" checked={shippingIncluded} onChange={(event) => setShippingIncluded(event.target.checked)} />
          <span><strong>{t("Shipping Included")}</strong><small>{t("The price already covers shipping. Customers see a “Free Shipping” badge.")}</small></span>
        </label>
        {!shippingIncluded && <div className={`join-package${errors.shippingWeight ? " has-error" : ""}`}>
          <p>{t("Package size and weight (customers are charged shipping from these):")}</p>
          <div className="join-four">
            <label>{t("Weight")}<input name="shippingWeight" type="number" min="0.01" step="0.01" inputMode="decimal" /></label>
            <label>{t("Unit")}<select name="weightUnit" defaultValue="lb"><option value="lb">{t("lb")}</option><option value="kg">{t("kg")}</option><option value="g">g</option></select></label>
            <label>{t("Length")}<input name="shippingLength" type="number" min="0.1" step="0.1" inputMode="decimal" /></label>
            <label>{t("Width")}<input name="shippingWidth" type="number" min="0.1" step="0.1" inputMode="decimal" /></label>
            <label>{t("Height")}<input name="shippingHeight" type="number" min="0.1" step="0.1" inputMode="decimal" /></label>
            <label>{t("Unit")}<select name="lengthUnit" defaultValue="IN"><option value="IN">{t("in")}</option><option value="CM">{t("cm")}</option></select></label>
          </div>
          {errors.shippingWeight && <small className="field-error-message" role="alert">{errors.shippingWeight}</small>}
        </div>}

        <div className={`join-field${errors.images ? " has-error" : ""}`}>
          <span className="join-label" id={`${photoInput}-label`}>{t("Product photos")}{" "}<small>{t("(1–7, first photo is the main one)")}</small></span>
          <div className="join-photos">
            {photos.map((photo, index) => <figure key={photo.id} className="join-photo">
              <SafeImage src={photo.url} alt={`Product photo ${index + 1}`} fill sizes="96px" unoptimized />
              {index === 0 && <figcaption>{t("Main")}</figcaption>}
              <button type="button" aria-label={`Remove photo ${index + 1}`} onClick={() => removePhoto(photo.id)}>×</button>
            </figure>)}
            {photos.length < 7 && <label className="join-photo-add" htmlFor={photoInput}>
              <span aria-hidden="true">＋</span><span>{t("Add photos")}</span>
              <input id={photoInput} type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" aria-labelledby={`${photoInput}-label`} onChange={(event) => { void addPhotos(event.target.files); event.target.value = ""; }} />
            </label>}
          </div>
          {errors.images && <small className="field-error-message" role="alert">{errors.images}</small>}
        </div>

        <label className="join-check">
          <input type="checkbox" checked={hasVariants} onChange={(event) => setHasVariants(event.target.checked)} />
          <span><strong>{t("This product has options")}</strong><small>{t("Optional — for example different sizes or colors.")}</small></span>
        </label>
        {hasVariants && <div className={`join-variants${errors.variants ? " has-error" : ""}`}>
          <div className="join-two">
            <label>{t("Option name")}<input value={optionName} maxLength={40} onChange={(event) => setOptionName(event.target.value)} placeholder={t("Size")} /></label>
            <label>{t("Choices (comma separated)")}<input value={optionValues} maxLength={400} onChange={(event) => setOptionValues(event.target.value)} placeholder={t("Small, Medium, Large")} /></label>
          </div>
          {values.length > 0 && <table className="join-variant-table"><thead><tr><th scope="col">{optionName || t("Option")}</th><th scope="col">{t("Quantity")}</th></tr></thead><tbody>
            {values.map((value) => <tr key={value}><td>{value}</td><td><input type="number" min="0" step="1" inputMode="numeric" aria-label={`Quantity for ${value}`} value={variantStock[value] ?? ""} placeholder="0" onChange={(event) => setVariantStock({ ...variantStock, [value]: event.target.value })} /></td></tr>)}
          </tbody></table>}
          {errors.variants && <small className="field-error-message" role="alert">{errors.variants}</small>}
        </div>}
      </section>
    </div>

    <div className="join-submit">
      {formError && <p role="alert" className="mk-feedback mk-feedback-error">{formError}</p>}
      {status && <p role="status" className="mk-feedback">{status}</p>}
      <button type="submit" className="button-primary join-submit-button" disabled={busy}>{busy ? t("Please wait…") : viewer.kind === "customer" ? t("Create Seller Account & Submit Product") : t("Create Account & Submit Product")}</button>
      <p className="join-small">{t("Your product stays")}{" "}<strong>{t("Pending Approval")}</strong>{" "}{t("until our team reviews it. By continuing you agree to the")}{" "}<Link href="/info/terms">{t("Terms")}</Link>{" "}{t("and")}{" "}<Link href="/info/privacy">{t("Privacy Policy")}</Link>.</p>
    </div>
  </form>;
}
