import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { CheckoutForm } from "@/components/CheckoutForm";
import { getPayPalPublicConfig } from "@/lib/paypal";
import { enabledPaymentMethods } from "@/lib/checkout-payment-config";
import { MARKET_COUNTRY } from "@/lib/market";

export default async function CheckoutPage({ searchParams }: { searchParams: Promise<{ cancelled?: string }> }) {
  const { cancelled } = await searchParams;
  const session = await auth();
  const account = session?.user?.id && session.user.role === "CUSTOMER"
    ? await prisma.user.findUnique({
      where: { id: session.user.id },
      select: {
        name: true,
        firstName: true,
        lastName: true,
        phone: true,
        addresses: {
          where: { isDefault: true },
          select: { recipientName: true, phone: true, addressLine: true, addressLine2: true, city: true, state: true, district: true, postalCode: true, country: true },
          take: 1
        }
      }
    })
    : null;
  const address = account?.addresses[0];
  const accountName = [account?.firstName, account?.lastName].filter(Boolean).join(" ") || account?.name || "";
  const initialAddress = {
    recipientName: address?.recipientName || accountName,
    phone: address?.phone || account?.phone || "",
    addressLine: address?.addressLine ?? "",
    addressLine2: address?.addressLine2 ?? "",
    city: address?.city ?? "",
    state: address?.state ?? "",
    district: address?.district ?? "",
    postalCode: address?.postalCode ?? "",
    country: address?.country ?? MARKET_COUNTRY
  };
  return <CheckoutForm paymentCancelled={cancelled === "1"} initialAddress={initialAddress} paypal={getPayPalPublicConfig()} enabledMethods={enabledPaymentMethods()} />;
}
