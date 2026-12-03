import { getCarrierLabel, resolveTrackingUrl } from "@/lib/carriers";
import { getT } from "@/lib/i18n/server";

type TrackingShipment = {
  id: string;
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  status: string;
  courierName?: string | null;
  shippingNotes?: string | null;
  easypostSyncStatus?: string;
  deliveredAt?: Date | null;
  estimatedDeliveryAt?: Date | null;
  trackingEvents?: Array<{
    id: string;
    status: string;
    message: string | null;
    location: string | null;
    checkpointAt: Date | null;
  }>;
  vendor?: { name: string } | null;
};

export async function TrackingPanel({ shipments }: { shipments: TrackingShipment[] }) {
  const t = await getT();
  const tracked = shipments.filter((shipment) => shipment.trackingNumber);
  if (!tracked.length) return null;
  return <div className="tracking-panel" aria-label={t("Shipment tracking")}>
    {tracked.map((shipment) => {
      const url = resolveTrackingUrl(shipment);
      return <div className="tracking-card" key={shipment.id}>
        <div className="tracking-card-info">
          <small>{shipment.vendor?.name ? `${shipment.vendor.name} · ` : ""}{shipment.courierName || getCarrierLabel(shipment.carrier) || t("Carrier")} · <strong className="order-shipment-badge">{t.status(shipment.status, shipment.status.replaceAll("_", " "))}</strong></small>
          <p>{t("Tracking Number")}</p>
          {url
            ? <a className="tracking-number" href={url} target="_blank" rel="noopener noreferrer" title={t("Track this package on the carrier website")}>{shipment.trackingNumber}</a>
            : <strong className="tracking-number">{shipment.trackingNumber}</strong>}
          {shipment.estimatedDeliveryAt && <p>{t("Estimated delivery:")}{" "}{t.date(shipment.estimatedDeliveryAt, { year: "numeric", month: "numeric", day: "numeric" })}</p>}
          {shipment.deliveredAt && <p>{t("Delivered:")}{" "}{t.date(shipment.deliveredAt, { dateStyle: "short", timeStyle: "medium" })}</p>}
          {shipment.easypostSyncStatus === "TRACKING_UNAVAILABLE" && <p>{t("Automatic tracking is unavailable for this carrier. Delivery is confirmed manually by marketplace support.")}</p>}
          {shipment.shippingNotes && <p>{t("Shipping notes:")}{" "}{shipment.shippingNotes}</p>}
        </div>
        {url && <a className="button-primary" href={url} target="_blank" rel="noopener noreferrer">{t("Track Package ↗")}</a>}
        {Boolean(shipment.trackingEvents?.length) && <details className="tracking-history">
          <summary>{t("Tracking history")}</summary>
          <ol>
            {shipment.trackingEvents?.map((event) => <li key={event.id}>
              <strong>{t.status(event.status, event.status.replaceAll("_", " "))}</strong>
              {event.checkpointAt && <time dateTime={event.checkpointAt.toISOString()}> · {t.date(event.checkpointAt, { dateStyle: "short", timeStyle: "medium" })}</time>}
              {event.location && <span> · {event.location}</span>}
              {event.message && <p>{event.message}</p>}
            </li>)}
          </ol>
        </details>}
      </div>;
    })}
  </div>;
}
