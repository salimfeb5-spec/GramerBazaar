"use client";

import { signIn } from "next-auth/react";
import { useState } from "react";

export function FacebookAccountLink({ linked, enabled, returnTo }: { linked: boolean; enabled: boolean; returnTo: string }) {
  const [error, setError] = useState("");

  async function connect() {
    setError("");
    try {
      await signIn("facebook", { callbackUrl: returnTo });
    } catch (caught) {
      console.error("Facebook account linking failed.", caught);
      setError("Facebook could not be connected. Please try again.");
    }
  }

  return <section className="portal-card" style={{ marginTop: 24 }}>
    <h2>Facebook sign-in</h2>
    {linked ? <p>Facebook is connected to this account.</p> : enabled
      ? <><p>Connect Facebook while signed in to use it with this account.</p><button className="button-outline" type="button" onClick={connect}>Connect Facebook</button></>
      : <p>Facebook sign-in is currently unavailable.</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>;
}
