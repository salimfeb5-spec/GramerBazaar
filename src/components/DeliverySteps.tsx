"use client";

import { BadgeCheck, Banknote, RotateCcw, ShieldCheck, Truck } from "lucide-react";
import { useI18n } from "@/components/I18nProvider";
import { BrowseArt, DeliveryArt, OrderArt, PackArt, ReceiveArt } from "@/components/DeliveryStepArt";

const steps = [
  { title: "Find products you love", text: "Browse thousands of local and modern products on mobile or computer.", Art: BrowseArt, tone: "blue" },
  { title: "Place your order", text: "Add to cart and order in a minute. Pay with cash on delivery.", Art: OrderArt, tone: "green" },
  { title: "The seller prepares your products", text: "Your order is checked and packed carefully.", Art: PackArt, tone: "gold" },
  { title: "Fast delivery", text: "Trusted couriers bring it to every district of Bangladesh.", Art: DeliveryArt, tone: "red" },
  { title: "Receive your products", text: "Check the parcel at your door and pay.", Art: ReceiveArt, tone: "green" }
] as const;

const trust = [
  { icon: Banknote, label: "Cash on Delivery" },
  { icon: BadgeCheck, label: "Verified Vendor" },
  { icon: ShieldCheck, label: "Buyer Protection" },
  { icon: Truck, label: "Nationwide Delivery" },
  { icon: RotateCcw, label: "Easy Returns" }
];

/** Homepage, right below the hero: how shopping and delivery works, in 5 illustrated steps. */
export function DeliverySteps() {
  const { t } = useI18n();
  return <section className="delivery-steps" aria-labelledby="delivery-steps-title">
    <div className="delivery-steps-head">
      <span className="eyebrow">{t("Easy in 5 steps")}</span>
      <h2 id="delivery-steps-title">{t("From your order to your doorstep")}</h2>
    </div>
    <ol className="delivery-steps-list">
      {steps.map(({ title, text, Art, tone }, index) => <li className={`delivery-step tone-${tone}`} key={title}>
        <div className="delivery-step-art"><Art label={t(title)} /></div>
        <span className="delivery-step-num" aria-hidden="true">{t.digits(String(index + 1))}</span>
        <div className="delivery-step-text">
          <small>{t("Step {n}", { n: t.digits(String(index + 1)) })}</small>
          <h3>{t(title)}</h3>
          <p>{t(text)}</p>
        </div>
      </li>)}
    </ol>
    <ul className="delivery-trust" aria-label={t("Why shop on GramerBazaar")}>
      {trust.map(({ icon: Icon, label }) => <li key={label}><Icon size={16} aria-hidden="true" />{t(label)}</li>)}
    </ul>
  </section>;
}
