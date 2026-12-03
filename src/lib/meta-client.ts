import { appSecretProof, requestedMetaScopes, type MetaConfig } from "@/lib/meta-config";

export type Fetcher = typeof fetch;

export class MetaApiError extends Error {
  // `ambiguous` means the request may have reached Meta (timeout, dropped connection, 5xx), so a write may or may not have happened.
  constructor(message: string, readonly status: number, readonly code?: number, readonly subcode?: number, readonly ambiguous = false) {
    super(message);
    this.name = "MetaApiError";
  }
  // Codes 190 (invalid or expired token) and 10/200-299 (permission removed) mean the connection needs to be reconnected.
  get requiresReconnect() {
    return this.code === 190 || this.code === 10 || (this.code !== undefined && this.code >= 200 && this.code <= 299);
  }
}

export type MetaPage = {
  id: string;
  name: string;
  accessToken: string;
  tasks: string[];
  instagram: { id: string; username: string | null } | null;
};

export type TokenInfo = { isValid: boolean; expiresAt: Date | null; scopes: string[]; userId: string | null };

type Json = Record<string, unknown>;
const asRecord = (value: unknown): Json => (typeof value === "object" && value !== null ? value as Json : {});
const asString = (value: unknown) => (typeof value === "string" ? value : undefined);

export type PostInsights = {
  impressions?: number; reach?: number; likes?: number; comments?: number; shares?: number; saves?: number; clicks?: number;
  // Metrics Meta would not return for this post; kept so "not available" is never shown as zero.
  unavailable: string[];
};
type MetricKey = Exclude<keyof PostInsights, "unavailable">;

// Meta retired the old impression metrics in late 2025; media views are the replacement. Names are kept here so they are easy to adjust per Graph API version.
const facebookInsightMetrics: Record<string, MetricKey> = { post_media_view: "impressions", post_total_media_view_unique: "reach", post_clicks: "clicks" };
const instagramInsightMetrics: Record<string, MetricKey> = { views: "impressions", reach: "reach", shares: "shares", saved: "saves" };

const asCount = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined);

async function collectMetrics(
  request: (path: string, params: Record<string, string>, accessToken?: string) => Promise<Json>,
  objectId: string, token: string, metrics: Record<string, MetricKey>, result: PostInsights
) {
  for (const [metric, key] of Object.entries(metrics)) {
    try {
      const body = await request(`/${objectId}/insights`, { metric }, token);
      const entry = asRecord(Array.isArray(body.data) ? body.data[0] : undefined);
      const first = asRecord(Array.isArray(entry.values) ? entry.values[0] : undefined);
      const value = asCount(first.value) ?? asCount(asRecord(entry.total_value).value);
      if (value === undefined) result.unavailable.push(key); else result[key] = value;
    } catch (error) {
      if (error instanceof MetaApiError && error.code === 100) { result.unavailable.push(key); continue; }
      throw error;
    }
  }
}

export function createMetaClient(config: MetaConfig, fetcher: Fetcher = fetch) {
  const base = `https://graph.facebook.com/${config.graphVersion}`;

  async function request(path: string, params: Record<string, string>, accessToken?: string, method: "GET" | "POST" = "GET"): Promise<Json> {
    const url = new URL(`${base}${path}`);
    const query = method === "GET" ? url.searchParams : new URLSearchParams();
    for (const [key, value] of Object.entries(params)) query.set(key, value);
    if (accessToken) {
      query.set("access_token", accessToken);
      query.set("appsecret_proof", appSecretProof(accessToken, config.appSecret));
    }
    let response: Response;
    try {
      response = await fetcher(url, {
        method, cache: "no-store", signal: AbortSignal.timeout(method === "POST" ? 60_000 : 15_000),
        ...(method === "POST" ? { body: query, headers: { "Content-Type": "application/x-www-form-urlencoded" } } : {})
      });
    } catch {
      throw new MetaApiError("Could not reach Meta. Try again shortly.", 0, undefined, undefined, method === "POST");
    }
    const body = asRecord(await response.json().catch(() => null));
    if (!response.ok || body.error) {
      const error = asRecord(body.error);
      throw new MetaApiError(asString(error.message) ?? `Meta returned status ${response.status}.`, response.status,
        typeof error.code === "number" ? error.code : undefined, typeof error.error_subcode === "number" ? error.error_subcode : undefined,
        method === "POST" && response.status >= 500);
    }
    return body;
  }

  const appToken = `${config.appId}|${config.appSecret}`;

  return {
    buildAuthorizationUrl(state: string) {
      const url = new URL(`https://www.facebook.com/${config.graphVersion}/dialog/oauth`);
      url.searchParams.set("client_id", config.appId);
      url.searchParams.set("redirect_uri", config.redirectUri);
      url.searchParams.set("state", state);
      url.searchParams.set("response_type", "code");
      // Re-asks for permissions an admin previously declined; without it Facebook silently skips them on reconnect.
      url.searchParams.set("auth_type", "rerequest");
      url.searchParams.set("scope", requestedMetaScopes.join(","));
      return url.toString();
    },

    async exchangeCode(code: string) {
      const body = await request("/oauth/access_token", {
        client_id: config.appId, client_secret: config.appSecret, redirect_uri: config.redirectUri, code
      });
      const token = asString(body.access_token);
      if (!token) throw new MetaApiError("Meta did not return an access token.", 502);
      return token;
    },

    // Page tokens obtained from a long-lived user token do not expire.
    async extendUserToken(shortLivedToken: string) {
      const body = await request("/oauth/access_token", {
        grant_type: "fb_exchange_token", client_id: config.appId, client_secret: config.appSecret, fb_exchange_token: shortLivedToken
      });
      const token = asString(body.access_token);
      if (!token) throw new MetaApiError("Meta did not return a long-lived token.", 502);
      return token;
    },

    async inspectToken(token: string): Promise<TokenInfo> {
      const body = asRecord((await request("/debug_token", { input_token: token, access_token: appToken })).data);
      const expires = typeof body.expires_at === "number" && body.expires_at > 0 ? new Date(body.expires_at * 1000) : null;
      return {
        isValid: body.is_valid === true,
        expiresAt: expires,
        scopes: Array.isArray(body.scopes) ? body.scopes.filter((scope): scope is string => typeof scope === "string") : [],
        userId: asString(body.user_id) ?? null
      };
    },

    async listPages(userToken: string): Promise<MetaPage[]> {
      const pages: MetaPage[] = [];
      let path = "/me/accounts";
      let params: Record<string, string> = { fields: "id,name,access_token,tasks,instagram_business_account{id,username}", limit: "50" };
      for (let page = 0; page < 10; page += 1) {
        const body = await request(path, params, userToken);
        for (const item of Array.isArray(body.data) ? body.data : []) {
          const record = asRecord(item);
          const id = asString(record.id);
          const accessToken = asString(record.access_token);
          if (!id || !accessToken) continue;
          const instagram = asRecord(record.instagram_business_account);
          const instagramId = asString(instagram.id);
          pages.push({
            id, name: asString(record.name) ?? id, accessToken,
            tasks: Array.isArray(record.tasks) ? record.tasks.filter((task): task is string => typeof task === "string") : [],
            instagram: instagramId ? { id: instagramId, username: asString(instagram.username) ?? null } : null
          });
        }
        const next = asString(asRecord(asRecord(body.paging).cursors).after);
        if (!next || !asString(asRecord(body.paging).next)) break;
        path = "/me/accounts";
        params = { ...params, after: next };
      }
      return pages;
    },

    async checkPage(pageId: string, pageToken: string) {
      const body = await request(`/${pageId}`, { fields: "id,name" }, pageToken);
      return { id: asString(body.id) ?? pageId, name: asString(body.name) ?? null };
    },

    async checkInstagram(instagramId: string, pageToken: string) {
      const body = await request(`/${instagramId}`, { fields: "id,username" }, pageToken);
      return { id: asString(body.id) ?? instagramId, username: asString(body.username) ?? null };
    },

    // Facebook Page publishing. A photo post needs the image URL to be publicly reachable by Meta.
    async publishPageText(pageId: string, pageToken: string, message: string) {
      const body = await request(`/${pageId}/feed`, { message }, pageToken, "POST");
      const id = asString(body.id);
      if (!id) throw new MetaApiError("Meta did not return a post id.", 502, undefined, undefined, true);
      return { postId: id };
    },

    async publishPagePhoto(pageId: string, pageToken: string, imageUrl: string, caption: string) {
      const body = await request(`/${pageId}/photos`, { url: imageUrl, caption, published: "true" }, pageToken, "POST");
      const id = asString(body.post_id) ?? asString(body.id);
      if (!id) throw new MetaApiError("Meta did not return a post id.", 502, undefined, undefined, true);
      return { postId: id };
    },

    // Instagram publishing is two steps: create a media container, then publish it.
    async createInstagramContainer(instagramId: string, pageToken: string, imageUrl: string, caption: string) {
      const body = await request(`/${instagramId}/media`, { image_url: imageUrl, caption }, pageToken, "POST");
      const id = asString(body.id);
      if (!id) throw new MetaApiError("Meta did not return a media container.", 502);
      return id;
    },

    async instagramContainerStatus(containerId: string, pageToken: string) {
      const body = await request(`/${containerId}`, { fields: "status_code" }, pageToken);
      return asString(body.status_code) ?? "UNKNOWN";
    },

    async publishInstagramContainer(instagramId: string, pageToken: string, containerId: string) {
      const body = await request(`/${instagramId}/media_publish`, { creation_id: containerId }, pageToken, "POST");
      const id = asString(body.id);
      if (!id) throw new MetaApiError("Meta did not return a media id.", 502, undefined, undefined, true);
      return { postId: id };
    },

    async getPermalink(objectId: string, pageToken: string, platform: "FACEBOOK_PAGE" | "INSTAGRAM") {
      const body = await request(`/${objectId}`, { fields: platform === "INSTAGRAM" ? "permalink" : "permalink_url" }, pageToken);
      return asString(platform === "INSTAGRAM" ? body.permalink : body.permalink_url) ?? null;
    },

    // Insights metrics are requested one at a time: Meta rejects the whole call when a single metric is not available for the post type or API version.
    async getFacebookPostInsights(postId: string, pageToken: string): Promise<PostInsights> {
      const result: PostInsights = { unavailable: [] };
      const engagement = await request(`/${postId}`, { fields: "reactions.summary(true).limit(0),comments.summary(true).limit(0),shares" }, pageToken);
      result.likes = asCount(asRecord(asRecord(engagement.reactions).summary).total_count);
      result.comments = asCount(asRecord(asRecord(engagement.comments).summary).total_count);
      result.shares = asCount(asRecord(engagement.shares).count) ?? 0;
      await collectMetrics(request, postId, pageToken, facebookInsightMetrics, result);
      return result;
    },

    async getInstagramMediaInsights(mediaId: string, pageToken: string): Promise<PostInsights> {
      const result: PostInsights = { unavailable: [] };
      const media = await request(`/${mediaId}`, { fields: "like_count,comments_count" }, pageToken);
      result.likes = asCount(media.like_count);
      result.comments = asCount(media.comments_count);
      await collectMetrics(request, mediaId, pageToken, instagramInsightMetrics, result);
      return result;
    },

    async revokePermissions(userToken: string) {
      const url = new URL(`${base}/me/permissions`);
      url.searchParams.set("access_token", userToken);
      url.searchParams.set("appsecret_proof", appSecretProof(userToken, config.appSecret));
      const response = await fetcher(url, { method: "DELETE", cache: "no-store", signal: AbortSignal.timeout(15_000) });
      return response.ok;
    }
  };
}

export type MetaClient = ReturnType<typeof createMetaClient>;
