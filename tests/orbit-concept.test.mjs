import test from "node:test";
import assert from "node:assert/strict";
import {Hono} from "hono";
import {readFileSync} from "node:fs";
import {registerOrbitConceptRoutes} from "../src/worker/orbit-concept.routes.ts";
import {patrolCycles} from "../src/shared/patrol-exploration.ts";
import {availablePatrolBoost,applyPatrolBoost,emptyOrbitStock,createOrbitPreview,changeOrbitPreviewLevel,advanceOrbitPreview,orbitUnlocks,unlockOrbitDestination,simulateOrbitPatrol,simulateOrbitObjectives,changeOrbitPreviewTokens,claimOrbitPreview,crateTotal,stockTotal} from "../src/shared/orbit-concept.ts";
import {ENGRAM_WEAPON_CHANCE,simulateOrbitClaim,originalOrbitClaim,expectedCrateContents} from "../src/shared/orbit-crate-rewards.ts";
import {getExplorationCrateIcon,getExplorationEngramIcon,getExplorationOpeningVisual} from "../src/react-app/lib/explorationIcons.ts";
import {EXPLORATION_DESTINATIONS,EXPLORATION_TOKEN_INTERVAL_SECONDS,activeExplorationDestination,isExplorationDestination} from "../src/shared/exploration-rewards.ts";
import {VAULT_CATEGORIES} from "../src/shared/vault-categories.ts";
import {totalXpForLevel} from "../src/worker/game/level.ts";

// Test setup completes each eligible step in the same order as the UI.
function completeObjective(data,state,source){
  const next=orbitUnlocks(data,state).nextObjective;
  if(!next||next.source!==source)return state;
  return unlockOrbitDestination(data,simulateOrbitObjectives(data,state,source),source);
}
function completeAvailableObjectives(data,state){
  let next=state;
  while(orbitUnlocks(data,next).nextObjective?.available){
    const previous=next;
    next=completeObjective(data,next,orbitUnlocks(data,next).nextObjective.source);
    if(next===previous)break;
  }
  return next;
}
function fixture(){
  const app=new Hono(),owners=new WeakMap();
  let reads=0,assets=0;
  app.use("*",async(c,next)=>{
    // Represents the already verified production Discord identity, not beta user ID.
    if(c.req.header("X-Test-Role")==="owner")owners.set(c.req.raw,63);
    await next();
  });
  const DB={prepare(sql){
    if(sql.startsWith("SELECT w.name,lower(trim(w.source)) AS source,w.rarity")){
      return {bind(user,...sources){assert.equal(user,63);assert.equal(sources.length,9);assert.ok(!sources.includes("plaguelands"));return this;},async all(){reads++;return {results:[
        {name:"Inner Test",source:"cosmodrome",rarity:"legendary",owned:1},
        {name:"Inner Test (Adept)",source:"cosmodrome",rarity:"adept",owned:0},
        {name:"Central Test",source:"nessus",rarity:"legendary",owned:0},
        {name:"Outer Test",source:"neomuna",rarity:"legendary",owned:0},
      ]};}};
    }
    if(sql.startsWith("SELECT destination,seconds,cycles,reports FROM d2_patrol_credit_totals"))return {bind(user){assert.equal(user,63);return this;},async all(){return {results:[]};}};
    if(sql==="SELECT amount FROM player_currencies WHERE user_id=? AND currency_name=?")return {bind(user,currency){assert.equal(user,63);assert.equal(currency,"Weapon Token");return this;},async first(){reads++;return {amount:100};}};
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
  for(const path of ["/activities/orbits","/activities/orbits/","/api/dev/orbit-concept","/api/dev/orbit-concept/patrol-credits"]){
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
  assert.deepEqual(data.orbits.map(orbit=>orbit.id),["inner","central","outer"]);
  assert.deepEqual(data.orbits.flatMap(orbit=>orbit.destinations.map(d=>d.level)),[1,5,10,25,30,40,50,60,75]);
  assert.deepEqual(data.orbits.flatMap(orbit=>orbit.destinations.map(d=>d.anyPatrolMinutes)),[10,15,20,25,30,35,40,45,50]);
  assert.ok(data.orbits.flatMap(orbit=>orbit.destinations).every(d=>d.destinationMinutes===10));
  assert.deepEqual(data.orbits.flatMap(orbit=>orbit.destinations.map(d=>d.tokenCost)),[1,2,3,4,5,6,7,8,9]);
  assert.deepEqual(data.orbits.map(orbit=>orbit.rarityOdds),[{uncommon:100,rare:0,legendary:0},{uncommon:100,rare:50,legendary:0},{uncommon:100,rare:100,legendary:35}]);
  assert.equal(data.tokenHours,4);assert.equal(data.tokenHours*3600,EXPLORATION_TOKEN_INTERVAL_SECONDS);assert.equal(data.engramHours,8);assert.equal(data.crateSeconds,120);
  const sources=data.orbits.flatMap(orbit=>orbit.destinations.map(destination=>destination.source));
  const actual=VAULT_CATEGORIES.find(category=>category.slug==="destinations").activities.map(activity=>activity.weaponSource);
  assert.deepEqual(sources.slice().sort(),actual.slice().sort());
  assert.equal(new Set(sources).size,9);
  assert.equal((await request("/api/dev/orbit-concept","owner","beta","POST")).status,404);
  assert.deepEqual(counts(),{reads:3,assets:2});assert.equal(data.weaponTokens,100);
  assert.equal(data.weapons.length,4);assert.equal(data.weapons[0].owned,true);
});

test("destination unlocks require level, patrol time and token cost, and each orbit extends the previous pools",async()=>{
  const {request}=fixture();const data=await (await request("/api/dev/orbit-concept")).json();
  let state=createOrbitPreview(data,1);
  assert.equal(orbitUnlocks(data,state).destinations.length,0);
  assert.equal(orbitUnlocks(data,state).nextObjective.source,"cosmodrome");
  assert.equal(advanceOrbitPreview(data,state,7200),state);
  state=unlockOrbitDestination(data,state,"moon");
  assert.deepEqual(state.completed,[]);
  state=completeObjective(data,state,"cosmodrome");
  assert.equal(orbitUnlocks(data,state).orbit.id,"inner");
  assert.equal(orbitUnlocks(data,state).destinations.length,1);
  state=changeOrbitPreviewLevel(state,75);
  assert.equal(orbitUnlocks(data,state).destinations.length,1);
  assert.equal(unlockOrbitDestination(data,state,"nessus"),state);
  assert.equal(orbitUnlocks(data,state).nextObjective.source,"edz");
  assert.equal(unlockOrbitDestination(data,state,"moon"),state,"Cannot skip EDZ even with sufficient level");
  for(const id of ["edz","moon"])state=completeObjective(data,state,id);
  assert.equal(orbitUnlocks(data,state).destinations.length,3);
  assert.equal(unlockOrbitDestination(data,state,"plaguelands"),state);
  state=completeObjective(data,state,"nessus");
  assert.equal(orbitUnlocks(data,state).orbit.id,"central");
  assert.equal(orbitUnlocks(data,state).destinations.length,4);
  state=completeAvailableObjectives(data,state);
  assert.equal(orbitUnlocks(data,state).orbit.id,"outer");
  assert.equal(orbitUnlocks(data,state).destinations.length,9);
  assert.equal(orbitUnlocks(data,state).nextObjective,null);
  assert.equal(state.weaponTokens,55);
  assert.equal(unlockOrbitDestination(data,state,"cosmodrome"),state,"Already unlocked destinations cannot charge again");
  const reset=createOrbitPreview(data,1);
  assert.equal(reset.weaponTokens,100);assert.equal(reset.completed.length,0);
  assert.equal(orbitUnlocks(data,completeObjective(data,reset,"cosmodrome")).destinations.length,1);
});
test("every higher destination is gated by the lowest unfinished objective, including inside the same orbit",async()=>{
  const {request}=fixture();const data=await (await request("/api/dev/orbit-concept")).json();
  const ordered=data.orbits.flatMap(orbit=>orbit.destinations);
  let state=createOrbitPreview(data,100);
  for(let i=0;i<ordered.length;i++){
    const current=ordered[i],access=orbitUnlocks(data,state);
    assert.equal(access.nextObjective.source,current.source);
    assert.equal(access.destinations.length,i);
    assert.deepEqual(access.groups.flatMap(group=>group.destinations).filter(d=>d.available&&!d.unlocked).map(d=>d.source),[current.source]);
    for(const future of ordered.slice(i+1))assert.equal(unlockOrbitDestination(data,state,future.source),state);
    state=completeObjective(data,state,current.source);
  }
  assert.equal(orbitUnlocks(data,state).nextObjective,null);
  const low=createOrbitPreview(data,0);assert.equal(orbitUnlocks(data,low).nextObjective.available,false);
  assert.equal(unlockOrbitDestination(data,low,ordered[0].source),low);
});
test("crate cadence scales per destination, tiers restrict rarity, and upgrades never reroll accrued drops",async()=>{
  const {request}=fixture();const data=await (await request("/api/dev/orbit-concept")).json();
  let state=completeAvailableObjectives(data,createOrbitPreview(data,1));
  state=advanceOrbitPreview(data,state,119);assert.equal(crateTotal(state.stock),0);
  state=advanceOrbitPreview(data,state,1);assert.equal(crateTotal(state.stock),1);
  state=completeAvailableObjectives(data,changeOrbitPreviewLevel(state,15));
  state=advanceOrbitPreview(data,state,3600);assert.equal(crateTotal(state.stock),91);
  assert.equal(crateTotal(state.stock,"rare"),0);assert.equal(crateTotal(state.stock,"legendary"),0);
  const old=state.stock;
  state=completeAvailableObjectives(data,changeOrbitPreviewLevel(state,40));
  assert.deepEqual(state.stock,old);
  state=advanceOrbitPreview(data,state,3600);
  assert.equal(crateTotal(state.stock,"uncommon"),271);
  const rareBeforeOuter=crateTotal(state.stock,"rare");
  assert.ok(rareBeforeOuter>70&&rareBeforeOuter<140,"Central rares are extra 50% rolls");
  assert.equal(crateTotal(state.stock),271+rareBeforeOuter);
  assert.equal(crateTotal(state.stock,"legendary"),0);
  assert.equal(state.stock.engrams.outer,0);
  state=completeAvailableObjectives(data,changeOrbitPreviewLevel(state,75));
  state=advanceOrbitPreview(data,state,3600);
  assert.equal(crateTotal(state.stock,"uncommon"),541);
  assert.equal(crateTotal(state.stock,"rare"),rareBeforeOuter+270);
  const legendary=crateTotal(state.stock,"legendary");
  assert.ok(legendary>70&&legendary<140,"Outer legendaries are extra 35% rolls");
  assert.equal(crateTotal(state.stock),541+rareBeforeOuter+270+legendary);
  assert.ok(crateTotal(state.stock,"uncommon")>=crateTotal(old,"uncommon"));
  assert.equal(crateTotal(old),91);
});
test("each Outer drop cycle guarantees two crates even when the Legendary roll fails",async()=>{
  const {request}=fixture();const data=await (await request("/api/dev/orbit-concept")).json();
  let state=completeAvailableObjectives(data,createOrbitPreview(data,75));
  for(let i=0;i<100;i++){
    const before=state.stock;
    state=advanceOrbitPreview(data,state,Math.ceil((data.crateSeconds-state.crateWork)/9));
    assert.equal(crateTotal(state.stock,"uncommon")-crateTotal(before,"uncommon"),1);
    assert.equal(crateTotal(state.stock,"rare")-crateTotal(before,"rare"),1);
    assert.ok([2,3].includes(crateTotal(state.stock)-crateTotal(before)));
  }
});
test("guaranteed four-hour tokens and eight-hour engrams accrue independently; no retroactive or locked-tier rewards",async()=>{
  const {request}=fixture();const data={...await (await request("/api/dev/orbit-concept")).json(),bonusEngramChance:0};
  let state=completeAvailableObjectives(data,createOrbitPreview(data,15));
  state=advanceOrbitPreview(data,state,14400-1);assert.equal(state.stock.tokens,0);
  state=advanceOrbitPreview(data,state,1);assert.equal(state.stock.tokens,1);
  assert.deepEqual(state.stock.engrams,{inner:0,central:0,outer:0});
  state=advanceOrbitPreview(data,state,7200);assert.equal(state.stock.tokens,1);
  state=completeAvailableObjectives(data,changeOrbitPreviewLevel(state,75));
  state=advanceOrbitPreview(data,state,7200);assert.equal(state.stock.tokens,2);
  assert.deepEqual(state.stock.engrams,{inner:1,central:0,outer:0});
  state=advanceOrbitPreview(data,state,21600);
  assert.deepEqual(state.stock.engrams,{inner:1,central:1,outer:1});
  assert.equal(state.stock.tokens,3);
  state=advanceOrbitPreview(data,state,1000000);
  assert.equal(state.elapsedSeconds,24*3600);
  assert.equal(advanceOrbitPreview(data,state,86400),state,"full ship cannot accumulate more rewards");
  assert.equal(state.stock.tokens,6);
  assert.deepEqual(state.stock.engrams,{inner:3,central:2,outer:2});
  const old=state.stock,claimed=claimOrbitPreview(state);
  assert.ok(stockTotal(old)>0);assert.equal(stockTotal(claimed.stock),0);assert.equal(claimed.elapsedSeconds,0);
  assert.equal(orbitUnlocks(data,claimed).destinations.length,9);
  assert.equal(advanceOrbitPreview(data,claimed,120).stock.tokens,0);
});
test("bonus engrams are limited to unlocked orbit tiers and simulation is reproducible",async()=>{
  const {request}=fixture();const data={...await (await request("/api/dev/orbit-concept")).json(),bonusEngramChance:1};
  const state=completeAvailableObjectives(data,createOrbitPreview(data,1));
  const next=advanceOrbitPreview(data,state,240);
  assert.deepEqual(next.stock.engrams,{inner:2,central:0,outer:0});
  assert.deepEqual(next,advanceOrbitPreview(data,state,240));
  assert.equal(stockTotal(state.stock),0);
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
  assert.match(ui,/<ExplorationCard key=\{resetKey\} data=\{data\} state=\{state\} onClaim=\{claim\}/);
  assert.match(ui,/<NextObjective data=\{data\} state=\{state\} onComplete=\{onComplete\}/);
  assert.doesNotMatch(ui,/Complete available objectives|function Destinations|orbit-destination-grid|orbit-panel/);
  assert.match(ui,/getExplorationCrateIcon/);
  assert.match(ui,/getExplorationEngramIcon/);
  assert.match(ui,/objective.anyPatrolMinutes\+" minutes in any Destiny 2 patrol"/);
  assert.match(ui,/objective.destinationMinutes\+" minutes in "\+objective.name\+" in Destiny 2"/);
  assert.match(ui,/disabled=\{!objective.canUnlock\}/);
  assert.match(ui,/Ship Cargo FULL/);
  assert.doesNotMatch(ui,/OrbitCard|orbit-card-grid|orbit-card-destinations/);
  assert.match(ui,/orbit-preview-mobile/);
  assert.match(read("src/react-app/pages/Activities.tsx"),/data.canManageDestinyLinks && <button[^>]*onClick=\{\(\)=>window.location.assign\("\/activities\/orbits"\)\}/);
});


test("the 15 exploration icons use the exact case-sensitive PNG keys in R2",()=>{
  const keys=[];
  for(const rarity of ["uncommon","rare","legendary"]){
    for(const kind of ["armor","currency","random","weapon"]){
      const url=new URL(getExplorationCrateIcon(rarity,kind));
      assert.equal(url.origin,"https://assets.discordiny.com");
      keys.push(decodeURIComponent(url.pathname));
    }
  }
  for(const id of ["inner","central","outer"]){
    const url=new URL(getExplorationEngramIcon(id));
    assert.equal(url.origin,"https://assets.discordiny.com");
    keys.push(decodeURIComponent(url.pathname));
  }
  assert.deepEqual(keys.sort(),[
    "Central Engram.png","Inner Engram.png","Outer Engram.png",
    "LEGENDARY Armor Material Crate.png","LEGENDARY Currency Crate.png","LEGENDARY Random Material Crate.png","LEGENDARY Weapon Material Crate.png",
    "RARE Armor Material Crate.png","RARE Currency Crate.png","RARE Random Material Crate.png","RARE Weapon Material Crate.png",
    "UNCOMMON Armor Material Crate.png","UNCOMMON Currency Crate.png","UNCOMMON Random Material Crate.png","UNCOMMON Weapon Material Crate.png"
  ].map(name=>"/icons/exploration/"+name).sort());
});


test("crate credit simulation stays near legacy high-level balances and respects original material gates",async()=>{
  const {request}=fixture();const data=await (await request("/api/dev/orbit-concept")).json();
  const original=originalOrbitClaim(75,86400);
  assert.deepEqual(original,{Glimmer:250000,"Enhancement Core":1000,"Enhancement Prism":750,"Ascendant Shard":500,"Ascendant Alloy":500,XP:150000,"Weapon Token":6});
  assert.equal(expectedCrateContents("uncommon","weapon",1)["Enhancement Prism"],undefined);
  assert.equal(expectedCrateContents("legendary","weapon",75)["Enhancement Core"],0.4);
  const state=advanceOrbitPreview(data,completeAvailableObjectives(data,createOrbitPreview(data,75)),86400);
  const result=simulateOrbitClaim(data,state,[]);
  for(const name of ["Glimmer","Enhancement Core","Enhancement Prism","Ascendant Shard","Ascendant Alloy"]){
    assert.ok(result.rewards[name]>original[name]*1.03&&result.rewards[name]<original[name]*1.31,name+" stays around 1.17x legacy after removing one destination");
  }
  assert.equal(result.rewards.XP,150000);
  assert.equal(result.guaranteedTokens,6);
  assert.deepEqual(result,simulateOrbitClaim(data,state,[]),"Deterministic opening, no mutations");
  const low=advanceOrbitPreview(data,completeAvailableObjectives(data,createOrbitPreview(data,1)),86400);
  const lowResult=simulateOrbitClaim(data,low,[]);
  assert.equal(lowResult.rewards["Enhancement Prism"],undefined);
  assert.equal(lowResult.rewards["Ascendant Shard"],undefined);
  assert.equal(lowResult.rewards["Ascendant Alloy"],undefined);
});
test("engrams only use their own orbit pool, never repeat weapons, and completed collections always yield tokens",async()=>{
  const {request}=fixture();const data=await (await request("/api/dev/orbit-concept")).json();
  let state=completeAvailableObjectives(data,createOrbitPreview(data,75));
  state={...state,stock:{...state.stock,engrams:{inner:40,central:40,outer:40}}};
  // Even if an event weapon appears in the input catalog, it cannot drop.
  data.weapons.push({name:"Event Test",source:"plaguelands",rarity:"legendary",owned:false});
  const receipt=simulateOrbitClaim(data,state,[]);
  assert.deepEqual(receipt.weapons.map(w=>[w.orbit,w.source]),[["inner","cosmodrome"],["inner","cosmodrome"],["central","nessus"],["outer","neomuna"]]);
  assert.equal(new Set(receipt.weapons.map(w=>w.name)).size,4);
  assert.equal(receipt.engramTokens,116);
  assert.equal(receipt.rewards["Weapon Token"],116);
  const owned=data.weapons.map(w=>w.name);
  const completed=simulateOrbitClaim(data,state,owned);
  assert.equal(completed.engramTokens,120);
  assert.equal(completed.weapons.length,0);
  const onlyInner={...state,stock:{...state.stock,engrams:{inner:3,central:0,outer:0}}};
  const inner=simulateOrbitClaim(data,onlyInner,owned.filter(name=>name.startsWith("Inner")));
  assert.equal(inner.engramTokens,3);
  assert.equal(inner.weapons.length,0,"Must not fall back into Central or Outer");
  const missing=simulateOrbitClaim({...data,weapons:[]},state,[]);
  assert.equal(missing.engramTokens,0);
  assert.deepEqual(missing.unopened,{inner:40,central:40,outer:40});
});

test("cargo opening uses the highest collected rarity and actual crate type, with engram and token fallbacks",()=>{
  const stock=emptyOrbitStock();
  stock.tokens=1;
  assert.deepEqual(getExplorationOpeningVisual(stock),{type:"token",tone:"token",url:null});
  stock.engrams.inner=2;
  stock.engrams.outer=1;
  assert.deepEqual(getExplorationOpeningVisual(stock),{type:"engram",tone:"outer",url:getExplorationEngramIcon("outer")});
  stock.crates.uncommon.random=100;
  assert.deepEqual(getExplorationOpeningVisual(stock),{type:"crate",tone:"uncommon",url:getExplorationCrateIcon("uncommon","random")});
  stock.crates.rare.currency=2;
  assert.deepEqual(getExplorationOpeningVisual(stock),{type:"crate",tone:"rare",url:getExplorationCrateIcon("rare","currency")});
  stock.crates.legendary.weapon=3;
  stock.crates.legendary.armor=5;
  assert.deepEqual(getExplorationOpeningVisual(stock),{type:"crate",tone:"legendary",url:getExplorationCrateIcon("legendary","armor")});
});

test("cargo opening locks repeat claims and reveals every engram weapon using its actual source and variant artwork",()=>{
  const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
  const ui=read("src/react-app/pages/OrbitConcept.tsx");
  const css=read("src/react-app/pages/OrbitConcept.css");
  assert.match(ui,/findWeaponIcon\(weapon.source,weapon.name\)/);
  assert.match(ui,/getWeaponImage\(weapon.name\)/);
  assert.match(ui,/receipt.weapons.map\(\(weapon,index\)/);
  assert.match(ui,/<WeaponRevealIcon weapon=\{weapon\}/);
  assert.match(ui,/orbit-sim-weapon-card.*weapon.adept\?" adept"/);
  assert.match(ui,/if\(openingLock.current\|\|!stockTotal\(state.stock\)\)return/);
  assert.match(ui,/disabled=\{opening\}/);
  assert.match(ui,/opening&&receipt\?<CargoOpening/);
  assert.match(ui,/window.clearTimeout\(timer\)/);
  assert.match(ui,/onClick=\{onFinish\} autoFocus>Skip/);
  assert.match(css,/@keyframes orbit-opening-lid/);
  assert.match(css,/@keyframes orbit-opening-flare/);
  assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
});

test("each orbit engram rolls approximately 25% weapon or 75% token while weapons remain",async()=>{
  const {request}=fixture();const data=await (await request("/api/dev/orbit-concept")).json();
  assert.equal(ENGRAM_WEAPON_CHANCE,.25);
  const state=completeAvailableObjectives(data,createOrbitPreview(data,75));
  for(const id of ["inner","central","outer"]){
    let weapons=0,tokens=0;
    for(let i=0;i<2000;i++){
      const stock=emptyOrbitStock();stock.engrams[id]=1;
      const rolled=simulateOrbitClaim(data,{...state,seed:Math.imul(i+1,2654435761)>>>0,stock},[]);
      assert.equal(rolled.weapons.length+rolled.engramTokens,1);
      assert.ok(rolled.weapons.every(w=>w.orbit===id));
      weapons+=rolled.weapons.length;tokens+=rolled.engramTokens;
    }
    assert.ok(weapons>=450&&weapons<=550,id+" weapon rolls: "+weapons);
    assert.equal(tokens,2000-weapons);
  }
});
test("Plaguelands remains a Vault Event collection, but cannot be traveled to or explored",()=>{
  assert.equal(VAULT_CATEGORIES.find(c=>c.slug==="events").activities.find(a=>a.slug==="plaguelands").weaponSource,"plaguelands");
  assert.ok(!VAULT_CATEGORIES.find(c=>c.slug==="destinations").activities.some(a=>a.weaponSource==="plaguelands"));
  assert.equal(EXPLORATION_DESTINATIONS.length,9);
  assert.equal(isExplorationDestination("Plaguelands"),false);
  assert.equal(activeExplorationDestination("Plaguelands"),"Cosmodrome");
  assert.equal(activeExplorationDestination(" PLAGUELANDS "),"Cosmodrome");
  assert.equal(activeExplorationDestination("Pale Heart"),"Pale Heart");
  const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
  const worker=read("src/worker/index.ts");
  assert.ok(worker.includes("if (!isExplorationDestination(body.destination))"));
  assert.ok(worker.includes("const explorationDestination = activeExplorationDestination(profile.zone)"));
  assert.ok(worker.includes("const destinationSource = explorationDestination.toLowerCase()"));
  assert.ok(worker.includes('Events: ["plaguelands"]'));
  for(const page of ["Home","Activities","Profile"]){
    assert.ok(read("src/react-app/pages/"+page+".tsx").includes("EXPLORATION_DESTINATIONS"));
  }
});

test("claim completion reveals one local total per resource and a dismissible modal for every simulated weapon",()=>{
  const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
  const ui=read("src/react-app/pages/OrbitConcept.tsx");
  const css=read("src/react-app/pages/OrbitConcept.css");
  assert.ok(ui.includes("pendingPopup.current=result"));
  assert.ok(ui.includes("if(!openingLock.current)return"));
  assert.ok(ui.includes("pendingPopup.current=null"));
  assert.ok(ui.includes("<SimulatedClaimPopups key={popups.id} receipt={popups.receipt}/>"));
  assert.ok(ui.includes("Object.entries(receipt.rewards).filter"));
  assert.ok(ui.includes("+{format(amount)} {name}"));
  assert.ok(ui.includes('name==="XP"?getUiIcon("progression/xp.png")'));
  assert.ok(ui.includes("node.showModal()"));
  assert.ok(ui.includes("receipt.weapons.map((weapon,index)=><article"));
  assert.ok(ui.includes("MATERIAL_IDLE_MS+MATERIAL_FADE_MS"));
  assert.ok(ui.includes("SIMULATED LOOT"));
  assert.doesNotMatch(ui,/showActivityLoot|discordiny-tracker-loot|\/api\/game\/explore\/claim|\/api\/game\/activity\/feed/);
  assert.ok(css.includes(".orbit-sim-loot-rail{"));
  assert.ok(css.includes(".orbit-sim-weapon-card.adept"));
});

test("every complete four-hour interval grants one guaranteed token, up to six per cargo",async()=>{
  const {request}=fixture();const data=await (await request("/api/dev/orbit-concept")).json();
  let state=completeAvailableObjectives(data,createOrbitPreview(data,1));
  for(let n=1;n<=6;n++){
    state=advanceOrbitPreview(data,state,14400-1);assert.equal(state.stock.tokens,n-1);
    state=advanceOrbitPreview(data,state,1);assert.equal(state.stock.tokens,n);
  }
  assert.equal(advanceOrbitPreview(data,state,14400).stock.tokens,6);
  assert.equal(simulateOrbitClaim(data,state,[]).guaranteedTokens,6);
  const next=claimOrbitPreview(state);
  assert.equal(advanceOrbitPreview(data,next,14399).stock.tokens,0);
  assert.equal(advanceOrbitPreview(data,next,14400).stock.tokens,1);
});

test("patrol boosts round each verified report down, respect unlocks, and never advance passive timers",async()=>{
  const {request}=fixture();const data=await (await request("/api/dev/orbit-concept")).json();
  assert.equal((await request("/api/dev/orbit-concept/patrol-credits")).status,200);
  assert.deepEqual([0,119,120,419].map(patrolCycles),[0,0,1,3]);
  data.patrolCredits=[{destination:"cosmodrome",cycles:3,seconds:419,reports:1},{destination:"neomuna",cycles:2,seconds:240,reports:1}];
  let state=createOrbitPreview(data,100);
  assert.equal(applyPatrolBoost(data,state),state);
  state=completeObjective(data,state,"cosmodrome");
  assert.equal(availablePatrolBoost(data,state)[0].available,3);
  state=applyPatrolBoost(data,state);
  assert.equal(crateTotal(state.stock),3);
  assert.equal(state.elapsedSeconds,0);assert.equal(state.stock.tokens,0);
  assert.deepEqual(state.engramProgress,{inner:0,central:0,outer:0});
  assert.equal(applyPatrolBoost(data,state),state);
  state=claimOrbitPreview(state);assert.equal(state.patrolApplied.cosmodrome,3);
  state=completeAvailableObjectives(data,state);
  const capped={...state,elapsedSeconds:86400};
  assert.equal(applyPatrolBoost(data,capped),capped);
  state=applyPatrolBoost(data,state);
  assert.equal(state.patrolApplied.neomuna,2);
  assert.equal(Object.values(state.stock.crates.uncommon).reduce((a,b)=>a+b,0),2);
  assert.equal(Object.values(state.stock.crates.rare).reduce((a,b)=>a+b,0),2);
  assert.equal(state.elapsedSeconds,0);
});

test("claim loot stays in popups and opening animation overlays the unchanged cargo card",()=>{
  const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
  const ui=read("src/react-app/pages/OrbitConcept.tsx"),css=read("src/react-app/pages/OrbitConcept.css");
  const card=ui.slice(ui.indexOf("function ExplorationCard("),ui.indexOf("function Simulator("));
  assert.doesNotMatch(card,/ClaimedRewards|orbit-claim-summary|orbit-claim-actions|View claimed crates|Compare original/);
  assert.match(card,/const stock=state.stock/);
  assert.match(card,/className="orbit-card-content" inert=\{opening\}/);
  assert.match(card,/<StockTiles[\s\S]*<NextObjective[\s\S]*<\/div>\s*\{opening&&receipt\?<CargoOpening/);
  assert.match(css,/\.orbit-exploration-card\{[^}]*position:relative/);
  assert.match(css,/\.orbit-cargo-opening\{[^}]*position:absolute;inset:0/);
  assert.match(ui,/setOpening\(false\);setReceipt\(null\)/);
  assert.match(ui,/unopened.*retained/);
  assert.match(ui,/No whole material units this claim/);
});

test("objective uses verified destination playtime (not rounded crate cycles) and atomically spends a simulated wallet",async()=>{
  const {request}=fixture();const data=await (await request("/api/dev/orbit-concept")).json();
  data.weaponTokens=1;
  data.patrolCredits=[{destination:"cosmodrome",seconds:599,cycles:1,reports:2},{destination:"edz",seconds:600,cycles:4,reports:2}];
  let state=createOrbitPreview(data,0);
  assert.equal(orbitUnlocks(data,state).nextObjective.patrolSeconds,599);
  assert.equal(unlockOrbitDestination(data,state,"cosmodrome"),state,"Level still required");
  state=changeOrbitPreviewLevel(state,100);
  assert.equal(unlockOrbitDestination(data,state,"cosmodrome"),state,"One second short");
  assert.equal(unlockOrbitDestination(data,state,"edz"),state,"No skipping even with enough patrol time");
  assert.equal(simulateOrbitPatrol(data,state,"edz",600),state,"Owner simulation also respects sequential gate");
  const verified={...data,patrolCredits:[{...data.patrolCredits[0],seconds:600},data.patrolCredits[1]]};
  assert.equal(orbitUnlocks(verified,state).nextObjective.canUnlock,true);
  state=unlockOrbitDestination(verified,state,"cosmodrome");
  assert.equal(state.weaponTokens,0);
  assert.equal(orbitUnlocks(verified,state).nextObjective.patrolReady,true);
  assert.equal(orbitUnlocks(verified,state).nextObjective.tokenReady,false);
  assert.equal(unlockOrbitDestination(verified,state,"edz"),state);
  const claims=advanceOrbitPreview(verified,state,14400);
  const result=simulateOrbitClaim(verified,claims,[]);
  state=claimOrbitPreview(claims,result.rewards["Weapon Token"]??0);
  assert.equal(state.weaponTokens,result.rewards["Weapon Token"]);
  state=changeOrbitPreviewTokens(state,2);
  state=unlockOrbitDestination(verified,state,"edz");
  assert.equal(state.weaponTokens,0);
  assert.equal(unlockOrbitDestination(verified,state,"edz"),state);
  assert.deepEqual(state.completed,["cosmodrome","edz"]);
  assert.deepEqual(state.simulatedPatrolSeconds,{});
  assert.equal(availablePatrolBoost(verified,state).reduce((sum,c)=>sum+c.available,0),5);
});

test("owner patrol simulation cannot invent bonus crates or ignore token requirements",async()=>{
  const {request}=fixture();const data=await (await request("/api/dev/orbit-concept")).json();data.weaponTokens=0;
  let state=createOrbitPreview(data,100);
  state=simulateOrbitPatrol(data,state,"cosmodrome",10000);
  assert.equal(state.simulatedPatrolSeconds.cosmodrome,600);
  assert.equal(stockTotal(state.stock),0);
  assert.equal(unlockOrbitDestination(data,state,"cosmodrome"),state);
  state=changeOrbitPreviewTokens(state,1);
  state=unlockOrbitDestination(data,state,"cosmodrome");
  assert.equal(state.weaponTokens,0);
  assert.deepEqual(availablePatrolBoost(data,state),[]);
  assert.equal(applyPatrolBoost(data,state),state);
  assert.equal(createOrbitPreview(data).weaponTokens,0,"Reset restores the original wallet snapshot");
});

test("general patrol minutes are cumulative, include unmapped time once, and do not replace the destination objective",async()=>{
  const {request}=fixture();const data=await (await request("/api/dev/orbit-concept")).json();
  data.patrolCredits=[{destination:"",seconds:3600,cycles:0,reports:2},{destination:"cosmodrome",seconds:599,cycles:4,reports:1}];
  let state=createOrbitPreview(data,100);
  let next=orbitUnlocks(data,state).nextObjective;
  assert.equal(next.anyPatrolSeconds,4199);assert.equal(next.anyPatrolReady,true);
  assert.equal(next.patrolReady,false);assert.equal(unlockOrbitDestination(data,state,"cosmodrome"),state);
  const completed=simulateOrbitObjectives(data,state,"cosmodrome");
  assert.equal(completed.simulatedPatrolSeconds.cosmodrome,1);
  assert.equal(completed.simulatedAnyPatrolSeconds,0);
  state=unlockOrbitDestination(data,completed,"cosmodrome");
  assert.equal(state.weaponTokens,99);
  assert.equal(availablePatrolBoost(data,state).reduce((sum,c)=>sum+c.available,0),4,"Unmapped patrol time cannot award crate cycles");
  next=orbitUnlocks(data,state).nextObjective;
  assert.equal(next.source,"edz");assert.equal(next.anyPatrolSeconds,4200);
  assert.equal(next.patrolSeconds,0);assert.equal(next.canUnlock,false);
  // Real mapped patrols can satisfy both objectives simultaneously.
  data.patrolCredits.push({destination:"edz",seconds:600,cycles:5,reports:1});
  assert.equal(orbitUnlocks(data,state).nextObjective.canUnlock,true);
  state=unlockOrbitDestination(data,state,"edz");
  assert.equal(state.weaponTokens,97);
  assert.equal(orbitUnlocks(data,state).nextObjective.anyPatrolSeconds,4800);
});

test("simulate completed patrol objectives fills both requirements and spends tokens only on unlock",async()=>{
  const {request}=fixture();const data=await (await request("/api/dev/orbit-concept")).json();
  // Test a deliberately higher general threshold to exercise the separate
  // general-only completion path even when normal thresholds are lower.
  data.orbits[0].destinations[0].anyPatrolMinutes=15;
  let state=createOrbitPreview(data,100);state=simulateOrbitPatrol(data,state,"cosmodrome",300,"any");
  assert.equal(state.simulatedAnyPatrolSeconds,300);
  assert.equal(orbitUnlocks(data,state).nextObjective.patrolSeconds,0);
  state=simulateOrbitPatrol(data,state,"cosmodrome",300);
  assert.equal(orbitUnlocks(data,state).nextObjective.anyPatrolSeconds,600);
  state=simulateOrbitObjectives(data,state,"cosmodrome");
  assert.equal(state.simulatedPatrolSeconds.cosmodrome,600);
  assert.equal(state.simulatedAnyPatrolSeconds,300);
  assert.equal(orbitUnlocks(data,state).nextObjective.objectivesReady,true);
  assert.equal(state.weaponTokens,100);
  assert.equal(stockTotal(state.stock),0);
  state=unlockOrbitDestination(data,state,"cosmodrome");
  assert.equal(state.weaponTokens,99);
  assert.deepEqual(availablePatrolBoost(data,state),[]);
});

test("exploration preview puts the objective next to cargo on wide cards and stacks it at narrow widths",()=>{
  const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
  const ui=read("src/react-app/pages/OrbitConcept.tsx"),css=read("src/react-app/pages/OrbitConcept.css");
  const card=ui.slice(ui.indexOf("function ExplorationCard("),ui.indexOf("function Simulator("));
  assert.match(card,/className="orbit-card-content" inert=\{opening\}>\s*<div className="orbit-cargo-column">[\s\S]*<StockTiles[\s\S]*orbit-patrol-boost[\s\S]*<\/div>\s*<NextObjective/);
  assert.match(css,/\.orbit-card-content\{display:grid;grid-template-columns:minmax\(0,1fr\)/);
  assert.match(css,/@container\(min-width:540px\)\{\s*\.orbit-card-content\{grid-template-columns:minmax\(0,1\.55fr\) minmax\(0,1fr\)/);
  assert.match(css,/\.orbit-preview-scene\.orbit-preview-mobile\{width:min\(390px,100%\)/);
  assert.match(css,/\.orbit-surface-activities\.orbit-preview-mobile \.orbit-preview-row\{grid-template-columns:minmax\(0,1fr\) minmax\(75px,\.37fr\);gap:6px/);
  assert.match(css,/\.orbit-surface-activities \.orbit-preview-row\{grid-template-columns:minmax\(0,1fr\) minmax\(210px,\.34fr\);gap:16px/);
  assert.match(css,/\.orbit-surface-home \.orbit-preview-row\{grid-template-columns:minmax\(0,1\.2fr\) minmax\(0,1fr\);gap:18px/);
  assert.match(css,/\.orbit-surface-home\{--orbit-slot-height:260px/);
  assert.match(ui,/setSurface\("activities"\)/);
  assert.match(ui,/setSurface\("home"\)/);
  assert.match(ui,/aria-label=\{description\}/);
  assert.match(ui,/Refresh verified patrol progress/);
  assert.match(css,/\.orbit-cargo-opening\{[^}]*position:absolute;inset:0/);
});

test("mobile exploration collapses objectives, preserves accessible progress and uses one row of cargo counts",()=>{
  const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
  const ui=read("src/react-app/pages/OrbitConcept.tsx"),css=read("src/react-app/pages/OrbitConcept.css");
  assert.match(ui,/useState<string\|null>\(null\)/);
  assert.match(ui,/aria-expanded=\{expanded\} aria-controls=\{detailsId\}/);
  assert.match(ui,/setExpandedSource\(expanded\?null:objective.source\)/);
  assert.match(ui,/className="orbit-objective-mobile-counts"/);
  assert.match(ui,/className="orbit-objective-details" id=\{detailsId\}/);
  assert.match(ui,/disabled=\{!objective.canUnlock\}/);
  assert.match(ui,/aria-label=\{title\(rarity\)\+" crates: "\+format\(amount\)\}/);
  assert.match(css,/\.orbit-objective-details\{display:contents\}/);
  const mobile=css.slice(css.indexOf("@container(max-width:539px)"));
  assert.match(mobile,/\.orbit-stock-tiles\{grid-template-columns:repeat\(7,minmax\(0,1fr\)\)/);
  assert.match(mobile,/\.orbit-stock-tile small\{display:none\}/);
  assert.match(mobile,/\.orbit-objective-details\{display:none\}/);
  assert.match(mobile,/\[data-expanded="true"\] \.orbit-objective-details\{display:grid/);
});

test("mobile objective toggle spans the card instead of inheriting the unlock action's width limit",()=>{
  const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
  const css=read("src/react-app/pages/OrbitConcept.css"),ui=read("src/react-app/pages/OrbitConcept.tsx");
  assert.doesNotMatch(css,/\.orbit-concept-shell \.orbit-next-objective button\{/);
  assert.match(css,/\.orbit-concept-shell \.orbit-objective-mobile-toggle\{display:grid;grid-template-columns:minmax\(0,1fr\) 18px;[^}]*min-width:0;max-width:none;width:100%;[^}]*text-align:left/);
  assert.match(css,/\.orbit-objective-mobile-title>b\{[^}]*overflow-wrap:break-word;word-break:normal/);
  assert.match(css,/\.orbit-surface-activities\.orbit-preview-mobile \.orbit-card-foot>button\{flex-shrink:0\}/);
  assert.match(ui,/"Unlock to begin"\}<\/span><button[^>]*className="orbit-tracker-toggle"/);
});
