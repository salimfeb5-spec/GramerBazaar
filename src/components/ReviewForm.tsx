"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { signIn, useSession } from "next-auth/react";
import { useI18n } from "@/components/I18nProvider";

export function ReviewForm({ productId }: { productId: string }) {
  const { t } = useI18n();
  const { data: session } = useSession();
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setBusy(true);
    setError("");
    setMessage("");
    const fields = new FormData(formElement);
    try {
      const response = await fetch(`/api/products/${productId}/reviews`, {
        method: "POST",
        body: fields
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Review could not be saved.");
      formElement.reset();
      setMessage(t("Your review was submitted for approval."));
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Review could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  if (!session) return <div className="notice">{t("Sign in and place a delivered order to share your review.")}{" "}<button className="button-outline" onClick={() => signIn(undefined, { callbackUrl: window.location.pathname })}>{t("Sign in")}</button></div>;
  return <form className="form-card" style={{ width: "100%", margin: 0 }} onSubmit={submit}>
    <h2>{t("Share your experience")}</h2>
    {error && <div role="alert" className="form-error">{t(error)}</div>}
    {message && <p role="status" className="notice">{t(message)}</p>}
    <div className="form-field"><label htmlFor="rating">{t("Rating")}</label><select name="rating" id="rating" defaultValue="5"><option value="5">{t("5 — Loved it")}</option><option value="4">{t("4 — Really good")}</option><option value="3">{t("3 — It was okay")}</option><option value="2">{t("2 — Not for me")}</option><option value="1">{t("1 — Disappointed")}</option></select></div>
    <div className="form-field"><label htmlFor="title">{t("Title (optional)")}</label><input id="title" name="title" maxLength={100} /></div>
    <div className="form-field"><label htmlFor="body">{t("Your review")}</label><textarea id="body" name="body" minLength={10} maxLength={2000} required rows={4} /></div>
    <div className="form-field"><label htmlFor="review-media">{t("Photos or videos (optional)")}</label><input id="review-media" name="media" type="file" accept=".jpg,.jpeg,.png,.webp,.mp4,.mov,image/jpeg,image/png,image/webp,video/mp4,video/quicktime" multiple /><small>{t("Up to four JPG, PNG, WEBP, MP4 or MOV files, 4 MB total.")}</small></div>
    <button className="button-primary" disabled={busy}>{busy ? t("Saving…") : t("Submit review")}</button>
  </form>;
}
