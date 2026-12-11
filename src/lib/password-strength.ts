/**
 * Password strength rules for Admin / Sub-Admin password changes (stricter than customer accounts).
 * At least 12 characters with lower-case, upper-case, a number and a symbol; not the email or name.
 */
export const ADMIN_PASSWORD_MIN = 12;

export type PasswordCheck = { id: "length" | "lower" | "upper" | "number" | "symbol"; label: string; ok: boolean };

export function passwordChecks(password: string): PasswordCheck[] {
  return [
    { id: "length", label: `At least ${ADMIN_PASSWORD_MIN} characters`, ok: password.length >= ADMIN_PASSWORD_MIN },
    { id: "lower", label: "A lower-case letter", ok: /[a-z]/.test(password) },
    { id: "upper", label: "An upper-case letter", ok: /[A-Z]/.test(password) },
    { id: "number", label: "A number", ok: /[0-9]/.test(password) },
    { id: "symbol", label: "A symbol (for example ! @ # $)", ok: /[^A-Za-z0-9]/.test(password) }
  ];
}

/** Null when acceptable, otherwise the reason. */
export function adminPasswordProblem(password: string, context: { email?: string | null; name?: string | null } = {}) {
  if (password.length > 128) return "Use at most 128 characters.";
  if (passwordChecks(password).some((check) => !check.ok)) return `Use at least ${ADMIN_PASSWORD_MIN} characters with upper- and lower-case letters, a number and a symbol.`;
  const lower = password.toLowerCase();
  const local = context.email?.split("@")[0]?.toLowerCase();
  if ((local && local.length >= 4 && lower.includes(local)) || (context.name && context.name.trim().length >= 4 && lower.includes(context.name.trim().toLowerCase()))) {
    return "Don't use your name or email address in the password.";
  }
  return null;
}
