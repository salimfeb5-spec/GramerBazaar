import { getT } from "@/lib/i18n/server";
const steps = [
  { icon: "📦", title: "Add Your Product", note: "Photo, price, done" },
  { icon: "🛒", title: "Receive Customer Orders", note: "We email you each order" },
  { icon: "📦", title: "Pack Your Product", note: "Box it up safely" },
  { icon: "📮", title: "Hand It to Any Courier", note: "Pathao, Steadfast, RedX or your choice" },
  { icon: "💰", title: "Get Paid to Your Bank Account", note: "Money sent to your bank" }
];

const benefits = ["Free Vendor Registration", "No Monthly Fee", "No Website Needed", "Sell Across Bangladesh", "Admin Support Available"];

/** /vendor/join: "Start Selling Across Bangladesh in 5 Simple Steps". Horizontal on desktop, vertical on phones. */
export async function SellingSteps() {
  const t = await getT();
  return <section className="sell-steps" aria-labelledby="sell-steps-title">
    <h2 id="sell-steps-title">{t("Start Selling Across Bangladesh in")}{" "}<span>{t("5 Simple Steps")}</span></h2>
    <ol className="sell-steps-list">
      {steps.map((step, index) => <li key={step.title} className="sell-step">
        <span className="sell-step-icon" aria-hidden="true">{step.icon}<b>{t.num(index + 1)}</b></span>
        <span className="sell-step-text">
          <span className="sell-step-number">{t("Step")}{" "}{t.num(index + 1)}</span>
          <strong>{t(step.title)}</strong>
          <small>{t(step.note)}</small>
        </span>
        {index < steps.length - 1 && <span className="sell-step-arrow" aria-hidden="true" />}
      </li>)}
    </ol>
    <ul className="sell-steps-benefits">
      {benefits.map((benefit) => <li key={benefit}><span aria-hidden="true">✅</span>{t(benefit)}</li>)}
    </ul>
  </section>;
}
