type AuthEnvironment = Record<string, string | undefined>;

function describeUrl(value: string | undefined) {
  if (!value) return "not set";
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return "invalid";
    return url.origin;
  } catch {
    return "invalid";
  }
}

function credentialState(value: string | undefined) {
  if (value === undefined) return "not set";
  if (value.length === 0) return "empty";
  if (!value.trim()) return "whitespace only";
  return "present";
}

export function authEnvironmentDiagnostics(env: AuthEnvironment) {
  return {
    nextAuthUrl: describeUrl(env.NEXTAUTH_URL),
    authUrl: describeUrl(env.AUTH_URL),
    googleClientIdExists: Boolean(env.GOOGLE_CLIENT_ID?.trim()),
    googleClientSecretExists: Boolean(env.GOOGLE_CLIENT_SECRET?.trim()),
    googleClientIdState: credentialState(env.GOOGLE_CLIENT_ID),
    googleClientSecretState: credentialState(env.GOOGLE_CLIENT_SECRET)
  };
}

let lastDiagnostics = "";

export function logAuthEnvironmentDiagnostics(env: AuthEnvironment) {
  const diagnostics = authEnvironmentDiagnostics(env);
  const serialized = JSON.stringify(diagnostics);
  if (serialized === lastDiagnostics) return;
  lastDiagnostics = serialized;
  // Only problems are logged (no routine diagnostics output in production logs).
  if (diagnostics.authUrl === "invalid" || diagnostics.nextAuthUrl === "invalid") {
    console.error("Auth configuration contains an invalid AUTH_URL or NEXTAUTH_URL.");
  }
  if (diagnostics.authUrl !== "not set" && diagnostics.nextAuthUrl !== "not set" &&
      diagnostics.authUrl !== "invalid" && diagnostics.nextAuthUrl !== "invalid" &&
      diagnostics.authUrl !== diagnostics.nextAuthUrl) {
    console.warn("AUTH_URL and NEXTAUTH_URL use different origins; Auth.js gives AUTH_URL precedence.");
  }
  if (diagnostics.googleClientIdExists !== diagnostics.googleClientSecretExists) {
    console.error("Google sign-in requires both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.");
  } else if (!diagnostics.googleClientIdExists) {
    console.warn("Google sign-in is unavailable: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not configured.");
  }
}
