import { CartView } from "@/components/CartView";
import { isPaymentMethodEnabled, isStripeConfigured } from "@/lib/checkout-payment-config";

export default function CartPage() {
  return <CartView paypalEnabled={isPaymentMethodEnabled("PAYPAL")} cardEnabled={isStripeConfigured()} />;
}
