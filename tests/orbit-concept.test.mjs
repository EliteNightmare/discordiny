import test from "node:test";
import assert from "node:assert/strict";
import {Hono} from "hono";
import {readFileSync} from "node:fs";
import {registerOrbitConceptRoutes} from "../src/worker/orbit-concept.routes.ts";
import {createOrbitPreview,changeOrbitPreviewLevel,advanceOrbitPreview,summarizeOrbitPreview} from "../src/shared/orbit-concept.ts";
import {VAULT_CATEGORIES} from "../src/shared/vault-categories.ts";
import {totalXpForLevel} from "../src/worker/game/level.ts";

function fixture(){
  const app=new Hono(),owners=new WeakMap();
  let reads=0,assets=0;
  app.use("*",async(c,next)=>{
    // Represents the already verified production Discord identity, not beta user ID.
    if(c.req.header("X-Test-Role")==="owner")owners.set(c.req.raw,63);
    await next();
  });
  const DB={prepare(sql){
    assert.equal(sql,"SELECT exp FROM player_profiles WHERE user_id=? LIMIT 1");
    return {bind(user){assert.equal(user,63);return this;},async first(){reads++;return {exp:totalXpForLevel(147)};}};
  }};
  const ASSETS={async fetch(request){assert.equal(new URL(request.url).pathname,"/");assets++;return new Response("<html>SPA</html>",{headers:{"Content-Type":"text/html"}});}};
  registerOrbitConceptRoutes(app,request=>owners.get(request)??null);
  const request=(path,role="owner",environment="beta",method="GET")=>app.request("https://beta.discordiny.com"+path,{method,headers:{"X-Test-Role":role}},{DISCORDINY_ENV:environment,DB,ASSETS});
  return {request,counts:()=>({reads,assets})};
}

test("orbit prototype route and data are owner-only, Beta-only and never cached",async()=>{
  const {request,counts}=fixture();
  for(const path of ["/activities/orbits","/activities/orbits/","/api/dev/orbit-concept"]){
    for(const role of ["member","unauthenticated","beta-user-id-1"]){
      assert.equal((await request(path,role)).status,403);
    }
    assert.equal((await request(path,"owner","production")).status,404);
  }
  assert.deepEqual(counts(),{reads:0,assets:0});
  for(const path of ["/activities/orbits","/activities/orbits/"]){
    const page=await request(path);assert.equal(page.status,200);assert.equal(await page.text(),"<html>SPA</html>");
    assert.match(page.headers.get("cache-control"),/private, no-store/);
    assert.equal(page.headers.get("x-robots-tag"),"noindex, nofollow");
  }
  const response=await request("/api/dev/orbit-concept");
  assert.equal(response.status,200);assert.match(response.headers.get("cache-control"),/no-store/);
  const data=await response.json();assert.equal(data.level,147);
  assert.deepEqual(data.orbits.map(orbit=>[orbit.id,orbit.level]),[["inner",1],["central",25],["outer",50]]);
  const sources=data.orbits.flatMap(orbit=>orbit.destinations.map(destination=>destination.source));
  const actual=VAULT_CATEGORIES.find(category=>category.slug==="destinations").activities.map(activity=>activity.weaponSource);
  assert.deepEqual(sources.slice().sort(),actual.slice().sort());
  assert.equal(new Set(sources).size,10);
  assert.equal((await request("/api/dev/orbit-concept","owner","beta","POST")).status,404);
  assert.deepEqual(counts(),{reads:1,assets:2});
});

test("orbit unlocks upgrade one shared timer and expand a single weapon pool",async()=>{
  const {request}=fixture();const data=await (await request("/api/dev/orbit-concept")).json();
  assert.deepEqual(data.orbits.map(o=>[o.materialMultiplier,o.weaponRollsPerInterval]),[[1,1],[1.5,2],[2,3]]);
  let state=createOrbitPreview(data,1,16);
  assert.deepEqual(state,{level:1,elapsedHours:16});
  const inner=summarizeOrbitPreview(data,state);
  assert.equal(inner.destinations.length,4);assert.equal(inner.weaponRolls,2);assert.equal(inner.tokens,4);
  assert.equal(inner.resources.Glimmer,166666);
  assert.equal(inner.resources["Enhancement Prism"],undefined);
  state=changeOrbitPreviewLevel(state,25);
  assert.deepEqual(state,{level:25,elapsedHours:16});
  const central=summarizeOrbitPreview(data,state);
  assert.equal(central.destinations.length,7);assert.equal(central.weaponRolls,4);assert.equal(central.tokens,4);
  assert.equal(central.resources.Glimmer,250000);
  assert.equal(central.resources["Enhancement Prism"],750);
  assert.equal(central.resources["Ascendant Alloy"],undefined);
  assert.deepEqual(central.destinations.slice(0,4),inner.destinations);
  state=changeOrbitPreviewLevel(state,50);
  const outer=summarizeOrbitPreview(data,state);
  assert.equal(outer.destinations.length,10);assert.equal(outer.weaponRolls,6);assert.equal(outer.tokens,4);
  assert.deepEqual(outer.destinations.slice(0,7),central.destinations);
  assert.equal(outer.resources.Glimmer,333333);
  assert.equal(outer.resources.XP,100000);
  state=advanceOrbitPreview(data,state,4);
  assert.equal(summarizeOrbitPreview(data,state).bonusChance,0.0625);
  state=advanceOrbitPreview(data,state,100);
  const full=summarizeOrbitPreview(data,state);
  assert.deepEqual(state,{level:50,elapsedHours:24});
  assert.equal(full.weaponRolls,9);assert.equal(full.tokens,6);assert.equal(full.resources.Glimmer,500000);
  assert.equal(full.resources["Enhancement Core"],2000);
  assert.equal(full.resources["Ascendant Alloy"],1000);
  assert.equal(full.resources.XP,150000);
  assert.deepEqual(createOrbitPreview(data,state.level,0),{level:50,elapsedHours:0});
  assert.equal(summarizeOrbitPreview(data,createOrbitPreview(data,50,0)).weaponRolls,0);
});

test("Direct preview requests use Worker-first assets protection and the authenticated owner callback",()=>{
  const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
  const config=JSON.parse(read("wrangler.beta.json"));
  assert.equal(config.assets.binding,"ASSETS");
  assert.ok(config.assets.run_worker_first.includes("/activities/orbits"));
  const worker=read("src/worker/index.ts");
  assert.match(worker,/app.use\("\/activities\/orbits",requireBetaAccess\)/);
  assert.match(worker,/registerOrbitConceptRoutes\(app,request=>betaOwnerRequests.has\(request\)\?betaPlayerRequests.get\(request\)\?\?null:null\)/);
  assert.match(worker,/owner\?\.discord_id === session.discord_id/);
  const ui=read("src/react-app/pages/OrbitConcept.tsx");
  assert.match(ui,/fetch\("\/api\/dev\/orbit-concept"/);
  assert.doesNotMatch(ui,/api\/game\/explore\/claim/);
  assert.match(ui,/<ExplorationCard data=\{data\} state=\{state\} onClaim=\{claim\}/);
  assert.doesNotMatch(ui,/OrbitCard|orbit-card-grid|orbit-card-destinations/);
  assert.match(ui,/orbit-preview-mobile/);
  assert.match(read("src/react-app/pages/Activities.tsx"),/data.canManageDestinyLinks && <button[^>]*onClick=\{\(\)=>window.location.assign\("\/activities\/orbits"\)\}/);
});
