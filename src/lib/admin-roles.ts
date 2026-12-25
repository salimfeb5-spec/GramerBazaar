// Two admin roles:
//   ADMIN     - Master Admin (owner account): full access.
//   SUB_ADMIN - Sub-Admin: same access as the Master Admin except the owner-only areas below.
//
// Owner-only (Master Admin) areas:
//   - Payout Management: vendor payouts, affiliate payouts, payout wallet reconciliation, payout settings
//   - Payment Settings: marketplace commission rate, payments health / provider configuration
//   - Admin account management: Sub-Admin Management, changing any admin account, granting admin access
//   - System ownership: first-admin setup (/admin/setup) and the Master Admin account itself
//   - Product removal: Delete (move to Trash), Bulk Delete, Restore from Trash, Delete Permanently.
//     Sub-Admins can add, edit, import and unpublish products (and republish an unpublished one).
export const ADMIN_ROLES = ["ADMIN", "SUB_ADMIN"] as const;
export const MAX_SUB_ADMINS = 15;

/** Any admin (Master Admin or Sub-Admin). */
export function isAdminRole(role: string | null | undefined): boolean {
  return role === "ADMIN" || role === "SUB_ADMIN";
}

/** Master Admin only: see the owner-only areas above. */
export function isOwnerRole(role: string | null | undefined): boolean {
  return role === "ADMIN";
}

/** Admin pages a Sub-Admin cannot open (hidden from the admin menu; the pages redirect to /admin). */
export const OWNER_ONLY_ADMIN_ROUTES: readonly string[] = ["/admin/payouts", "/admin/affiliate-payouts", "/admin/payments-health", "/admin/settings/sub-admins", "/admin/cod-settlements"];
