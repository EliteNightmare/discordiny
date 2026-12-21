import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker,{maintenanceResponse} from "../src/worker/maintenance.ts";

test("production config runs maintenance before any asset or route",()=>{
  const config=JSON.parse(readFileSync(new URL("../wrangler.json",import.meta.url),"utf8"));
  assert.equal(config.main,"./src/worker/maintenance.ts");
  assert.equal(config.assets.run_worker_first,true);
});
test("main pages, direct navigation, static assets and deep links show only maintenance",async()=>{
  for(const path of ["/","/activities","/account","/vault","/index.html","/assets/index.js","/favicon.ico"]){
    const res=worker.fetch(new Request("https://discordiny.com"+path));
    assert.equal(res.status,503,path);
    assert.match(res.headers.get("content-type"),/text\/html/);
    assert.match(res.headers.get("cache-control"),/no-store/);
    assert.match(await res.text(),/Temporary maintenance/);
  }
});
test("API routes and mutations cannot run during maintenance",async()=>{
  for(const [path,method] of [["/api/auth/login","GET"],["/api/game/activities","GET"],["/api/game/activities/claim","POST"],["/api/bungie/callback","GET"],["/api/beta/admin/toggle","POST"]]){
    const res=maintenanceResponse(new Request("https://discordiny.com"+path,{method}));
    assert.equal(res.status,503);
    assert.equal((await res.json()).maintenance,true);
    assert.match(res.headers.get("cache-control"),/no-store/);
  }
});
test("head requests return 503 without a body",async()=>{
  const res=maintenanceResponse(new Request("https://discordiny.com/",{method:"HEAD"}));
  assert.equal(res.status,503);
  assert.equal(await res.text(),"");
});
