"use client";

export function PackingSlipActions({ orderId }: { orderId: string }) {
  return <div className="packing-slip-actions">
    <button className="button-outline" type="button" onClick={() => window.print()}>Print order sheet</button>
    <a className="button-primary" href={`/api/vendor/orders/${orderId}/packing-slip`}>Download PDF</a>
  </div>;
}
