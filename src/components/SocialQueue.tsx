"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";
import { useI18n } from "@/components/I18nProvider";

export type QueuePost = {
  id: string; caption: string; status: string; mediaUrls: string[]; updatedAt: string; publishedAt: string | null;
  externalPostId: string | null; permalink: string | null; attempts: number; lastError: string | null;
  scheduledAt: string | null; nextAttemptAt: string | null;
  account: { name: string; platform: "FACEBOOK_PAGE" | "INSTAGRAM" | "X" };
  createdBy: { name: string | null; email: string | null };
};
type AuditEvent = { id: string; type: string; fromStatus: string | null; toStatus: string | null; detail: string | null; createdAt: string };

const platformLabel = { FACEBOOK_PAGE: "Facebook", INSTAGRAM: "Instagram", X: "X" } as const;
const statusLabel: Record<string, string> = {
  PENDING_APPROVAL: "Pending approval", APPROVED: "Approved", SCHEDULED: "Scheduled", PUBLISHING: "Publishing", PUBLISHED: "Published",
  FAILED: "Failed", UNKNOWN: "Needs check", REJECTED: "Rejected", CANCELLED: "Cancelled"
};
const cancellable = new Set(["PENDING_APPROVAL", "APPROVED", "SCHEDULED", "FAILED", "UNKNOWN"]);

export function SocialQueue({ posts }: { posts: QueuePost[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [events, setEvents] = useState<Record<string, AuditEvent[]>>({});
  const [times, setTimes] = useState<Record<string, string>>({});

  function schedule(postId: string) {
    const value = times[postId];
    if (!value) { setError(t("Pick a date and time first.")); return; }
    void act(postId, { action: "schedule", scheduledAt: new Date(value).toISOString() });
  }

  async function act(postId: string, body: Record<string, unknown>) {
    setBusy(postId); setMessage(""); setError("");
    try {
      const response = await fetch(`/api/admin/social/posts/${postId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json().catch(() => ({})) as { error?: string; status?: string };
      if (!response.ok) setError(data.error ?? "The request failed.");
      else setMessage(`Post is now ${statusLabel[data.status ?? ""] ?? data.status}.`);
      router.refresh();
    } catch {
      setError(t("The request failed."));
    } finally { setBusy(""); }
  }

  async function toggleHistory(postId: string) {
    if (events[postId]) { setEvents(({ [postId]: _removed, ...rest }) => rest); return; }
    const response = await fetch(`/api/admin/social/posts/${postId}`);
    const data = await response.json().catch(() => ({ events: [] })) as { events: AuditEvent[] };
    setEvents((current) => ({ ...current, [postId]: data.events }));
  }

  return <section className="form-card">
    <h2>{t("Approval and publishing queue")}</h2>
    {posts.length === 0 && <p>{t("Nothing in the queue. Submit a draft for approval first.")}</p>}
    {posts.map((post) => <div key={post.id} style={{ borderTop: "1px solid #ddd", padding: "12px 0" }}>
      <strong>{t(platformLabel[post.account.platform])} · {post.account.name}</strong> · {statusLabel[post.status] ?? post.status}
      {post.attempts > 0 && <> · {t.num(post.attempts)}{" "}{t("attempt")}{post.attempts === 1 ? "" : "s"}</>}
      <p style={{ whiteSpace: "pre-wrap" }}>{post.caption}</p>
      {post.scheduledAt && post.status === "SCHEDULED" && <p>{t("Scheduled for")}{" "}{t.date((new Date(post.scheduledAt)), { timeZone: MARKET_TIMEZONE })}</p>}
      {post.nextAttemptAt && post.status === "FAILED" && <p>{t("Automatic retry after")}{" "}{t.date((new Date(post.nextAttemptAt)), { timeZone: MARKET_TIMEZONE })}</p>}
      {post.lastError && <p role="alert" className="notice">{post.lastError}</p>}
      {post.status === "UNKNOWN" && <p className="notice">{t("Meta did not confirm this post. Check the account before retrying; retrying can post twice.")}</p>}
      {post.permalink && <p><a href={post.permalink} target="_blank" rel="noreferrer">{t("View on")}{" "}{t(platformLabel[post.account.platform])}</a></p>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {post.status === "PENDING_APPROVAL" && <>
          <button className="button" disabled={Boolean(busy)} onClick={() => void act(post.id, { action: "approve" })}>{t("Approve")}</button>
          <button className="button-outline" disabled={Boolean(busy)} onClick={() => { const reason = window.prompt("Reason for rejecting this post"); if (reason?.trim()) void act(post.id, { action: "reject", reason }); }}>{t("Reject")}</button>
        </>}
        {(post.status === "APPROVED" || post.status === "SCHEDULED") && <button className="button" disabled={Boolean(busy)} onClick={() => { if (window.confirm(t("Publish this post now?"))) void act(post.id, { action: "publish" }); }}>{t("Publish now")}</button>}
        {(post.status === "APPROVED" || post.status === "SCHEDULED") && <>
          <input type="datetime-local" aria-label={t("Schedule time")} value={times[post.id] ?? ""} onChange={(event) => setTimes((current) => ({ ...current, [post.id]: event.target.value }))} />
          <button className="button-outline" disabled={Boolean(busy)} onClick={() => schedule(post.id)}>{post.status === "SCHEDULED" ? t("Reschedule") : t("Schedule")}</button>
        </>}
        {post.status === "SCHEDULED" && <button className="button-outline" disabled={Boolean(busy)} onClick={() => void act(post.id, { action: "unschedule" })}>{t("Unschedule")}</button>}
        {post.status === "FAILED" && <button className="button" disabled={Boolean(busy)} onClick={() => void act(post.id, { action: "retry" })}>{t("Retry")}</button>}
        {post.status === "UNKNOWN" && <button className="button-outline" disabled={Boolean(busy)} onClick={() => { if (window.confirm(t("Confirm this post is NOT on the account, then retry?"))) void act(post.id, { action: "retry", confirmNotPosted: true }); }}>{t("Not posted, retry")}</button>}
        {cancellable.has(post.status) && <button className="button-outline" disabled={Boolean(busy)} onClick={() => { if (window.confirm(t("Cancel this post?"))) void act(post.id, { action: "cancel" }); }}>{t("Cancel")}</button>}
        <button className="button-outline" onClick={() => void toggleHistory(post.id)}>{events[post.id] ? t("Hide history") : t("History")}</button>
      </div>
      {events[post.id] && <ul>{events[post.id].map((event) => <li key={event.id}>
        {t.date((new Date(event.createdAt)), { timeZone: MARKET_TIMEZONE })} · {t.status(event.type)}{event.toStatus ? ` → ${event.toStatus}` : ""}{event.detail ? ` · ${event.detail}` : ""}
      </li>)}</ul>}
    </div>)}
    {message && <p role="status">{t(message)}</p>}
    {error && <p role="alert" className="notice">{t(error)}</p>}
  </section>;
}
