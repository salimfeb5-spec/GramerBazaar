"use client";

import Image from "next/image";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import type { HeroSlideData } from "@/lib/catalog-server";
import { useI18n } from "@/components/I18nProvider";

type AdminSlide = HeroSlideData & { isActive: boolean; sortOrder: number };

export function AdminHeroSlides({ slides }: { slides: AdminSlide[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [showAdd, setShowAdd] = useState(false);
  const atLimit = slides.length >= 10;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    if (form.dataset.confirm && !window.confirm(form.dataset.confirm)) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/hero-slides", {
        method: form.dataset.method ?? "PATCH",
        body: new FormData(form)
      });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Slide could not be saved.");
      if (form.dataset.reset === "true") { form.reset(); setShowAdd(false); }
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Slide could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="admin-hero-slides">
    {error && <div role="alert" className="form-error">{t(error)}</div>}
    <div className="admin-slide-toolbar" style={{ display: "flex", alignItems: "center", justifyContent: "flex-start", gap: 14, flexWrap: "wrap", margin: "12px 0" }}><button className="button-primary" type="button" disabled={atLimit} onClick={() => setShowAdd((value) => !value)} aria-expanded={showAdd}>{showAdd ? t("Cancel") : t("+ Add Slide")}</button><span>{t.num(slides.length)}{" "}{t("of 10 slides used")}</span></div>
    {atLimit && <p className="form-hint">{t("Maximum of 10 slides reached. Delete a slide to add another.")}</p>}
    {showAdd && !atLimit && <form className="form-card" style={{ width: "100%", margin: 0 }} onSubmit={submit} data-method="POST" data-reset="true">
      <h2>{t("Add a slide")}</h2>
      <div className="form-field"><label htmlFor="new-slide-image">{t("Slide image *")}</label><input id="new-slide-image" name="image" type="file" required accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" /><small>{t("JPG, JPEG, PNG, or WEBP; up to 5 MB.")}</small></div>
      <div className="form-field"><label htmlFor="new-slide-title">{t("Title (optional)")}</label><input id="new-slide-title" name="title" maxLength={100} /></div>
      <div className="form-field"><label htmlFor="new-slide-subtitle">{t("Subtitle (optional)")}</label><textarea id="new-slide-subtitle" name="subtitle" maxLength={500} rows={3} /></div>
      <div className="admin-slide-fields">
        <div className="form-field"><label htmlFor="new-slide-button">{t("Button text (optional)")}</label><input id="new-slide-button" name="buttonText" maxLength={40} /></div>
        <div className="form-field"><label htmlFor="new-slide-link">{t("Button URL (optional)")}</label><input id="new-slide-link" name="buttonLink" maxLength={300} placeholder={t("/search")} /></div>
      </div>
      <div className="admin-slide-fields">
        <div className="form-field"><label htmlFor="new-slide-order">{t("Sort order")}</label><input id="new-slide-order" name="sortOrder" type="number" min={0} max={1000} placeholder={t("Last")} /></div>
        <div className="form-field"><label><input type="checkbox" name="isActiveBox" defaultChecked onChange={(event) => { event.currentTarget.form?.querySelector<HTMLInputElement>("input[name=isActive]")?.setAttribute("value", String(event.currentTarget.checked)); }} />{" "}{t("Enabled")}</label><input type="hidden" name="isActive" defaultValue="true" /></div>
      </div>
      <button className="button-primary" disabled={busy}>{busy ? t("Saving…") : t("Add slide")}</button>
    </form>}
    <div className="admin-slide-list">
      {slides.map((slide, index) => <article className="admin-slide-card" key={slide.id}>
        <div className="admin-slide-preview"><Image src={slide.image} alt="" fill unoptimized={slide.image.startsWith("data:")} sizes="300px" style={{ objectFit: "cover" }} /></div>
        <form className="admin-slide-edit" onSubmit={submit} data-method="PATCH">
          <input type="hidden" name="action" value="edit" /><input type="hidden" name="id" value={slide.id} />
          <div className="form-field"><label htmlFor={`slide-title-${slide.id}`}>{t("Title")}</label><input id={`slide-title-${slide.id}`} name="title" defaultValue={slide.title} maxLength={100} /></div>
          <div className="form-field"><label htmlFor={`slide-subtitle-${slide.id}`}>{t("Subtitle")}</label><textarea id={`slide-subtitle-${slide.id}`} name="subtitle" defaultValue={slide.subtitle} maxLength={500} rows={3} /></div>
          <div className="admin-slide-fields">
            <div className="form-field"><label htmlFor={`slide-button-${slide.id}`}>{t("Button text")}</label><input id={`slide-button-${slide.id}`} name="buttonText" defaultValue={slide.buttonText} maxLength={40} /></div>
            <div className="form-field"><label htmlFor={`slide-link-${slide.id}`}>{t("Button link")}</label><input id={`slide-link-${slide.id}`} name="buttonLink" defaultValue={slide.buttonLink} maxLength={300} /></div>
          </div>
          <div className="admin-slide-fields">
            <div className="form-field"><label htmlFor={`slide-order-${slide.id}`}>{t("Sort order")}</label><input id={`slide-order-${slide.id}`} name="sortOrder" type="number" min={0} max={1000} defaultValue={slide.sortOrder} /></div>
            <div className="form-field"><label htmlFor={`slide-enabled-${slide.id}`}>{t("Visibility")}</label><select id={`slide-enabled-${slide.id}`} name="isActive" defaultValue={String(slide.isActive)}><option value="true">{t("Enabled")}</option><option value="false">{t("Disabled")}</option></select></div>
          </div>
          <div className="form-field"><label htmlFor={`slide-image-${slide.id}`}>{t("Replace image")}</label><input id={`slide-image-${slide.id}`} name="image" type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" /><small>{t("Optional. JPG, JPEG, PNG, or WEBP; up to 5 MB.")}</small></div>
          <button className="button-primary" disabled={busy}>{busy ? t("Saving…") : t("Save slide")}</button>
        </form>
        <div className="admin-slide-actions">
          <span>{slide.isActive ? t("Visible on homepage") : t("Disabled")}{" "}{t("· Position")}{" "}{t.num(index + 1)}</span>
          <div>
            <form onSubmit={submit}><input type="hidden" name="action" value="move" /><input type="hidden" name="id" value={slide.id} /><input type="hidden" name="direction" value="up" /><button className="button-light" type="submit" disabled={busy || index === 0} aria-label={`Move slide ${index + 1} up`}>{t("Move up")}</button></form>
            <form onSubmit={submit}><input type="hidden" name="action" value="move" /><input type="hidden" name="id" value={slide.id} /><input type="hidden" name="direction" value="down" /><button className="button-light" type="submit" disabled={busy || index === slides.length - 1} aria-label={`Move slide ${index + 1} down`}>{t("Move down")}</button></form>
            <form onSubmit={submit} data-method="PATCH" data-confirm="Delete this slide permanently?"><input type="hidden" name="action" value="delete" /><input type="hidden" name="id" value={slide.id} /><button className="button-light" type="submit" disabled={busy} style={{ color: "#b3261e" }}>{t("Delete")}</button></form>
            <form onSubmit={submit}><input type="hidden" name="action" value="toggle" /><input type="hidden" name="id" value={slide.id} /><input type="hidden" name="isActive" value={String(!slide.isActive)} /><button className="button-light" type="submit" disabled={busy}>{slide.isActive ? t("Disable") : t("Enable")}</button></form>
          </div>
        </div>
      </article>)}
    </div>
  </section>;
}
