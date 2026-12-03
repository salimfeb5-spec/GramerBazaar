import { after } from "next/server";

/** Runs work after the response is sent (Vercel keeps the function alive for it); errors are logged, never thrown. */
export function runAfterResponse(run: () => Promise<unknown>) {
  const safe = () => run().catch((error: unknown) => console.error("Background task failed.", error instanceof Error ? error.message : "unexpected error"));
  try {
    after(safe);
  } catch {
    void safe();
  }
}
