import { AuthForm } from "@/components/AuthForm";
import { AuthPageExtras } from "@/components/AuthPageExtras";
import { getT } from "@/lib/i18n/server";
import { socialProviders, socialSignInErrors } from "@/lib/social-auth";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ callbackUrl?: string; error?: string; registered?: string }> }) {
  const t = await getT();
  const { callbackUrl, error, registered } = await searchParams;
  const redirectTo = callbackUrl?.startsWith("/") && !callbackUrl.startsWith("//") && !callbackUrl.includes("\\") ? callbackUrl : "/";
  const errorMessage = error ? socialSignInErrors[error] ?? socialSignInErrors.OAuthCallback : null;
  return <>
    {errorMessage && <div className="subpage"><p className="form-error" role="alert">{t(errorMessage)}</p></div>}
    {registered === "1" && <div className="subpage"><p className="notice" role="status">{t("Your account was created, but we could not send a verification email. You must verify your email before signing in. Please request a verification email later or contact support.")}</p></div>}
    <AuthForm mode="login" redirectTo={redirectTo} social={socialProviders()} />
    <AuthPageExtras />
  </>;
}
