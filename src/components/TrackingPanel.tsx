import { getCarrierLabel, resolveTrackingUrl } from "@/lib/carriers";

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

export function TrackingPanel({ shipments }: { shipments: TrackingShipment[] }) {
  const tracked = shipments.filter((shipment) => shipment.trackingNumber);
  if (!tracked.length) return null;
  return <div className="tracking-panel" aria-label="Shipment tracking">
    {tracked.map((shipment) => {
      const url = resolveTrackingUrl(shipment);
      return <div className="tracking-card" key={shipment.id}>
        <div className="tracking-card-info">
          <small>{shipment.vendor?.name ? `${shipment.vendor.name} · ` : ""}{shipment.courierName || getCarrierLabel(shipment.carrier) || "Carrier"} · <strong className="order-shipment-badge">{shipment.status.replaceAll("_", " ")}</strong></small>
          <p>Tracking Number</p>
          {url
            ? <a className="tracking-number" href={url} target="_blank" rel="noopener noreferrer" title="Track this package on the carrier website">{shipment.trackingNumber}</a>
            : <strong className="tracking-number">{shipment.trackingNumber}</strong>}
          {shipment.estimatedDeliveryAt && <p>Estimated delivery: {shipment.estimatedDeliveryAt.toLocaleDateString()}</p>}
          {shipment.deliveredAt && <p>Delivered: {shipment.deliveredAt.toLocaleString()}</p>}
          {shipment.easypostSyncStatus === "TRACKING_UNAVAILABLE" && <p>Automatic tracking is unavailable for this carrier. Delivery is confirmed manually by marketplace support.</p>}
          {shipment.shippingNotes && <p>Shipping notes: {shipment.shippingNotes}</p>}
        </div>
        {url && <a className="button-primary" href={url} target="_blank" rel="noopener noreferrer">Track Package ↗</a>}
        {Boolean(shipment.trackingEvents?.length) && <details className="tracking-history">
          <summary>Tracking history</summary>
          <ol>
            {shipment.trackingEvents?.map((event) => <li key={event.id}>
              <strong>{event.status.replaceAll("_", " ")}</strong>
              {event.checkpointAt && <time dateTime={event.checkpointAt.toISOString()}> · {event.checkpointAt.toLocaleString()}</time>}
              {event.location && <span> · {event.location}</span>}
              {event.message && <p>{event.message}</p>}
            </li>)}
          </ol>
        </details>}
      </div>;
    })}
  </div>;
}
