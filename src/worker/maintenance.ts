import { issueBetaHandoff } from "./beta-handoff.ts";

// Temporary production-only entrypoint. Only explicit account routes can
// reach the original production Worker; all gameplay and assets stay blocked.
// Revert the maintenance commit to restore the normal production entrypoint.

const PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#0b1019">
  <meta name="robots" content="noindex, nofollow">
  <title>Discordiny — Maintenance</title>
  <style>
    :root{color-scheme:dark;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#0b1019;color:#edf2f8}
    *{box-sizing:border-box}
    body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:24px;background:radial-gradient(ellipse at 50% 20%,#26364d 0,transparent 58%),#0b1019}
    main{width:min(100%,560px);padding:clamp(28px,6vw,52px);background:#121b28;border:1px solid #41516a;border-radius:12px;box-shadow:0 24px 80px #0007}
    .brand{margin:0 0 32px;font-size:.95rem;font-weight:700;letter-spacing:.21em;color:#bed0e5}
    .status{display:flex;align-items:center;gap:10px;margin:0 0 12px;font-size:.76rem;letter-spacing:.11em;font-weight:700;color:#f4c578;text-transform:uppercase}
    .status::before{content:"";width:9px;height:9px;flex-shrink:0;border-radius:50%;background:#e8ae59;box-shadow:0 0 14px #e8ae5980}
    h1{font-size:clamp(2rem,6vw,2.85rem);line-height:1.12;letter-spacing:-.035em;margin:0 0 16px}
    .copy{margin:0;color:#b1bfce;font-size:1rem;line-height:1.65}
    .account-link{display:inline-block;margin-top:22px;padding:12px 19px;background:#d3e2f1;color:#101a28;font-weight:700;border-radius:6px;text-decoration:none}
    .note{border-top:1px solid #354354;margin:28px 0 0;padding-top:18px;color:#8da0b5;font-size:.85rem;line-height:1.5}
  </style>
</head>
<body>
  <main>
    <p class="brand">DISCORDINY</p>
    <p class="status">Temporary maintenance</p>
    <h1>We'll be back.</h1>
    <p class="copy">The main website is temporarily unavailable while we prepare and test the next update.</p>
    <a class="account-link" href="/account">Manage your account &amp; enter Beta code →</a>
    <p class="note">Thank you for your patience. Please check back later.</p>
  </main>
</body>
</html>`;

export function maintenanceResponse(request: Request): Response {
  const path = new URL(request.url).pathname;
  const isApi = path === "/api" || path.startsWith("/api/");
  const headers = new Headers({
    "Content-Type": isApi ? "application/json; charset=utf-8" : "text/html; charset=utf-8",
    "Cache-Control": "no-store, max-age=0, must-revalidate",
    "Retry-After": "3600",
    "X-Robots-Tag": "noindex, nofollow",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    "Referrer-Policy": "no-referrer",
  });
  const body = isApi ? JSON.stringify({error:"Discordiny is temporarily under maintenance.",maintenance:true}) : PAGE;
  return new Response(request.method === "HEAD" ? null : body, {status:503,headers});
}


const LEGACY_ACCOUNT_ROUTES = new Map([
  ["/api/auth/login","GET"],["/api/auth/callback","GET"],["/api/auth/me","GET"],["/api/auth/logout","GET"],
  ["/api/bungie/me","GET"],["/api/bungie/link","GET"],["/api/bungie/callback","GET"],["/api/bungie/unlink","POST"],
]);
const STATE_COOKIE="__Host-discordiny_maintenance_oauth";
const stateCookie=(value:string,age:number)=>`${STATE_COOKIE}=${value}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`;
type AccountEnv = { DB: D1Database };
type AccountHandler = (req:Request)=>Promise<Response>;
function json(value:unknown,status=200) {return Response.json(value,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});}
function noStore(response:Response) {
  const headers=new Headers(response.headers);
  headers.set("Cache-Control","no-store, max-age=0");
  headers.set("X-Content-Type-Options","nosniff");
  return new Response(response.body,{status:response.status,headers});
}
function accountPage(request:Request) {
  const nonce=crypto.randomUUID();
  const body=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Discordiny — Account</title><style>
  :root{color-scheme:dark;font-family:system-ui,sans-serif;background:#0b1019;color:#edf2f8}*{box-sizing:border-box}body{margin:0;min-height:100vh;padding:30px 16px;background:radial-gradient(ellipse at 50% 12%,#26364d,transparent 58%),#0b1019}main{max-width:640px;margin:auto}h1{font-size:2rem;margin:14px 0 22px}h2{font-size:1.04rem;letter-spacing:.03em}p{color:#b4c3d2;line-height:1.5}section{padding:22px;margin:12px 0;border:1px solid #41516a;border-radius:12px;background:#121b28}a{color:#bfdafa;text-decoration:none}a:hover{text-decoration:underline}button,.action{font:inherit;display:inline-block;padding:10px 15px;border:1px solid #71869d;border-radius:6px;background:#27384d;color:white;cursor:pointer;font-weight:650}button:disabled{opacity:.5;cursor:wait}.primary{background:#d7e5f4;color:#142031}.row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}form{display:flex;gap:8px;flex-wrap:wrap}input{font:inherit;border:1px solid #72859c;background:#0b1019;border-radius:6px;padding:11px;color:white;min-width:0;flex:1}small{color:#a7b9cc}#message{min-height:1.2em;overflow-wrap:anywhere}[hidden]{display:none!important}.brand{font-size:.77rem;letter-spacing:.18em;color:#bed0e5}
  </style></head><body><main><div class="row"><a class="brand" href="/">DISCORDINY</a><a href="/">← Maintenance</a></div><h1>Your account</h1><p id="handoff-error" role="alert" hidden></p>
  <section id="signed-out"><h2>Sign in with Discord</h2><p>Manage your account and redeem a Beta invitation while the main website is under maintenance.</p><a class="action primary" href="/api/auth/login">Sign in with Discord</a></section>
  <div id="signed-in" hidden><section class="row"><div><small>DISCORD ACCOUNT</small><h2 id="name"></h2></div><a href="/api/auth/logout">Sign out</a></section>
  <section><h2>Beta access</h2><p id="beta-status" role="status">Checking invitation status…</p><form id="redeem" hidden><input id="code" aria-label="15-digit Beta invitation code" placeholder="15-digit code" inputmode="numeric" pattern="[0-9]{15}" maxlength="15" autocomplete="off" required><button class="primary" type="submit">Redeem code</button></form><p id="message" role="status"></p><a id="beta-link" class="action primary" href="https://beta.discordiny.com/api/auth/main-login" hidden>Open Beta website ↗</a></section>
  <section><h2>Bungie account</h2><p id="bungie-status" role="status">Checking connection…</p><a id="bungie-link" class="action" href="/api/bungie/link" hidden>Connect Bungie account</a><button type="button" id="bungie-unlink" hidden>Disconnect</button><p id="bungie-message" role="status"></p></section></div><p><small>Gameplay remains unavailable on the main website during maintenance.</small></p></main>
  <script nonce="${nonce}">
  const $=id=>document.getElementById(id);
  const handoffErrors={expired:"The Beta sign-in link expired. Open Beta again to retry.",sign_in:"Sign in with Discord first, then open Beta.",access:"Beta access is unavailable for this account. Check your invitation and the Beta status.",unavailable:"Beta sign-in is temporarily unavailable. Please try again."};
  const handoffError=new URLSearchParams(location.search).get("beta_error");
  if(Object.hasOwn(handoffErrors,handoffError)){$("handoff-error").textContent=handoffErrors[handoffError];$("handoff-error").hidden=false;}
  async function api(path,body){const r=await fetch(path,{credentials:"same-origin",cache:"no-store",...(body===undefined?{}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)})});const data=await r.json();if(!r.ok)throw Error(data.error||"Request unavailable");return data;}
  async function beta(){try{const data=await api("/api/beta/status");const allowed=data.hasAccess||data.isAdmin;$("beta-status").textContent=allowed?(data.active?"Your Discord account has Beta access.":"Your invitation is active; Beta is currently closed."):"Enter your 15-digit invitation code.";$("redeem").hidden=allowed;$("beta-link").hidden=!(allowed&&data.active);}catch{$("beta-status").textContent="Invitation status unavailable. Please try again later.";}}
  async function bungie(){try{const data=await api("/api/bungie/me");$("bungie-status").textContent=data.linked?(data.account?.bungie_name||"Connected"):"Not connected";$("bungie-link").hidden=!!data.linked;$("bungie-unlink").hidden=!data.linked;}catch{$("bungie-status").textContent="Connection status unavailable.";}}
  $("redeem").addEventListener("submit",async e=>{e.preventDefault();const button=e.currentTarget.querySelector("button");button.disabled=true;$("message").textContent="";try{await api("/api/beta/redeem",{code:$("code").value});$("code").value="";$("message").textContent="Beta access activated.";await beta();}catch(e){$("message").textContent=e.message;}finally{button.disabled=false;}});
  $("bungie-unlink").addEventListener("click",async()=>{if(!confirm("Disconnect your Bungie account?"))return;$("bungie-unlink").disabled=true;try{await api("/api/bungie/unlink",{});await bungie();}catch(e){$("bungie-message").textContent=e.message;}finally{$("bungie-unlink").disabled=false;}});
  (async()=>{try{const data=await api("/api/auth/me");if(!data.authenticated)return;$("signed-out").hidden=true;$("signed-in").hidden=false;$("name").textContent=data.user.global_name||data.user.username;await Promise.all([beta(),bungie()]);if(new URLSearchParams(location.search).get("bungie_error")==="already_linked")$("bungie-message").textContent="This Bungie account is already linked to another Discordiny account.";}catch{}})();
  </script></body></html>`;
  return new Response(request.method==="HEAD"?null:body,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Robots-Tag":"noindex, nofollow","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Content-Security-Policy":`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`}});
}
async function betaAccount(request:Request,env:AccountEnv,legacy:AccountHandler) {
  const auth=await legacy(new Request(new URL("/api/auth/me",request.url),{headers:request.headers,method:"GET"}));
  if(!auth.ok)return json({error:"Log in first"},401);
  const identity=await auth.json() as {authenticated?:boolean;user?:{discord_id:string}};
  const id=identity.authenticated&&identity.user?.discord_id;
  if(!id)return json({error:"Log in first"},401);
  if(request.method==="GET"){
    const setting=await env.DB.prepare("SELECT enabled FROM beta_settings WHERE id = 1").first<{enabled:number}>();
    const member=await env.DB.prepare("SELECT 1 AS allowed FROM beta_invites WHERE redeemed_by_discord_id = ? LIMIT 1").bind(id).first();
    const admin=await env.DB.prepare("SELECT discord_id FROM users WHERE id = 1").first<{discord_id:string}>();
    return json({active:setting?.enabled===1,hasAccess:!!member,isAdmin:admin?.discord_id===id});
  }
  const body=await request.json().catch(()=>null) as {code?:unknown}|null;
  const code=typeof body?.code==="string"?body.code:"";
  if(!/^\d{15}$/.test(code))return json({error:"Enter a 15-digit code"},400);
  const existing=await env.DB.prepare("SELECT code_hash FROM beta_invites WHERE redeemed_by_discord_id = ? LIMIT 1").bind(id).first();
  if(existing)return json({error:"This Discord account already has Beta access"},409);
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(code))),b=>b.toString(16).padStart(2,"0")).join("");
  const result=await env.DB.prepare("UPDATE beta_invites SET redeemed_by_discord_id = ?, redeemed_at = CURRENT_TIMESTAMP WHERE code_hash = ? AND redeemed_by_discord_id IS NULL").bind(id,hash).run();
  return result.meta.changes?json({success:true}):json({error:"Invitation code is invalid or already used"},409);
}
export async function accountMaintenance(request:Request,env:AccountEnv,legacy:AccountHandler):Promise<Response> {
  const url=new URL(request.url),path=url.pathname,method=request.method;
  if((path==="/account"||path==="/account/")&&(method==="GET"||method==="HEAD"))return accountPage(request);
  if(path==="/api/beta/handoff"&&method==="GET")return issueBetaHandoff(request,env.DB);
  const betaRoute=(path==="/api/beta/status"&&method==="GET")||(path==="/api/beta/redeem"&&method==="POST");
  if(!betaRoute&&LEGACY_ACCOUNT_ROUTES.get(path)!==method)return maintenanceResponse(request);
  if(method==="POST"&&(request.headers.get("Origin")!==url.origin||!request.headers.get("Content-Type")?.startsWith("application/json")))return json({error:"Invalid request origin or content type"},403);
  try{
    if(betaRoute)return await betaAccount(request,env,legacy);
    if(path==="/api/auth/login"){
      const response=await legacy(request);const location=response.headers.get("location");
      if(!location)return noStore(response);
      const state=crypto.randomUUID();
      const destination=new URL(location);destination.searchParams.set("state",state);
      const headers=new Headers(response.headers);headers.set("location",destination.toString());headers.append("Set-Cookie",stateCookie(state,600));headers.set("Cache-Control","no-store");
      return new Response(response.body,{status:response.status,headers});
    }
    if(path==="/api/auth/callback"){
      const cookie=request.headers.get("cookie")?.split(";").map(v=>v.trim()).find(v=>v.startsWith(STATE_COOKIE+"="))?.slice(STATE_COOKIE.length+1);
      if(!cookie||cookie!==url.searchParams.get("state"))return json({error:"Invalid or expired Discord sign-in. Return to /account and try again."},400);
      const response=await legacy(request);
      const headers=new Headers(response.headers);headers.append("Set-Cookie",stateCookie("",0));headers.set("Cache-Control","no-store");
      if(response.status>=300&&response.status<400&&headers.get("location")==="/")headers.set("location","/account");
      return new Response(response.body,{status:response.status,headers});
    }
    return noStore(await legacy(request));
  }catch{return json({error:"Account service temporarily unavailable"},503);}
}
export default {async fetch(request:Request,env:Env,ctx:ExecutionContext) {
  return accountMaintenance(request,env,async req=>{
    // Lazy loading keeps blocked requests entirely outside the legacy router.
    const {default:legacy}=await import("./index");
    return legacy.fetch(req,env,ctx);
  });
}};
