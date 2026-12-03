"use client";

import { useEffect } from "react";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("Page could not be loaded.", error);
  }, [error]);

  return <main className="subpage">
    <div className="empty-state" role="alert">
      <h1>We couldn&apos;t load this page.</h1>
      <p>Check your connection and try again. If the problem continues, please try later.</p>
      <button className="button-primary" type="button" onClick={reset}>Try again</button>
    </div>
  </main>;
}
