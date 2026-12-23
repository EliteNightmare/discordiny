/** Shared public feed request. Authentication is still enforced by the Worker. */
let inFlight: Promise<Response> | null = null;
let cachedBody: string | null = null;
let cachedAt = 0;
const CLIENT_TTL_MS = 15_000;

export async function fetchGlobalActivityFeed(): Promise<Response> {
  if (cachedBody !== null && Date.now() - cachedAt < CLIENT_TTL_MS) {
    return new Response(cachedBody, { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (inFlight) return (await inFlight).clone();
  inFlight = fetch("/api/game/activity/feed", { credentials: "include", cache: "no-store" }).then(async response => {
    if (!response.ok) return response;
    const body = await response.text();
    cachedBody = body;
    cachedAt = Date.now();
    return new Response(body, { status: response.status, headers: { "Content-Type": "application/json" } });
  });
  try { return (await inFlight).clone(); }
  finally { inFlight = null; }
}

export function invalidateGlobalActivityFeed():void { cachedBody=null; cachedAt=0; }

export const GLOBAL_FEED_REFRESH_MS = 60_000;

/** Refresh immediately on entry, once per visible minute, and on return to
 * the tab or a confirmed loot notification. Coalesce focus/visibility events. */
export function subscribeGlobalFeedRefresh(refresh: () => void): () => void {
  let lastRefresh = -Infinity;
  const tick = (force = false) => {
    if (document.visibilityState !== "visible") return;
    if (!force && Date.now() - lastRefresh < 5_000) return;
    lastRefresh = Date.now();
    refresh();
  };
  const visible = () => tick();
  const paid = () => {
    cachedBody = null;
    tick(true);
  };
  tick(true);
  const timer = window.setInterval(visible, GLOBAL_FEED_REFRESH_MS);
  document.addEventListener("visibilitychange", visible);
  window.addEventListener("focus", visible);
  window.addEventListener("discordiny-tracker-loot", paid);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", visible);
    window.removeEventListener("focus", visible);
    window.removeEventListener("discordiny-tracker-loot", paid);
  };
}
