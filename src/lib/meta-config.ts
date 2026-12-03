import { createHmac } from "node:crypto";
import { isSocialEncryptionConfigured } from "@/lib/social-crypto";

// Smallest permission set for connecting accounts and publishing. Connections and publishing health only depend on these.
export const requiredMetaScopes = [
  "pages_show_list",
  "pages_manage_posts",
  "pages_read_engagement",
  "instagram_basic",
  "instagram_content_publish"
] as const;

// Analytics-only permissions. They are requested at login but never required, so a connection made before analytics keeps publishing.
export const insightsMetaScopes = { FACEBOOK_PAGE: "read_insights", INSTAGRAM: "instagram_manage_insights" } as const;
export const requestedMetaScopes = [...requiredMetaScopes, ...Object.values(insightsMetaScopes)] as const;

export type MetaConfig = { appId: string; appSecret: string; graphVersion: string; redirectUri: string };

export function loadMetaConfig(env: Record<string, string | undefined> = process.env): MetaConfig | null {
  const appId = env.META_APP_ID?.trim();
  const appSecret = env.META_APP_SECRET?.trim();
  const siteUrl = env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, "");
  if (!appId || !appSecret || !siteUrl) return null;
  // Deliberately not defaulted: set it to the latest stable version shown in the Meta Developer Dashboard.
  const graphVersion = env.META_GRAPH_VERSION?.trim();
  if (!graphVersion) return null;
  if (!/^v\d+\.\d+$/.test(graphVersion)) throw new Error("META_GRAPH_VERSION must look like v26.0.");
  return { appId, appSecret, graphVersion, redirectUri: `${siteUrl}/api/admin/social/meta/callback` };
}

export function metaSetupStatus(env: Record<string, string | undefined> = process.env) {
  return {
    appId: Boolean(env.META_APP_ID?.trim()),
    appSecret: Boolean(env.META_APP_SECRET?.trim()),
    siteUrl: Boolean(env.NEXT_PUBLIC_SITE_URL?.trim()),
    encryptionKey: isSocialEncryptionConfigured(env),
    graphVersion: env.META_GRAPH_VERSION?.trim() || null,
    redirectUri: env.NEXT_PUBLIC_SITE_URL?.trim() ? `${env.NEXT_PUBLIC_SITE_URL.trim().replace(/\/+$/, "")}/api/admin/social/meta/callback` : null
  };
}

// Meta recommends proving server-side calls with an HMAC of the access token.
export function appSecretProof(accessToken: string, appSecret: string) {
  return createHmac("sha256", appSecret).update(accessToken).digest("hex");
}

export function missingScopes(granted: readonly string[]) {
  return requiredMetaScopes.filter((scope) => !granted.includes(scope));
}
