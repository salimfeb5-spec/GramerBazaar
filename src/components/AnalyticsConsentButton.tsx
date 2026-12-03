"use client";

export function AnalyticsConsentButton() {
  return <button type="button" className="button-outline" onClick={() => window.dispatchEvent(new Event("gramerbazaar-analytics-settings"))}>Manage analytics consent</button>;
}
