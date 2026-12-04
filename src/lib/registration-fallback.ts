// What happens to a new email/password account when email delivery (SMTP) is not configured,
// so no verification email can be sent:
//   "auto"  (default) - the account is verified on creation and the user is signed straight in.
//   "admin"           - the account is saved unverified; an admin approves it from Admin → Users.
// Set REGISTRATION_EMAIL_FALLBACK=admin in Vercel to require admin approval instead.
// When SMTP is configured, the normal verification email is always used.
export type RegistrationFallback = "auto" | "admin";

export function registrationFallback(env: NodeJS.ProcessEnv = process.env): RegistrationFallback {
  return env.REGISTRATION_EMAIL_FALLBACK?.trim().toLowerCase() === "admin" ? "admin" : "auto";
}
