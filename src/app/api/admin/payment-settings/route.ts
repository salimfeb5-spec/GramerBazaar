import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { GATEWAY_MODES, MERCHANT_STATUSES, PaymentSettingsError, updatePaymentGatewaySettings } from "@/lib/payment-settings";
import { guardPaymentAdmin } from "@/lib/payment-admin-guard";

const schema = z.object({
  bkashEnabled: z.boolean().optional(),
  bkashMode: z.enum(GATEWAY_MODES).optional(),
  bkashMerchantNumber: z.string().max(20).nullable().optional(),
  bkashMerchantStatus: z.enum(MERCHANT_STATUSES).optional(),
  sslcommerzEnabled: z.boolean().optional(),
  sslcommerzMode: z.enum(GATEWAY_MODES).optional(),
  sslcommerzMerchantStatus: z.enum(MERCHANT_STATUSES).optional()
}).strict();

/** Master Admin only. No credentials are accepted here: they belong in Vercel environment variables. */
export async function POST(request: Request) {
  const guard = await guardPaymentAdmin(request, "payment-settings", { masterOnly: true });
  if ("response" in guard) return guard.response;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid request. Credentials cannot be saved here." }, { status: 400 });
  try {
    const settings = await updatePaymentGatewaySettings(prisma, { ...parsed.data, bkashMerchantNumber: parsed.data.bkashMerchantNumber === "" ? null : parsed.data.bkashMerchantNumber }, guard.actor.id);
    return NextResponse.json({ ok: true, settings: { bkashEnabled: settings.bkashEnabled, sslcommerzEnabled: settings.sslcommerzEnabled } });
  } catch (error) {
    if (error instanceof PaymentSettingsError) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ error: "Could not save the payment settings." }, { status: 500 });
  }
}
