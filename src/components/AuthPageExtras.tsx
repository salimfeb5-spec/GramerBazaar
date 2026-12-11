import { BadgeCheck, CircleDollarSign, Home, PackageOpen, ShoppingCart, Truck } from "lucide-react";
import { getT } from "@/lib/i18n/server";
import { getHomeVideo } from "@/lib/home-settings";
import { YouTubeFacade } from "@/components/YouTubeFacade";

const STEPS = [
  { icon: ShoppingCart, title: "Customer places order", text: "Choose products and order online in a few taps." },
  { icon: BadgeCheck, title: "GramerBazaar confirms order", text: "We check the order and confirm it with you." },
  { icon: PackageOpen, title: "Supplier prepares product", text: "The store packs your item carefully." },
  { icon: Truck, title: "Product shipped", text: "A courier picks it up and brings it to your area." },
  { icon: Home, title: "Customer receives delivery", text: "Delivered to your door anywhere in Bangladesh." },
  { icon: CircleDollarSign, title: "Cash on Delivery / Payment completed", text: "Pay cash on delivery, or the payment is already done online." }
] as const;

/** Below the login / register form: how shopping and delivery works, then (register page) the admin-managed YouTube video. The login page shows the video beside the form instead. */
export async function AuthPageExtras({ showVideo = true }: { showVideo?: boolean } = {}) {
  const [t, video] = await Promise.all([getT(), getHomeVideo()]);
  return <div className="auth-extras">
    <section className="how-it-works" aria-labelledby="how-it-works-title">
      <div className="how-it-works-head">
        <span className="eyebrow">{t("Simple and safe")}</span>
        <h2 id="how-it-works-title">{t("How Shopping & Delivery Works")}</h2>
      </div>
      <ol className="how-it-works-steps">
        {STEPS.map((step, index) => {
          const Icon = step.icon;
          return <li key={step.title} className="how-it-works-step">
            <span className="how-it-works-icon" aria-hidden="true"><Icon size={26} strokeWidth={1.8} /></span>
            <span className="how-it-works-number" aria-hidden="true">{t.digits(String(index + 1))}</span>
            <h3>{t(step.title)}</h3>
            <p>{t(step.text)}</p>
          </li>;
        })}
      </ol>
    </section>
    {showVideo && video.visible && video.id ? <section className="auth-video" aria-labelledby="auth-video-title">
      <h2 id="auth-video-title">{t("Watch: shopping on GramerBazaar")}</h2>
      <div className="auth-video-frame">
        <YouTubeFacade videoId={video.id!} title={t("GramerBazaar video")} playLabel={t("Play video")} />
      </div>
    </section> : null}
  </div>;
}
