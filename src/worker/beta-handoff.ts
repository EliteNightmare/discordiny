// Browser-bound, single-use login transfer between the two independent sites.
// The shared production registry is authoritative; never transfer a session ID
// to the browser or trust a Beta user ID as proof of invitation/ownership.
const MAIN = "https://discordiny.com";
const BETA = "https://beta.discordiny.com";
// Existing OAuth uses Hono's host prefix with an already-prefixed cookie name.
const SESSION_COOKIE = "__Host-__Host-discordiny_session";
const STATE_COOKIE = "__Host-discordiny_beta_handoff";
const LIFETIME = 300;
const SESSION_AGE = 30 * 24 * 60 * 60;
const TABLE = "beta_login_handoffs_v1";
type Identity = { discord_id: string; username: string; global_name: string | null; avatar: string | null };

const nonce = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");
const validNonce = (value: string | null): value is string => !!value && /^[a-f0-9]{64}$/.test(value);
async function digest(value: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}
function cookie(request: Request, name: string) {
  return request.headers.get("cookie")?.split(";").map(v => v.trim()).find(v => v.startsWith(name + "="))?.slice(name.length + 1) ?? null;
}
function secureCookie(name: string, value: string, age: number) {
  return `${name}=${value}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`;
}
function redirect(location: string, cookies: string[] = []) {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store, max-age=0", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" });
  for (const value of cookies) headers.append("Set-Cookie", value);
  return new Response(null, { status: 303, headers });
}
function isRequest(request: Request, origin: string, path: string) {
  const url = new URL(request.url);
  return request.method === "GET" && url.origin === origin && url.pathname === path;
}
function notFound() {
  return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
}
const errorRedirect = (error: string, clear = false) => redirect(
  MAIN + "/account?beta_error=" + error,
  clear ? [secureCookie(STATE_COOKIE, "", 0)] : [],
);

// This clause always reads the production session and invitation registry.
const eligibleSession = `
  FROM sessions s JOIN users u ON u.id = s.user_id
  WHERE s.id = ? AND julianday(s.expires_at) > julianday(?)
    AND EXISTS (SELECT 1 FROM beta_settings WHERE id = 1 AND enabled = 1)
    AND (u.id = 1 OR EXISTS (SELECT 1 FROM beta_invites WHERE redeemed_by_discord_id = u.discord_id))
`;

export function startBetaHandoff(request: Request): Response {
  if (!isRequest(request, BETA, "/api/auth/main-login")) return notFound();
  const state = nonce();
  return redirect(MAIN + "/api/beta/handoff?state=" + state, [secureCookie(STATE_COOKIE, state, LIFETIME)]);
}

export async function issueBetaHandoff(request: Request, registry: D1Database): Promise<Response> {
  if (!isRequest(request, MAIN, "/api/beta/handoff")) return notFound();
  const state = new URL(request.url).searchParams.get("state");
  const sessionId = cookie(request, SESSION_COOKIE);
  if (!validNonce(state)) return errorRedirect("expired");
  if (!sessionId || !/^[a-f0-9-]{36}$/i.test(sessionId)) return errorRedirect("sign_in");
  try {
    const now = Date.now();
    const identity = await registry.prepare("SELECT u.discord_id " + eligibleSession)
      .bind(sessionId, new Date(now).toISOString()).first<{ discord_id: string }>();
    if (!identity) return errorRedirect("access");
    await registry.prepare(`CREATE TABLE IF NOT EXISTS ${TABLE} (
      token_hash TEXT PRIMARY KEY, state_hash TEXT NOT NULL, session_id TEXT NOT NULL, expires_at INTEGER NOT NULL
    )`).run();
    await registry.prepare(`CREATE INDEX IF NOT EXISTS beta_login_handoffs_expiry_v1 ON ${TABLE}(expires_at)`).run();
    await registry.prepare(`DELETE FROM ${TABLE} WHERE expires_at <= ?`).bind(now).run();
    const ticket = nonce();
    // Re-check eligibility at issuance. Only hashes of the random values are stored.
    const result = await registry.prepare(`INSERT INTO ${TABLE} (token_hash, state_hash, session_id, expires_at)
      SELECT ?, ?, s.id, ? ${eligibleSession}`)
      .bind(await digest(ticket), await digest(state), now + LIFETIME * 1000, sessionId, new Date(now).toISOString()).run();
    if (!result.meta.changes) return errorRedirect("access");
    return redirect(BETA + "/api/auth/main-callback?ticket=" + ticket);
  } catch {
    return errorRedirect("unavailable");
  }
}

export async function finishBetaHandoff(request: Request, registry: D1Database | undefined, betaDb: D1Database): Promise<Response> {
  if (!isRequest(request, BETA, "/api/auth/main-callback")) return notFound();
  const ticket = new URL(request.url).searchParams.get("ticket");
  const state = cookie(request, STATE_COOKIE);
  if (!validNonce(ticket) || !validNonce(state)) return errorRedirect("expired", true);
  if (!registry) return errorRedirect("unavailable", true);
  try {
    // Delete and return in the same statement: a ticket cannot be redeemed twice,
    // even when concurrent requests reach different Worker instances.
    const grant = await registry.prepare(`DELETE FROM ${TABLE}
      WHERE token_hash = ? AND state_hash = ? AND expires_at > ? RETURNING session_id`)
      .bind(await digest(ticket), await digest(state), Date.now()).first<{ session_id: string }>();
    if (!grant) return errorRedirect("expired", true);
    // Logout, revocation or a Beta shutdown after issuance must invalidate the grant.
    const identity = await registry.prepare("SELECT u.discord_id, u.username, u.global_name, u.avatar " + eligibleSession)
      .bind(grant.session_id, new Date().toISOString()).first<Identity>();
    if (!identity) return errorRedirect("access", true);
    // Resolve the independent Beta account using the immutable Discord ID,
    // never the production numeric ID. No production gameplay is copied.
    await betaDb.prepare(`INSERT INTO users (discord_id, username, global_name, avatar)
      SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users WHERE discord_id = ?)`)
      .bind(identity.discord_id, identity.username, identity.global_name, identity.avatar, identity.discord_id).run();
    await betaDb.prepare(`UPDATE users SET username = ?, global_name = ?, avatar = ?, updated_at = CURRENT_TIMESTAMP
      WHERE discord_id = ?`).bind(identity.username, identity.global_name, identity.avatar, identity.discord_id).run();
    const user = await betaDb.prepare("SELECT id FROM users WHERE discord_id = ? LIMIT 1")
      .bind(identity.discord_id).first<{ id: number }>();
    if (!user) return errorRedirect("unavailable", true);
    const sessionId = crypto.randomUUID();
    await betaDb.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)")
      .bind(sessionId, user.id, new Date(Date.now() + SESSION_AGE * 1000).toISOString()).run();
    return redirect("/", [secureCookie(STATE_COOKIE, "", 0), secureCookie(SESSION_COOKIE, sessionId, SESSION_AGE)]);
  } catch {
    return errorRedirect("unavailable", true);
  }
}
