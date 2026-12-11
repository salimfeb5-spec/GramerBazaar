"use client";

import Image from "next/image";
import Link from "next/link";
import { FormEvent, useState, useSyncExternalStore, type ReactNode } from "react";
import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser";
import type { PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/types";
import { useRouter } from "next/navigation";
import { getSession, signIn } from "next-auth/react";
import { PasswordField } from "@/components/PasswordField";
import { AddressRegionFields } from "@/components/AddressRegionFields";
import { isAdminRole } from "@/lib/admin-roles";
import { useI18n } from "@/components/I18nProvider";
import type { SocialProviders } from "@/lib/social-auth";

class AuthFormError extends Error {}

const subscribeNothing = () => () => undefined;

const signInMessages: Record<string, string> = {
  "invalid-credentials": "Invalid email or password",
  "email-verification-required": "Email verification required",
  "account-suspended": "Account suspended",
  "vendor-pending-approval": "Account pending approval",
  "authentication-unavailable": "Sign-in is unavailable because the database is not configured. Please contact support."
};

const noSocial: SocialProviders = { google: false, facebook: false };

export function AuthForm({ mode, redirectTo = "/", accountType = "CUSTOMER", social = noSocial, aside }: { mode: "login" | "register"; redirectTo?: string; accountType?: "CUSTOMER" | "AFFILIATE"; social?: SocialProviders; /** Login page: Admin-managed video, shown left of the form (stacked above it on mobile). */ aside?: ReactNode }) {
  const { t } = useI18n();
  const router = useRouter();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmPasswordError, setConfirmPasswordError] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const isRegister = mode === "register";
  const [rememberMe, setRememberMe] = useState(true);
  const passkeySupported = useSyncExternalStore(subscribeNothing, () => browserSupportsWebAuthn(), () => false);

  async function goToAccount() {
    const session = await getSession();
    if (!session?.user) throw new AuthFormError("Sign-in could not be completed. Please try again.");
    const roleRedirect = isAdminRole(session.user.role)
      ? "/admin"
      : session.user.role === "VENDOR"
        ? "/vendor"
        : session.user.role === "AFFILIATE"
          ? "/affiliate"
          : "/account";
    router.push(redirectTo === "/" ? roleRedirect : redirectTo);
    router.refresh();
  }

  /** Face ID / Touch ID / fingerprint / Windows Hello sign-in (registered passkey). */
  async function passkeySignIn() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/passkey/options", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok || typeof body !== "object" || body === null || !("options" in body) || !("challengeId" in body)) {
        throw new AuthFormError(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Biometric sign-in is unavailable. Use your email and password.");
      }
      const assertion = await startAuthentication(body.options as PublicKeyCredentialRequestOptionsJSON);
      const result = await signIn("passkey", { challengeId: String(body.challengeId), response: JSON.stringify(assertion), rememberMe: String(rememberMe), redirect: false });
      if (result?.error) throw new AuthFormError(result.code && signInMessages[result.code] && result.code !== "invalid-credentials" ? signInMessages[result.code] : "Face ID / fingerprint was not recognized for an account. Sign in with your email and password, then enable it in Settings → Security.");
      await goToAccount();
    } catch (caught) {
      if (caught instanceof AuthFormError) setError(caught.message);
      else {
        const message = caught instanceof Error ? caught.message : "";
        setError(/NotAllowedError|cancel|timed out/i.test(message) ? "Biometric sign-in was cancelled. You can sign in with your email and password." : "Biometric sign-in could not be completed. Use your email and password.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    const form = event.currentTarget;
    const formData = new FormData(form);
    const email = String(formData.get("email")).trim().toLowerCase();
    const enteredPassword = String(formData.get("password"));
    if (isRegister && enteredPassword !== String(formData.get("confirmPassword"))) {
      setConfirmPasswordError(t("Passwords do not match."));
      setBusy(false);
      return;
    }
    setConfirmPasswordError("");
    try {
      if (isRegister) {
        const response = await fetch("/api/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: formData.get("name"), email, password: enteredPassword, confirmPassword: formData.get("confirmPassword"), callbackUrl: redirectTo, country: "BD", state: formData.get("state"), district: formData.get("district") || "", marketingEmailsEnabled: formData.has("marketingEmailsEnabled"), accountType })
        });
        const body: unknown = await response.json().catch(() => null);
        const flag = (key: string) => typeof body === "object" && body !== null && key in body && (body as Record<string, unknown>)[key] === true;
        // Only a 201 with created: true means the account was saved. Anything else is an error.
        if (!response.ok || !flag("created")) {
          const message = typeof body === "object" && body !== null && "error" in body ? String(body.error) : "We could not create your account.";
          throw new AuthFormError(message);
        }
        if (flag("autoVerified")) {
          // Email delivery is not configured: the account was verified on creation. Sign straight in.
          const result = await signIn("credentials", { email, password: enteredPassword, rememberMe: "true", redirect: false });
          if (result?.error) {
            router.push("/login?callbackUrl=" + encodeURIComponent(redirectTo));
            return;
          }
          await goToAccount();
          return;
        }
        if (flag("pendingApproval")) {
          setNotice("Your account was created. An administrator will approve it shortly; you can sign in after approval.");
          form.reset();
          setPassword(""); setConfirmPassword("");
          return;
        }
        const verificationEmailSent = flag("verificationEmailSent");
        const destination = verificationEmailSent ? "/verify-email?sent=1" : "/verify-email?sent=0";
        router.push(destination);
        router.refresh();
        return;
      }
      const result = await signIn("credentials", { email, password: enteredPassword, rememberMe: String(rememberMe), redirect: false });
      if (result?.error) {
        if (result.error !== "CredentialsSignin") {
          throw new AuthFormError("Sign-in could not be completed. Please try again.");
        }
        throw new AuthFormError(signInMessages[result.code ?? ""] ?? "Invalid email or password");
      }
      await goToAccount();
    } catch (caught) {
      if (caught instanceof AuthFormError) {
        setError(caught.message);
      } else {
        console.error("Authentication form request failed.", caught);
        setError(isRegister
          ? "We could not complete registration. Please try again."
          : "Sign-in could not be completed. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function socialSignIn(provider: "google" | "facebook") {
    setError("");
    if (!social[provider]) {
      setError(`${provider === "google" ? "Google" : "Facebook"} sign-in is not available yet. Please use your email and password.`);
      return;
    }
    try {
      await signIn(provider, { callbackUrl: redirectTo === "/" ? "/account" : redirectTo });
    } catch (caught) {
      console.error(`${provider} sign-in failed.`, caught);
      setError(`${provider === "google" ? "Google" : "Facebook"} sign-in could not be completed. Please try email and password.`);
    }
  }

  const card = <div className="form-card">
      <Image className="auth-logo" src="/assets/logo/gramerbazaar-logo-v2.png" alt="GramerBazaar — বাংলাদেশের বিশ্বস্ত অনলাইন বাজার" width={900} height={467} sizes="200px" priority />
      <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>{t("Your GramerBazaar account")}</span>
      <h1>{isRegister && accountType === "AFFILIATE" ? t("Create an affiliate account") : isRegister ? t("Join the GramerBazaar") : t("Welcome back")}</h1>
      <p className="subpage-lead">{isRegister && accountType === "AFFILIATE" ? t("Create affiliate links and track qualifying referrals. Approved earnings are paid through Stripe after you connect a payout account.") : isRegister ? t("Save your finds and keep track of every order.") : t("Sign in to your account.")}</p>
      <form onSubmit={submit}>
        {error && <div role="alert" className="form-error">{t(error)}</div>}
        {notice && <div role="status" className="notice">{t(notice)}</div>}
        {isRegister && <div className="form-field"><label htmlFor="name">{t("Your name")}</label><input id="name" name="name" required minLength={2} maxLength={80} autoComplete="name" /></div>}
        {isRegister && <AddressRegionFields lockCountry />}
        {isRegister && <label><input type="checkbox" name="marketingEmailsEnabled" defaultChecked />{" "}{t("Send me marketing emails. I can unsubscribe or change my preferences at any time.")}</label>}
        <div className="form-field"><label htmlFor="email">{t("Email address")}</label><input id="email" name="email" type="email" required autoComplete="email" /></div>
        <div className="form-field"><label htmlFor="password">{t("Password")}</label><PasswordField id="password" name="password" required minLength={isRegister ? 10 : 1} autoComplete={isRegister ? "new-password" : "current-password"} value={isRegister ? password : undefined} onChange={(event) => setPassword(event.currentTarget.value)} />{isRegister && <small style={{ color: "#758078" }}>{t("At least 10 characters, with uppercase, lowercase, and a number.")}</small>}</div>
        {isRegister && <div className="form-field"><label htmlFor="confirmPassword">{t("Confirm password")}</label><PasswordField id="confirmPassword" name="confirmPassword" required minLength={10} maxLength={128} autoComplete="new-password" value={confirmPassword} aria-invalid={Boolean(confirmPasswordError)} aria-describedby={confirmPasswordError ? "confirm-password-error" : undefined} onChange={(event) => { setConfirmPassword(event.currentTarget.value); setConfirmPasswordError(""); }} />{confirmPasswordError && <span id="confirm-password-error" className="field-error-message" role="alert">{confirmPasswordError}</span>}</div>}
        {!isRegister && <label style={{ display: "flex", gap: 8, alignItems: "center", margin: "4px 0 12px" }}>
          <input type="checkbox" name="rememberMe" checked={rememberMe} onChange={(event) => setRememberMe(event.target.checked)} />{" "}{t("Remember me")}<small style={{ color: "#758078" }}>{t("(stay signed in for 30 days on this device)")}</small>
        </label>}
        <button className="button-primary" style={{ width: "100%" }} disabled={busy}>{busy ? t("One moment…") : isRegister ? t("Create your account") : t("Sign in")}</button>
      </form>
      {!isRegister && passkeySupported && <button type="button" className="button-outline" style={{ width: "100%", marginTop: 10 }} disabled={busy} onClick={() => void passkeySignIn()}>{t("Sign in with Face ID / Fingerprint")}</button>}
      {!(isRegister && accountType === "AFFILIATE") && (social.google || social.facebook) && <>
        <div className="divider">{t("or continue with")}</div>
        <div className="social-buttons">
          {social.google && <button type="button" disabled={busy} onClick={() => void socialSignIn("google")}>{t("Continue with Google")}</button>}
          {social.facebook && <button type="button" disabled={busy} onClick={() => void socialSignIn("facebook")}>{t("Continue with Facebook")}</button>}
        </div>
      </>}
      <p style={{ textAlign: "center", fontSize: 11, color: "#758078", margin: "18px 0 0" }}>
        {isRegister ? t("Already have an account? ") : t("New to the Bazaar? ")}
        <Link style={{ color: "var(--primary-dark)", fontWeight: 700 }} href={isRegister ? "/login" : "/register"}>{isRegister ? t("Sign in") : t("Create an account")}</Link>
      </p>
      {!isRegister && <p style={{ textAlign: "center", fontSize: 11, margin: "10px 0 0" }}><Link style={{ color: "var(--primary-dark)", fontWeight: 700 }} href="/forgot-password">{t("Forgot password?")}</Link> · <Link style={{ color: "var(--primary-dark)", fontWeight: 700 }} href="/verify-email">{t("Resend verification")}</Link></p>}
    </div>;
  // With a video: two columns (video left, form right); without: the form stays centred as before.
  if (aside) return <main className="subpage auth-split" style={{ paddingTop: 32 }}>
    <section className="auth-split-media">{aside}</section>
    <div className="auth-split-form">{card}</div>
  </main>;
  return <main className="subpage" style={{ paddingTop: 32 }}>{card}</main>;
}
