"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import { useI18n } from "@/components/I18nProvider";

type PaperSize = "A4" | "LETTER" | "LABEL_4X6";
type Orientation = "portrait" | "landscape";
type LabelAddress = {
  line1: string | null;
  line2: string | null;
  city: string | null;
  state: string | null;
  district: string | null;
  postalCode: string | null;
  country: string;
};

type ShippingLabelData = {
  orderNumber: string;
  vendorName: string;
  vendorAddress: LabelAddress;
  recipientName: string;
  recipientAddress: LabelAddress;
  skus: string[];
};

function CityStateZip({ address }: { address: LabelAddress }) {
  return <p>{[address.city, address.district, address.state, address.postalCode].filter(Boolean).join(", ")}</p>;
}

export function ShippingLabelPreview({ label }: { label: ShippingLabelData }) {
  const { t } = useI18n();
  const [paperSize, setPaperSize] = useState<PaperSize>("LABEL_4X6");
  const [orientation, setOrientation] = useState<Orientation>("portrait");
  const labelRef = useRef<HTMLElement>(null);
  const sizeClass = paperSize === "LABEL_4X6" ? "4x6" : paperSize.toLowerCase();
  const cssSize = paperSize === "LABEL_4X6"
    ? (orientation === "portrait" ? "4in 6in" : "6in 4in")
    : `${paperSize === "A4" ? "A4" : "Letter"} ${orientation}`;

  // Print from an isolated iframe so only the label is laid out (no hidden page chrome causing blank pages or wrong sizing).
  function printLabel() {
    const label = labelRef.current;
    if (!label) return window.print();
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
    document.body.appendChild(frame);
    const frameDocument = frame.contentDocument;
    const frameWindow = frame.contentWindow;
    if (!frameDocument || !frameWindow) {
      frame.remove();
      return window.print();
    }
    const styles = Array.from(document.querySelectorAll("link[rel=stylesheet], style")).map((node) => node.outerHTML).join("\n");
    frameDocument.open();
    frameDocument.write(`<!doctype html><html><head><meta charset="utf-8"><base href="${window.location.origin}/"><title>Shipping label ${label.dataset.order ?? ""}</title>${styles}<style>@page{size:${cssSize};margin:0}html,body{margin:0;background:#fff}.shipping-label-preview{box-shadow:none!important;border:0!important;max-width:none!important;margin:0!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}</style></head><body>${label.outerHTML}</body></html>`);
    frameDocument.close();
    const finish = () => window.setTimeout(() => frame.remove(), 1000);
    const run = () => {
      frameWindow.focus();
      frameWindow.addEventListener("afterprint", finish, { once: true });
      frameWindow.print();
    };
    const pending = Array.from(frameDocument.images).filter((image) => !image.complete);
    const ready = Promise.all(pending.map((image) => new Promise<void>((resolve) => { image.onload = () => resolve(); image.onerror = () => resolve(); })));
    void Promise.race([ready, new Promise((resolve) => window.setTimeout(resolve, 2500))]).then(() => window.setTimeout(run, 150));
  }

  return <main className="subpage shipping-label-page">
    <div className="shipping-label-tools">
      <div>
        <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Print preview")}</span>
        <h1>{t("Shipping label")}</h1>
      </div>
      <div className="shipping-label-settings">
        <label>{t("Paper size")}<select value={paperSize} onChange={(event) => setPaperSize(event.target.value as PaperSize)}>
          <option value="A4">A4</option><option value="LETTER">{t("Letter")}</option><option value="LABEL_4X6">{t("4 × 6 in label")}</option>
        </select></label>
        <label>{t("Orientation")}<select value={orientation} onChange={(event) => setOrientation(event.target.value as Orientation)}>
          <option value="portrait">{t("Portrait")}</option><option value="landscape">{t("Landscape")}</option>
        </select></label>
        <label>{t("Printer")}<select value="system" disabled><option value="system">{t("Choose in print dialog")}</option></select></label>
      </div>
      <div className="shipping-label-actions">
        <button className="button-primary" type="button" onClick={printLabel}>{t("Print Label")}</button>
        <button className="button-outline" type="button" onClick={() => window.history.back()}>{t("Back")}</button>
      </div>
    </div>
    <style>{`@media print{@page{size:${cssSize};margin:0}}`}</style>
    <article ref={labelRef} data-order={label.orderNumber} className={`shipping-label-preview label-${sizeClass} label-${orientation}`}>
      <header className="shipping-label-order">
        <strong>{label.orderNumber}</strong>
      </header>
      <div className="shipping-label-divider" />
      <section className="shipping-label-address shipping-label-sender">
        <h2>{t("FROM (SENDER)")}</h2>
        <strong>{label.vendorName}</strong>
        {label.vendorAddress.line1 && <p>{label.vendorAddress.line1}</p>}
        {label.vendorAddress.line2 && <p>{label.vendorAddress.line2}</p>}
        <CityStateZip address={label.vendorAddress} />
        <p>{label.vendorAddress.country}</p>
      </section>
      <div className="shipping-label-divider" />
      <section className="shipping-label-address shipping-label-receiver">
        <h2>{t("TO (RECEIVER)")}</h2>
        <strong>{label.recipientName}</strong>
        {label.recipientAddress.line1 && <p>{label.recipientAddress.line1}</p>}
        {label.recipientAddress.line2 && <p>{label.recipientAddress.line2}</p>}
        <CityStateZip address={label.recipientAddress} />
        <p>{label.recipientAddress.country}</p>
      </section>
      {label.skus.length > 0 && <section className="shipping-label-skus">
        <div className="shipping-label-divider" />
        <h2>{t("SKU NUMBER")}</h2>
        {label.skus.map((sku) => <div className="shipping-label-sku" key={sku}>
          <strong>{sku}</strong>
        </div>)}
      </section>}
      <div className="shipping-label-divider" />
      <footer className="shipping-label-footer">
        <Image src="/assets/logo/logo-v2.png" alt={t("GramerBazaar")} width={88} height={88} priority />
        <strong>{t("GramerBazaar.com")}</strong>
      </footer>
    </article>
  </main>;
}
