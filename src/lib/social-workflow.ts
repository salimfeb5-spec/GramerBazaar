import type { SocialPostStatus } from "@prisma/client";

// Allowed status changes.
export const postTransitions: Record<SocialPostStatus, SocialPostStatus[]> = {
  DRAFT: ["PENDING_APPROVAL", "CANCELLED"],
  PENDING_APPROVAL: ["APPROVED", "REJECTED", "CANCELLED"],
  APPROVED: ["PUBLISHING", "SCHEDULED", "CANCELLED", "DRAFT"],
  SCHEDULED: ["PUBLISHING", "APPROVED", "CANCELLED", "DRAFT"],
  PUBLISHING: ["PUBLISHED", "FAILED", "UNKNOWN"],
  FAILED: ["PUBLISHING", "DRAFT", "CANCELLED"],
  UNKNOWN: ["PUBLISHING", "CANCELLED"],
  REJECTED: [],
  PUBLISHED: [],
  CANCELLED: []
};

export const canTransition = (from: SocialPostStatus, to: SocialPostStatus) => postTransitions[from].includes(to);

export const publishableStatuses: SocialPostStatus[] = ["APPROVED", "SCHEDULED", "FAILED", "UNKNOWN"];
export const cancellableStatuses: SocialPostStatus[] = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SCHEDULED", "FAILED", "UNKNOWN"];

// Statuses that count as "this product is already out on this account".
export const liveStatuses: SocialPostStatus[] = ["PUBLISHING", "PUBLISHED", "UNKNOWN"];

export const staleReservationMs = 10 * 60 * 1000;
export const duplicateWindowMs = 24 * 60 * 60 * 1000;
