import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker,{maintenanceResponse,accountMaintenance} from "../src/worker/maintenance.ts";
test("production config runs maintenance before any asset or route",()=>{
  const config=JSON.parse(readFileSync(new URL("../wrangler.json",import.meta.url),"utf8"));
  assert.equal(config.main,"./src/worker/maintenance.ts");
  assert.equal(config.assets.run_worker_first,true);
});
test("main pages, assets and game API stay blocked even for authenticated requests",async()=>{
  for(const path of ["/","/activities","/vault","/index.html","/assets/index.js","/favicon.ico","/api/game/activities","/api/beta/admin/toggle","/api/bungie/tracker"]){
    const res=await accountMaintenance(new Request("https://discordiny.com"+path,{headers:{cookie:"session=valid"}}),{},()=>assert.fail("blocked route reached account handler"));
    assert.equal(res.status,503,path);
    assert.match(res.headers.get("cache-control"),/no-store/);
  }
  assert.match(await maintenanceResponse(new Request("https://discordiny.com/")).text(),/href="\/account"/);
});
test("account is a standalone page: no other app assets required",async()=>{
  const res=await worker.fetch(new Request("https://discordiny.com/account"),{},{});
  assert.equal(res.status,200);
  assert.match(await res.text(),/15-digit Beta invitation code/);
  assert.match(res.headers.get("cache-control"),/no-store/);
  assert.match(res.headers.get("content-security-policy"),/script-src 'nonce-/);
});
test("legacy login receives state; callback requires it and lands on the account",async()=>{
  const legacy=async req=>new Response(null,{status:302,headers:{location:new URL(req.url).pathname.endsWith("login")?"https://discord.com/oauth2/authorize?client_id=1":"/","set-cookie":"session=ok; Secure"}});
  const login=await accountMaintenance(new Request("https://discordiny.com/api/auth/login"),{},legacy);
  const state=new URL(login.headers.get("location")).searchParams.get("state");
  assert.ok(state);assert.match(login.headers.get("set-cookie"),new RegExp(state));
  const req="https://discordiny.com/api/auth/callback?code=x&state="+state;
  assert.equal((await accountMaintenance(new Request(req),{},legacy)).status,400);
  const callback=await accountMaintenance(new Request(req,{headers:{cookie:"__Host-discordiny_maintenance_oauth="+state}}),{},legacy);
  assert.equal(callback.headers.get("location"),"/account");assert.match(callback.headers.get("set-cookie"),/session=ok/);
});
test("code redemption rejects cross-site and unauthenticated requests",async()=>{
  const url="https://discordiny.com/api/beta/redeem";
  const request=origin=>new Request(url,{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify({code:"123456789012345"})});
  assert.equal((await accountMaintenance(request("https://evil.example"),{},()=>assert.fail("cross-site request"))).status,403);
  assert.equal((await accountMaintenance(request("https://discordiny.com"),{},async()=>Response.json({authenticated:false},{status:401}))).status,401);
});
test("valid invitation is redeemed against shared registry using the authenticated Discord ID and a hash",async()=>{
  const calls=[];
  const DB={prepare(sql){return {bind(...args){calls.push([sql,args]);return this;},async first(){return null;},async run(){return {meta:{changes:1}};}}}};
  const res=await accountMaintenance(new Request("https://discordiny.com/api/beta/redeem",{method:"POST",headers:{origin:"https://discordiny.com","content-type":"application/json"},body:JSON.stringify({code:"123456789012345",discord_id:"untrusted"})}),{DB},async()=>Response.json({authenticated:true,user:{discord_id:"verified"}}));
  assert.equal(res.status,200);assert.equal(calls[1][1][0],"verified");assert.match(calls[1][1][1],/^[a-f0-9]{64}$/);assert.match(calls[1][0],/redeemed_by_discord_id IS NULL/);
});
test("head requests return 503 without a body",async()=>{
  const res=maintenanceResponse(new Request("https://discordiny.com/",{method:"HEAD"}));
  assert.equal(res.status,503);
  assert.equal(await res.text(),"");
});
test("Open Beta initiates the same-account handoff; the main route needs an actual production session",async()=>{
  const page=await accountMaintenance(new Request("https://discordiny.com/account"),{},()=>assert.fail("unexpected legacy request"));
  assert.match(await page.text(),/https:\/\/beta\.discordiny\.com\/api\/auth\/main-login/);
  const state="a".repeat(64),path="/api/beta/handoff?state="+state;
  const response=await accountMaintenance(new Request("https://discordiny.com"+path),{},()=>assert.fail("unexpected legacy request"));
  assert.equal(response.status,303);
  assert.equal(response.headers.get("location"),"https://discordiny.com/account?beta_error=sign_in");
  const badHost=await accountMaintenance(new Request("https://example.com"+path),{},()=>assert.fail("unexpected legacy request"));
  assert.equal(badHost.status,404);
  const post=await accountMaintenance(new Request("https://discordiny.com"+path,{method:"POST"}),{},()=>assert.fail("unexpected legacy request"));
  assert.equal(post.status,503);
});
