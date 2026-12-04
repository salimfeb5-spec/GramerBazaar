// Server-only: which social sign-in providers are configured. A provider is registered in
// src/lib/auth.ts only when both its client ID and secret are set; buttons for a provider that is not
// registered would bounce back to /login, so the forms only show configured providers.
export type SocialProviders = { google: boolean; facebook: boolean };

const both = (id: string | undefined, secret: string | undefined) => Boolean(id?.trim() && secret?.trim());

export function socialProviders(env: NodeJS.ProcessEnv = process.env): SocialProviders {
  return {
    google: both(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET),
    facebook: both(env.FACEBOOK_CLIENT_ID, env.FACEBOOK_CLIENT_SECRET)
  };
}

/** Missing environment variables per provider (names only, never values). */
export function missingSocialEnv(env: NodeJS.ProcessEnv = process.env) {
  const missing = (names: string[]) => names.filter((name) => !env[name]?.trim());
  return {
    google: missing(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]),
    facebook: missing(["FACEBOOK_CLIENT_ID", "FACEBOOK_CLIENT_SECRET"])
  };
}

/** Messages for the `error` query parameter Auth.js adds when a social sign-in fails. */
export const socialSignInErrors: Record<string, string> = {
  OAuthAccountNotLinked: "An account already uses this email, or this social account is linked elsewhere. Sign in to your existing account. To connect Facebook, visit your profile settings.",
  OAuthSignin: "Social sign-in could not be started. Please try again or use your email and password.",
  OAuthCallback: "Social sign-in could not be completed. Please try again or use your email and password.",
  OAuthCallbackError: "Social sign-in could not be completed. Please try again or use your email and password.",
  AccessDenied: "Sign-in was cancelled or this account is not allowed to sign in.",
  Configuration: "Social sign-in is not set up correctly yet. Please use your email and password.",
  Verification: "This sign-in link is no longer valid. Please sign in again."
};
