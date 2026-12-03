"use client";

const calculators = [
  { name: "USPS", url: "https://postcalc.usps.com/" },
  { name: "UPS", url: "https://wwwapps.ups.com/ctc/request" },
  { name: "FedEx", url: "https://www.fedex.com/ratefinder/home" },
  { name: "DHL eCommerce", url: "https://www.dhl.com/us-en/home/ecommerce.html" },
  { name: "Pirate Ship", url: "https://www.pirateship.com/rates" }
];

export function ShippingEstimator() {
  return <details className="shipping-estimator field-grid-full">
    <summary>Estimate Shipping Cost</summary>
    <p>Use these fields as a scratchpad, then enter the details on the carrier&apos;s website. Rates are provided by the carrier and are not added to checkout.</p>
    <div className="field-grid">
      <label>Vendor ZIP code<input inputMode="numeric" autoComplete="off" maxLength={10} /></label>
      <label>Destination ZIP code<input inputMode="numeric" autoComplete="off" maxLength={10} /></label>
      <label>Package weight (g)<input type="number" min="0" step="any" /></label>
      <label>Package length (cm)<input type="number" min="0" step="any" /></label>
      <label>Package width (cm)<input type="number" min="0" step="any" /></label>
      <label>Package height (cm)<input type="number" min="0" step="any" /></label>
    </div>
    <p>Carrier calculators may require different units or an account. DHL eCommerce rates may require contacting DHL.</p>
    <div className="shipping-estimator-links">
      {calculators.map(({ name, url }) => <a className="button-outline" key={name} href={url} target="_blank" rel="noopener noreferrer">{name} <span aria-hidden="true">↗</span><span className="sr-only"> (opens in a new tab)</span></a>)}
    </div>
  </details>;
}
