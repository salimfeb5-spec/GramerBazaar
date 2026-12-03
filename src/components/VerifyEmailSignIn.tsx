"use client";

import Link from "next/link";
import { getSession, signIn } from "next-auth/react";
import { useEffect, useRef, useState } from "react";

export function VerifyEmailSignIn({ token }: { token: string }) {
  const started = useRef(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    async function verify() {
      try {
        const result = await signIn("email-verification", { token, redirect: false, redirectTo: "/account?verified=1" });
        if (!result?.ok || result.error) throw new Error("This link may be invalid or expired, or your account may need to sign in separately.");
        const session = await getSession();
        if (!session?.user?.id) throw new Error("Your email was verified, but sign-in could not be completed. Please sign in.");
        window.location.replace("/account?verified=1");
      } catch (caught) {
        console.error("Email verification sign-in failed.", caught);
        setError(caught instanceof Error ? caught.message : "We could not verify your email. Please try again.");
      }
    }
    void verify();
  }, [token]);

  return <main className="subpage" style={{ paddingTop: 32 }}>
    <div className="form-card">
      <h1>Verify your email</h1>
      {error
        ? <div role="alert" className="form-error">{error} <Link href="/verify-email">Request a new link</Link> or <Link href="/login">sign in</Link>.</div>
        : <p role="status">Verifying your email and signing you in…</p>}
    </div>
  </main>;
}
