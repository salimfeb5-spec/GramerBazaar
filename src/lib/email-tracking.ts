import { prisma } from "@/lib/prisma";

/**
 * Open / click tracking for vendor engagement (ve_…) and review request (rr_…) emails.
 * Opens come from a 1×1 image (some mail apps preload images, so opens are approximate) or from
 * Resend webhooks; clicks come from /api/email/click/<id> or Resend. Only the first time is stored.
 */
export const trackingIdPattern = /^(ve|rr)_[A-Za-z0-9_-]{16,40}$/;

export async function recordEmailOpen(trackingId: string, at = new Date()) {
  if (!trackingIdPattern.test(trackingId)) return;
  if (trackingId.startsWith("ve_")) await prisma.vendorEngagementEmail.updateMany({ where: { trackingId, openedAt: null }, data: { openedAt: at } });
  else await prisma.reviewRequest.updateMany({ where: { trackingId, openedAt: null }, data: { openedAt: at } });
}

/** Returns where the click should go, or null for an unknown id. */
export async function recordEmailClick(trackingId: string, at = new Date()): Promise<string | null> {
  if (!trackingIdPattern.test(trackingId)) return null;
  if (trackingId.startsWith("ve_")) {
    const email = await prisma.vendorEngagementEmail.findUnique({ where: { trackingId }, select: { id: true, openedAt: true, clickedAt: true } });
    if (!email) return null;
    if (!email.clickedAt) await prisma.vendorEngagementEmail.update({ where: { id: email.id }, data: { clickedAt: at, openedAt: email.openedAt ?? at } });
    return "/vendor";
  }
  return null;
}

export async function recordTrackedEmailEvent(trackingId: string, type: string, at: Date) {
  if (type === "email.opened") await recordEmailOpen(trackingId, at);
  else if (type === "email.clicked") {
    if (trackingId.startsWith("ve_")) await recordEmailClick(trackingId, at);
    else if (trackingIdPattern.test(trackingId)) await prisma.reviewRequest.updateMany({ where: { trackingId, clickedAt: null }, data: { clickedAt: at } });
  }
}
