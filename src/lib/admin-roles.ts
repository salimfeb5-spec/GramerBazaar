// Two admin roles:
//   ADMIN     - Master Admin (owner account): full access.
//   SUB_ADMIN - Sub-Admin: same access as the Master Admin except Payout Management and Sub-Admin Management.
export const ADMIN_ROLES = ["ADMIN", "SUB_ADMIN"] as const;
export const MAX_SUB_ADMINS = 15;

/** Any admin (Master Admin or Sub-Admin). */
export function isAdminRole(role: string | null | undefined): boolean {
  return role === "ADMIN" || role === "SUB_ADMIN";
}

/** Master Admin only: Payout Management and Sub-Admin Management. */
export function isOwnerRole(role: string | null | undefined): boolean {
  return role === "ADMIN";
}
