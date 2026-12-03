import { BadgeCheck, MapPin, RotateCcw, ShieldCheck, Lock, Truck } from "lucide-react";

const badges = [
  { icon: BadgeCheck, title: "Verified Vendor", text: "Every shop is reviewed" },
  { icon: ShieldCheck, title: "Buyer Protection", text: "Report a problem with any order" },
  { icon: Lock, title: "Cash on Delivery", text: "Pay when your order arrives" },
  { icon: Truck, title: "Nationwide Delivery", text: "Trusted Bangladeshi couriers" },
  { icon: RotateCcw, title: "Easy Returns", text: "Simple return requests" },
  { icon: MapPin, title: "Local Seller", text: "Shops across Bangladesh" }
];

export function TrustBadges() {
  return <section className="trust-strip" aria-label="Why shop on GramerBazaar">
    {badges.map(({ icon: Icon, title, text }) => <div className="trust-item" key={title}>
      <span className="trust-icon"><Icon size={20} aria-hidden="true" /></span>
      <div><strong>{title}</strong><small>{text}</small></div>
    </div>)}
  </section>;
}
