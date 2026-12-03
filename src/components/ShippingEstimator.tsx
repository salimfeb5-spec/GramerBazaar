"use client";
import { useI18n } from "@/components/I18nProvider";

const calculators = [
  { name: "USPS", url: "https://postcalc.usps.com/" },
  { name: "UPS", url: "https://wwwapps.ups.com/ctc/request" },
  { name: "FedEx", url: "https://www.fedex.com/ratefinder/home" },
  { name: "DHL eCommerce", url: "https://www.dhl.com/us-en/home/ecommerce.html" },
  { name: "Pirate Ship", url: "https://www.pirateship.com/rates" }
];

export function ShippingEstimator() {
  const { t } = useI18n();
  return <details className="shipping-estimator field-grid-full">
    <summary>{t("Estimate Shipping Cost")}</summary>
    <p>{t("Use these fields as a scratchpad, then enter the details on the carrier's website. Rates are provided by the carrier and are not added to checkout.")}</p>
    <div className="field-grid">
      <label>{t("Vendor postal code")}<input inputMode="numeric" autoComplete="off" maxLength={10} /></label>
      <label>{t("Destination postal code")}<input inputMode="numeric" autoComplete="off" maxLength={10} /></label>
      <label>{t("Package weight (g)")}<input type="number" min="0" step="any" /></label>
      <label>{t("Package length (cm)")}<input type="number" min="0" step="any" /></label>
      <label>{t("Package width (cm)")}<input type="number" min="0" step="any" /></label>
      <label>{t("Package height (cm)")}<input type="number" min="0" step="any" /></label>
    </div>
    <p>{t("Carrier calculators may require different units or an account. DHL eCommerce rates may require contacting DHL.")}</p>
    <div className="shipping-estimator-links">
      {calculators.map(({ name, url }) => <a className="button-outline" key={name} href={url} target="_blank" rel="noopener noreferrer">{name} <span aria-hidden="true">↗</span><span className="sr-only">{" "}{t("(opens in a new tab)")}</span></a>)}
    </div>
  </details>;
}
