"use client";

import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";

type Tone = "ok" | "bad" | "warn" | "info";

/** Admin success / error / warning / info message (styles: .dbz-alert). */
export function Alert({ tone, children }: { tone: Tone; children: ReactNode }) {
  const Icon = tone === "ok" ? CheckCircle2 : tone === "bad" ? XCircle : tone === "warn" ? AlertTriangle : Info;
  return <div className={`dbz-alert ${tone}`} role={tone === "bad" ? "alert" : "status"}><Icon size={18} aria-hidden /><div>{children}</div></div>;
}
