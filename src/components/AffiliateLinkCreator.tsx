"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

type Option = { id: string; label: string };

export function AffiliateLinkCreator({ products, vendors }: { products: Option[]; vendors: Option[] }) {
  const router = useRouter();
  const [type, setType] = useState<"product" | "vendor">("product");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [createdPath, setCreatedPath] = useState("");
  const options = type === "product" ? products : vendors;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = String(new FormData(event.currentTarget).get("id") ?? "");
    setBusy(true);
    setError("");
    setCreatedPath("");
    try {
      const response = await fetch("/api/affiliate/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, id })
      });
      const body: unknown = await response.json();
      if (!response.ok || typeof body !== "object" || body === null || !("code" in body) || typeof body.code !== "string") {
        throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Could not create the link.");
      }
      setCreatedPath(`${window.location.origin}/r/${body.code}`);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the link.");
    } finally {
      setBusy(false);
    }
  }

  return <form className="form-card" onSubmit={submit}>
    <h2>Create a referral link</h2>
    <div className="form-field"><label htmlFor="affiliate-target-type">Link type</label>
      <select id="affiliate-target-type" value={type} onChange={(event) => setType(event.target.value === "vendor" ? "vendor" : "product")}>
        <option value="product">Product</option><option value="vendor">Shop</option>
      </select>
    </div>
    <div className="form-field"><label htmlFor="affiliate-target">Product or shop</label>
      <select key={type} id="affiliate-target" name="id" required defaultValue="">
        <option value="" disabled>Choose an eligible {type === "product" ? "product" : "shop"}</option>
        {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
    </div>
    <p>Showing up to 100 eligible products and shops.</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    {createdPath && <p role="status">Link: <a href={createdPath}>{createdPath}</a></p>}
    <button className="button-primary" disabled={busy || options.length === 0}>{busy ? "Creating…" : "Create link"}</button>
  </form>;
}
