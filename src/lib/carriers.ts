export const carrierOptions = [
  { value: "PATHAO", label: "Pathao Courier" },
  { value: "STEADFAST", label: "Steadfast Courier" },
  { value: "REDX", label: "RedX" },
  { value: "PAPERFLY", label: "Paperfly" },
  { value: "SUNDARBAN", label: "Sundarban Courier" },
  { value: "SA_PARIBAHAN", label: "SA Paribahan" },
  { value: "ECOURIER", label: "eCourier" },
  { value: "BANGLADESH_POST", label: "Bangladesh Post" },
  { value: "USPS", label: "USPS" },
  { value: "UPS", label: "UPS" },
  { value: "FEDEX", label: "FedEx" },
  { value: "DHL", label: "DHL" },
  { value: "ONTRAC", label: "OnTrac" },
  { value: "LASERSHIP", label: "Lasership" },
  { value: "AMAZON", label: "Amazon Shipping" },
  { value: "OTHER", label: "Other" }
] as const;

export type CarrierCode = typeof carrierOptions[number]["value"];


export function getCarrierLabel(carrier: string | null | undefined) {
  if (!carrier) return "";
  return carrierOptions.find((option) => option.value === carrier.toUpperCase())?.label ?? carrier;
}

export function buildCarrierTrackingUrl(carrier: string | null | undefined, trackingNumber: string | null | undefined) {
  if (!carrier || !trackingNumber) return null;
  const code = encodeURIComponent(trackingNumber.trim());
  const urls: Record<string, string> = {
    UPS: `https://www.ups.com/track?tracknum=${code}`,
    USPS: `https://tools.usps.com/go/TrackConfirmAction?tLabels=${code}`,
    FEDEX: `https://www.fedex.com/fedextrack/?trknbr=${code}`,
    DHL: `https://www.dhl.com/global-en/home/tracking.html?tracking-id=${code}`,
    ONTRAC: `https://www.ontrac.com/tracking/?number=${code}`,
    LASERSHIP: `https://www.lasership.com/track/${code}`,
    AMAZON: `https://track.amazon.com/tracking/${code}`
  };
  return urls[carrier.toUpperCase()] ?? null;
}

export function resolveTrackingUrl(shipment: { carrier: string | null; trackingNumber: string | null; trackingUrl?: string | null }) {
  return shipment.trackingUrl || buildCarrierTrackingUrl(shipment.carrier, shipment.trackingNumber);
}
