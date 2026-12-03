import { NextResponse } from "next/server";
import { decryptCjSecret } from "@/lib/cj/crypto";
import { cjLog } from "@/lib/cj/log";
import { kickCjWorker } from "@/lib/cj/runtime";
import { cjDisabledByEnv } from "@/lib/cj/service";
import { handleCjWebhook } from "@/lib/cj/webhook";
import { prisma } from "@/lib/prisma";

export const maxDuration = 30;

/**
 * Public CJ webhook endpoint (machine-to-machine; never linked from the storefront).
 * Verifies CJ's signature, de-duplicates, queues jobs and answers 200 fast (CJ needs < 3 s).
 * Processing runs after the response.
 */
export async function POST(request: Request) {
  if (cjDisabledByEnv()) return NextResponse.json({ ok: true, disabled: true });
  const rawBody = await request.text();
  try {
    const row = await prisma.cjConnection.findUnique({ where: { id: "default" }, select: { openIdEnc: true, emergencyStop: true } });
    const openId = row?.openIdEnc ? decryptCjSecret(row.openIdEnc, "openId") : null;
    const outcome = await handleCjWebhook({ db: prisma, openId }, rawBody, request.headers.get("sign"));
    if (outcome.jobs && !row?.emergencyStop) kickCjWorker(["SYNC_ORDER", "SYNC_OPEN_ORDERS", "SYNC_PRODUCT", "CREATE_ORDER"]);
    return NextResponse.json(outcome.body, { status: outcome.status });
  } catch (error) {
    await cjLog("WEBHOOK", "ERROR", `CJ webhook processing failed: ${error instanceof Error ? error.message : "error"}. The scheduled sync reconciles.`);
    // 200 anyway: CJ never retries, and repeated non-200s auto-close the subscription. The cron reconciles.
    return NextResponse.json({ ok: true, deferred: true });
  }
}
