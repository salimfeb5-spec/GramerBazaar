import { Client } from "pg";

type Listener = (arrived: boolean) => void;
type Hub = { listeners: Map<string, Set<Listener>>; started: boolean; client: Client | null; retry: number };

const globalForHub = globalThis as unknown as { notificationHub?: Hub };
const hub: Hub = globalForHub.notificationHub ?? { listeners: new Map(), started: false, client: null, retry: 0 };
globalForHub.notificationHub = hub;

// LISTEN/NOTIFY does not work through Neon's pooled (pgbouncer) endpoint, so use the direct host.
function listenerConnectionString() {
  const direct = process.env.DIRECT_URL;
  if (direct) return direct;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not configured.");
  return url.replace("-pooler", "");
}

function dispatch(payload: string | undefined) {
  if (!payload) return;
  try {
    const parsed: unknown = JSON.parse(payload);
    if (typeof parsed !== "object" || parsed === null || !("u" in parsed) || typeof parsed.u !== "string") return;
    const arrived = "a" in parsed && parsed.a === true;
    hub.listeners.get(parsed.u)?.forEach((listener) => listener(arrived));
  } catch {
    // Ignore malformed payloads.
  }
}

async function connect() {
  const client = new Client({ connectionString: listenerConnectionString(), keepAlive: true });
  hub.client = client;
  const reconnect = () => {
    if (hub.client !== client) return;
    hub.client = null;
    hub.started = false;
    client.removeAllListeners();
    client.end().catch(() => undefined);
    if (!hub.listeners.size) return;
    const delay = Math.min(30000, 1000 * 2 ** hub.retry++);
    setTimeout(() => ensureStarted(), delay).unref?.();
  };
  client.on("error", reconnect);
  client.on("end", reconnect);
  client.on("notification", (message) => dispatch(message.payload));
  await client.connect();
  await client.query("LISTEN notification_events");
  hub.retry = 0;
}

function ensureStarted() {
  if (hub.started) return;
  hub.started = true;
  connect().catch((error) => {
    console.error("Could not start the notification listener.", error);
    const client = hub.client;
    hub.client = null;
    hub.started = false;
    client?.removeAllListeners();
    client?.end().catch(() => undefined);
    if (!hub.listeners.size) return;
    const delay = Math.min(30000, 1000 * 2 ** hub.retry++);
    setTimeout(() => ensureStarted(), delay).unref?.();
  });
}

export function subscribeToNotifications(userId: string, listener: Listener) {
  let set = hub.listeners.get(userId);
  if (!set) {
    set = new Set();
    hub.listeners.set(userId, set);
  }
  set.add(listener);
  ensureStarted();
  return () => {
    const current = hub.listeners.get(userId);
    if (!current) return;
    current.delete(listener);
    if (!current.size) hub.listeners.delete(userId);
    if (!hub.listeners.size && hub.client) {
      const client = hub.client;
      hub.client = null;
      hub.started = false;
      client.removeAllListeners();
      client.end().catch(() => undefined);
    }
  };
}
