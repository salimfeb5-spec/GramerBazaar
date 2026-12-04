import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { guardCjAdmin } from "@/lib/cj/admin-guard";
import { cjLog } from "@/lib/cj/log";
import { isValidMarkupPercent, MAX_CJ_MARKUP_PERCENT } from "@/lib/cj/pricing";
import { cjDisabledByEnv } from "@/lib/cj/service";
import { isValidExchangeRate, MAX_USD_TO_BDT, MIN_USD_TO_BDT } from "@/lib/cj/bd-delivery";

const schema = z.object({
  enabled: z.boolean().optional(),
  markupPercent: z.number().refine(isValidMarkupPercent, `Markup must be between 0% and ${MAX_CJ_MARKUP_PERCENT}% (up to 2 decimals).`).optional(),
  allowNonUsWarehouses: z.boolean().optional(),
  autoApproveAndPay: z.boolean().optional(),
  /** Taka per 1 USD for prices and delivery fees (applies to new imports and the next price sync). */
  usdToBdtRate: z.number().refine(isValidExchangeRate, `Exchange rate must be between ${MIN_USD_TO_BDT} and ${MAX_USD_TO_BDT} Taka per USD (up to 4 decimals).`).optional(),
  processingDaysMin: z.number().int().min(0).max(30).optional(),
  processingDaysMax: z.number().int().min(0).max(30).optional()
}).strict().refine((data) => data.processingDaysMin === undefined || data.processingDaysMax === undefined || data.processingDaysMin <= data.processingDaysMax, "Minimum processing days cannot be more than the maximum.");

export async function PATCH(request: Request) {
  const guard = await guardCjAdmin(request, "settings");
  if ("response" in guard) return guard.response;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check the CJ settings." }, { status: 400 });
  const data = parsed.data;
  // Phase 1 business rule: no money is ever sent to CJ without an admin click.
  if (data.autoApproveAndPay === true) return NextResponse.json({ error: "Auto Approve & Auto Pay is locked OFF in Phase 1. Every CJ order must be approved and paid by an admin." }, { status: 400 });
  // Phase 1 business rule: USA warehouses only.
  if (data.allowNonUsWarehouses === true) return NextResponse.json({ error: "Non-USA warehouses are locked OFF in Phase 1 (USA warehouses only)." }, { status: 400 });
  const current = await prisma.cjConnection.findUnique({ where: { id: "default" }, select: { status: true, enabled: true, markupPercent: true, usdToBdtRate: true } });
  if (data.enabled === true) {
    if (cjDisabledByEnv()) return NextResponse.json({ error: "CJ is disabled on the server (CJ_INTEGRATION_ENABLED=false)." }, { status: 400 });
    if (current?.status !== "CONNECTED") return NextResponse.json({ error: "Connect CJ and pass Test Connection before enabling the module." }, { status: 400 });
  }
  const saved = await prisma.cjConnection.upsert({
    where: { id: "default" },
    create: { id: "default", ...data },
    update: data,
    select: { enabled: true, markupPercent: true, allowNonUsWarehouses: true, autoApproveAndPay: true, usdToBdtRate: true, processingDaysMin: true, processingDaysMax: true }
  });
  const changes: string[] = [];
  if (data.enabled !== undefined && data.enabled !== current?.enabled) changes.push(`module ${data.enabled ? "ENABLED" : "DISABLED"}`);
  if (data.markupPercent !== undefined && data.markupPercent !== Number(current?.markupPercent ?? 40)) changes.push(`markup ${Number(current?.markupPercent ?? 40)}% → ${data.markupPercent}%`);
  if (data.usdToBdtRate !== undefined && data.usdToBdtRate !== Number(current?.usdToBdtRate ?? 122)) changes.push(`exchange rate ৳${Number(current?.usdToBdtRate ?? 122)} → ৳${data.usdToBdtRate} per USD`);
  if (data.processingDaysMin !== undefined || data.processingDaysMax !== undefined) changes.push(`processing time ${saved.processingDaysMin}–${saved.processingDaysMax} days`);
  if (changes.length) await cjLog("SETTINGS", "INFO", `Settings changed: ${changes.join(", ")}.`, { actorId: guard.session.user.id });
  return NextResponse.json({ settings: { ...saved, markupPercent: Number(saved.markupPercent), usdToBdtRate: Number(saved.usdToBdtRate) } });
}
