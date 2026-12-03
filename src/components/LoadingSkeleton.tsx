"use client";

import { useI18n } from "@/components/I18nProvider";

type SkeletonPageType = "home" | "catalog" | "product" | "vendors" | "vendor" | "dashboard" | "cart" | "checkout" | "form";

function Line({ width = "100%", height = 14 }: { width?: string; height?: number }) {
  return <div className="skeleton skeleton-line" style={{ width, height }} />;
}

function ProductCards() {
  return <div className="product-grid skeleton-products">
    {Array.from({ length: 8 }, (_, index) => <div className="skeleton-product" key={index}>
      <div className="skeleton skeleton-product-image" />
      <div className="skeleton-product-copy">
        <Line width="44%" height={10} />
        <Line width="90%" height={16} />
        <Line width="65%" />
        <Line width="35%" height={20} />
      </div>
    </div>)}
  </div>;
}

function VendorCards() {
  return <div className="portal-grid">
    {Array.from({ length: 3 }, (_, index) => <div className="skeleton-panel" key={index}>
      <div className="skeleton skeleton-avatar" />
      <Line width="60%" height={19} /><Line width="90%" /><Line width="68%" /><Line width="40%" height={36} />
    </div>)}
  </div>;
}

function Heading() {
  return <div className="skeleton-heading"><Line width="28%" height={11} /><Line width="52%" height={32} /><Line width="75%" /></div>;
}

function CartContent({ checkout = false }: { checkout?: boolean }) {
  return <div className="cart-layout skeleton-cart">
    <div className="skeleton-panel">
      {Array.from({ length: checkout ? 5 : 3 }, (_, index) => <div className="skeleton-cart-row" key={index}>
        {!checkout && <div className="skeleton skeleton-cart-image" />}
        <div className="skeleton-cart-copy"><Line width="65%" height={16} /><Line width="90%" height={checkout ? 40 : 12} /></div>
      </div>)}
    </div>
    <div className="skeleton-panel"><Line width="60%" height={20} /><Line width="90%" /><Line width="80%" /><Line width="100%" height={42} /></div>
  </div>;
}

export function CartLoadingSkeleton({ checkout = false }: { checkout?: boolean }) {
  const { t } = useI18n();
  const label = t(checkout ? "Loading checkout" : "Loading shopping bag");
  return <div role="status" aria-label={label} aria-busy="true">
    <span className="visually-hidden">{label}</span>
    <div aria-hidden="true"><CartContent checkout={checkout} /></div>
  </div>;
}

export function LoadingSkeleton({ type }: { type: SkeletonPageType }) {
  const { t } = useI18n();
  const label = t(type === "product" ? "Loading product" : type === "vendor" || type === "vendors" ? "Loading vendors" : type === "cart" ? "Loading shopping bag" : type === "checkout" ? "Loading checkout" : "Loading page");
  return <main className="subpage skeleton-page" role="status" aria-busy="true" aria-label={label}>
    <span className="visually-hidden">{label}</span>
    <div aria-hidden="true">
      {type === "home" && <div className="skeleton skeleton-hero" />}
      {type === "vendor" && <div className="skeleton skeleton-avatar skeleton-store-avatar" />}
      {type !== "product" && <Heading />}
      {(type === "home" || type === "catalog") && <div className="skeleton-categories">{Array.from({ length: 6 }, (_, index) => <div className="skeleton skeleton-category" key={index} />)}</div>}
      {(type === "home" || type === "catalog" || type === "vendor") && <ProductCards />}
      {type === "home" && <VendorCards />}
      {type === "product" && <div className="cart-layout skeleton-detail">
        <div className="skeleton skeleton-detail-image" />
        <div className="skeleton-detail-copy"><Heading /><Line width="35%" height={24} /><Line width="90%" /><Line width="85%" /><Line width="72%" /><Line width="45%" height={48} /><div className="skeleton-vendor"><div className="skeleton skeleton-avatar" /><Line width="48%" /></div></div>
      </div>}
      {type === "vendors" && <VendorCards />}
      {type === "dashboard" && <><div className="portal-grid">{Array.from({ length: 3 }, (_, index) => <div className="skeleton-panel" key={index}><Line width="45%" /><Line width="70%" height={24} /><Line width="80%" /></div>)}</div><div className="skeleton-panel skeleton-dashboard"><Line width="45%" height={20} /><Line width="100%" height={48} /><Line width="100%" height={48} /><Line width="100%" height={48} /></div></>}
      {type === "form" && <div className="skeleton-panel skeleton-form"><Line width="42%" height={20} /><Line height={45} /><Line height={45} /><Line width="50%" height={45} /></div>}
      {(type === "cart" || type === "checkout") && <CartContent checkout={type === "checkout"} />}
    </div>
  </main>;
}
