import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {orbitData} from "../src/worker/game/orbit-exploration.ts";
import {patrolCycles} from "../src/shared/patrol-exploration.ts";
import {availablePatrolBoost,applyPatrolBoost,emptyOrbitStock,createOrbitPreview,changeOrbitPreviewLevel,advanceOrbitPreview,orbitUnlocks,unlockOrbitDestination,simulateOrbitPatrol,simulateOrbitObjectives,changeOrbitPreviewTokens,claimOrbitPreview,crateTotal,stockTotal} from "../src/shared/orbit-concept.ts";
import {ENGRAM_WEAPON_CHANCE,ENGRAM_TOKEN_REWARDS,rollEngramTokenReward,simulateOrbitClaim,originalOrbitClaim,expectedCrateContents} from "../src/shared/orbit-crate-rewards.ts";
import {getExplorationCrateIcon,getExplorationEngramIcon,getExplorationOpeningVisual} from "../src/react-app/lib/explorationIcons.ts";
import {EXPLORATION_DESTINATIONS,EXPLORATION_TOKEN_INTERVAL_SECONDS,activeExplorationDestination,isExplorationDestination} from "../src/shared/exploration-rewards.ts";
import {VAULT_CATEGORIES} from "../src/shared/vault-categories.ts";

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
  return orbitData(147,100,[],[
    {name:"Inner Test",source:"cosmodrome",rarity:"legendary",owned:true},
    {name:"Inner Test (Adept)",source:"cosmodrome",rarity:"adept",owned:false},
    {name:"Central Test",source:"nessus",rarity:"legendary",owned:false},
    {name:"Outer Test",source:"neomuna",rarity:"legendary",owned:false},
  ]);
}
test("live exploration orbit definitions retain the approved levels, patrol minutes, token costs and rarity odds",()=>{
  const data=fixture();
  assert.equal(data.level,147);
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
});
test("destination unlocks require level, patrol time and token cost, and each orbit extends the previous pools",async()=>{
  const data=fixture();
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
  const data=fixture();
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
  const data=fixture();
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
  const data=fixture();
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
  const data={...fixture(),bonusEngramChance:0};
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
  const data={...fixture(),bonusEngramChance:1};
  const state=completeAvailableObjectives(data,createOrbitPreview(data,1));
  const next=advanceOrbitPreview(data,state,240);
  assert.deepEqual(next.stock.engrams,{inner:2,central:0,outer:0});
  assert.deepEqual(next,advanceOrbitPreview(data,state,240));
  assert.equal(stockTotal(state.stock),0);
});
test("Beta mounts live exploration on both pages and removes the private simulator routes",()=>{
  const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
  const config=JSON.parse(read("wrangler.beta.json"));
  assert.ok(!config.assets.run_worker_first.includes("/activities/orbits"));
  const worker=read("src/worker/index.ts");
  assert.match(worker,/registerOrbitExplorationRoutes\(app,request=>betaPlayerRequests.get\(request\)\?\?null\)/);
  assert.doesNotMatch(worker,/registerOrbitConceptRoutes/);
  const ui=read("src/react-app/components/OrbitExploration.tsx");
  assert.match(ui,/fetch\("\/api\/game\/orbits"/);
  assert.doesNotMatch(ui,/api\/dev\/orbit-concept|simulateOrbitClaim|simulateOrbitObjectives|setMobile|Complete available objectives/);
  assert.match(ui,/getExplorationCrateIcon/);
  assert.match(ui,/getExplorationEngramIcon/);
  assert.match(ui,/disabled=\{busy\|\|!objective.canUnlock\}/);
  assert.match(ui,/Ship Cargo FULL/);
  assert.match(read("src/react-app/pages/Activities.tsx"),/<OrbitExploration surface="activities"/);
  assert.match(read("src/react-app/pages/Home.tsx"),/<OrbitExploration surface="home"/);
  assert.doesNotMatch(read("src/react-app/pages/Activities.tsx"),/Orbital Exploration Concept/);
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
  const data=fixture();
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
  const data=fixture();
  let state=completeAvailableObjectives(data,createOrbitPreview(data,75));
  state={...state,stock:{...state.stock,engrams:{inner:40,central:40,outer:40}}};
  // Even if an event weapon appears in the input catalog, it cannot drop.
  data.weapons.push({name:"Event Test",source:"plaguelands",rarity:"legendary",owned:false});
  const receipt=simulateOrbitClaim(data,state,[]);
  assert.deepEqual(receipt.weapons.map(w=>[w.orbit,w.source]),[["inner","cosmodrome"],["inner","cosmodrome"],["central","nessus"],["outer","neomuna"]]);
  assert.equal(new Set(receipt.weapons.map(w=>w.name)).size,4);
  assert.ok(receipt.engramTokens>=116&&receipt.engramTokens<=116*3);
  assert.equal(receipt.rewards["Weapon Token"],receipt.engramTokens);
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

test("Inner-only cargo cannot open Central or Outer engrams even if they are present in stored cargo",()=>{
  const data=fixture();
  data.weapons.push({name:"Dreaming Test",source:"dreaming city",rarity:"legendary",owned:false});
  const state={...createOrbitPreview(data,75),completed:["cosmodrome","edz"]};
  state.stock.engrams={inner:20,central:20,outer:20};
  const receipt=simulateOrbitClaim(data,state,[]);
  assert.equal(receipt.weapons.length,2);
  assert.ok(receipt.weapons.every(weapon=>weapon.orbit==="inner"&&weapon.source==="cosmodrome"));
  assert.deepEqual(receipt.unopened,{inner:0,central:20,outer:20});
  assert.ok(receipt.engramTokens>=18&&receipt.engramTokens<=54);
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
  const ui=read("src/react-app/components/OrbitExploration.tsx");
  const css=read("src/react-app/components/OrbitExploration.css");
  assert.match(ui,/findWeaponIcon\(weapon.source,weapon.name\)/);
  assert.match(ui,/getWeaponImage\(weapon.name\)/);
  assert.match(ui,/receipt.weapons.map\(\(weapon,index\)/);
  assert.match(ui,/<WeaponRevealIcon weapon=\{weapon\}/);
  assert.match(ui,/orbit-weapon-card.*weapon.adept\?" adept"/);
  assert.match(ui,/if\(lock.current\|\|!snapshot\)return/);
  assert.match(ui,/disabled=\{busy\|\|!stockTotal\(state.stock\)\}/);
  assert.match(ui,/onClaim=\{\(\)=>void mutate\("claim"\)\}/);
  assert.match(ui,/onLegacyClaim=\{\(\)=>void mutate\("legacy-claim"\)\}/);
  assert.match(ui,/CLAIM LEGACY/);
  assert.match(ui,/legacyConfirmed:true/);
  assert.doesNotMatch(ui,/mutate\(snapshot.legacySeconds\?/);
  assert.match(ui,/opening&&receipt\?<CargoOpening/);
  assert.match(ui,/window.clearTimeout\(timer\)/);
  assert.match(ui,/onClick=\{onFinish\} autoFocus>Skip/);
  assert.match(css,/@keyframes orbit-opening-lid/);
  assert.match(css,/@keyframes orbit-opening-flare/);
  assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
});

test("engram token quantity rolls have exact 70/25/5 boundaries",()=>{
  assert.deepEqual(ENGRAM_TOKEN_REWARDS,[{amount:1,chance:.7},{amount:2,chance:.25},{amount:3,chance:.05}]);
  for(const [roll,amount] of [[0,1],[.699999,1],[.7,2],[.949999,2],[.95,3],[.999999,3]])assert.equal(rollEngramTokenReward(()=>roll),amount);
});
test("each orbit engram rolls approximately 35% weapon or 65% token with 70/25/5 quantity odds",()=>{
  const data=fixture();
  assert.equal(ENGRAM_WEAPON_CHANCE,.35);
  const state=completeAvailableObjectives(data,createOrbitPreview(data,75));
  for(const id of ["inner","central","outer"]){
    let weapons=0;const tokens=[0,0,0,0];
    const trials=10000;
    for(let i=0;i<trials;i++){
      const stock=emptyOrbitStock();stock.engrams[id]=1;
      const rolled=simulateOrbitClaim(data,{...state,seed:Math.imul(i+1,2654435761)>>>0,stock},[]);
      assert.ok(rolled.weapons.length===1?rolled.engramTokens===0:rolled.engramTokens>=1&&rolled.engramTokens<=3);
      assert.ok(rolled.weapons.every(w=>w.orbit===id));
      weapons+=rolled.weapons.length;if(rolled.engramTokens)tokens[rolled.engramTokens]++;
      assert.equal(rolled.rewards["Weapon Token"]??0,rolled.engramTokens);
    }
    assert.ok(weapons>=3400&&weapons<=3600,id+" weapon rolls: "+weapons);
    const total=tokens[1]+tokens[2]+tokens[3];
    assert.equal(total,trials-weapons);
    for(const {amount,chance} of ENGRAM_TOKEN_REWARDS)assert.ok(Math.abs(tokens[amount]/total-chance)<.025,id+" token amount "+amount+": "+tokens[amount]/total);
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

test("live claim completion sends totals to the shared activity HUD and reveals every weapon",()=>{
  const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
  const ui=read("src/react-app/components/OrbitExploration.tsx"),css=read("src/react-app/components/OrbitExploration.css");
  assert.match(ui,/showActivityLoot\(\{weapons:\[\],materials,xp,source:/);
  assert.match(ui,/node.showModal\(\)/);
  assert.match(ui,/receipt.weapons.map\(\(weapon,index\)=><article/);
  assert.match(ui,/<WeaponReveal receipt=\{reveal.receipt\}/);
  assert.doesNotMatch(ui,/SIMULATED LOOT|SimulatedClaimPopups/);
  assert.ok(css.includes(".orbit-weapon-card.adept"));
});
test("every complete four-hour interval grants one guaranteed token, up to six per cargo",async()=>{
  const data=fixture();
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
  const data=fixture();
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
  const ui=read("src/react-app/components/OrbitExploration.tsx"),css=read("src/react-app/components/OrbitExploration.css");
  const card=ui.slice(ui.indexOf("function ExplorationCard("),ui.indexOf("type Props="));
  assert.doesNotMatch(card,/ClaimedRewards|orbit-claim-summary|orbit-claim-actions|View claimed crates|Compare original/);
  assert.match(card,/const stock=state.stock/);
  assert.match(card,/className="orbit-card-content" inert=\{opening\}/);
  assert.match(card,/<StockTiles[\s\S]*<NextObjective[\s\S]*<\/div>[\s\S]*\{opening&&receipt\?<CargoOpening/);
  assert.match(css,/\.orbit-exploration-card\{[^}]*position:relative/);
  assert.match(css,/\.orbit-cargo-opening\{[^}]*position:absolute;inset:0/);
  assert.match(ui,/setOpening\(null\)/);
  assert.match(ui,/unopened engrams retained/);
  assert.match(ui,/No whole reward units from this cargo/);
});

test("objective uses verified destination playtime (not rounded crate cycles) and atomically spends a simulated wallet",async()=>{
  const data=fixture();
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
  const data=fixture();data.weaponTokens=0;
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
  const data=fixture();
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
  const data=fixture();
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
  const ui=read("src/react-app/components/OrbitExploration.tsx"),css=read("src/react-app/components/OrbitExploration.css");
  const card=ui.slice(ui.indexOf("function ExplorationCard("),ui.indexOf("type Props="));
  assert.match(card,/className="orbit-card-content" inert=\{opening\}>\s*<div className="orbit-cargo-column">[\s\S]*<StockTiles[\s\S]*orbit-patrol-boost[\s\S]*<\/div>\s*<NextObjective/);
  assert.match(css,/\.orbit-card-content\{display:grid;grid-template-columns:minmax\(0,1fr\)/);
  assert.match(css,/@container\(min-width:540px\)\{\s*\.orbit-card-content\{grid-template-columns:minmax\(0,1\.55fr\) minmax\(0,1fr\)/);
  assert.match(css,/\.orbit-surface-home\{--orbit-slot-height:260px/);
  assert.match(ui,/aria-label=\{description\}/);
  assert.match(ui,/Refresh verified patrol progress/);
  assert.match(css,/\.orbit-cargo-opening\{[^}]*position:absolute;inset:0/);
});

test("mobile exploration collapses objectives, preserves accessible progress and uses one row of cargo counts",()=>{
  const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
  const ui=read("src/react-app/components/OrbitExploration.tsx"),css=read("src/react-app/components/OrbitExploration.css");
  assert.match(ui,/useState<string\|null>\(null\)/);
  assert.match(ui,/aria-expanded=\{expanded\} aria-controls=\{detailsId\}/);
  assert.match(ui,/setExpandedSource\(expanded\?null:objective.source\)/);
  assert.match(ui,/className="orbit-objective-mobile-counts"/);
  assert.match(ui,/className="orbit-objective-details" id=\{detailsId\}/);
  assert.match(ui,/disabled=\{busy\|\|!objective.canUnlock\}/);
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
  const css=read("src/react-app/components/OrbitExploration.css"),ui=read("src/react-app/components/OrbitExploration.tsx");
  assert.doesNotMatch(css,/\.orbit-exploration-shell \.orbit-next-objective button\{/);
  assert.match(css,/\.orbit-exploration-shell \.orbit-objective-mobile-toggle\{display:grid;grid-template-columns:minmax\(0,1fr\) 18px;[^}]*min-width:0;max-width:none;width:100%;[^}]*text-align:left/);
  assert.match(css,/\.orbit-objective-mobile-title>b\{[^}]*overflow-wrap:break-word;word-break:normal/);
  assert.match(ui,/"Unlock to begin"\}<\/span><button[^>]*className="orbit-tracker-toggle"/);
});

test("exploration explains that both patrol objectives require verified Destiny 2 playtime",()=>{
  const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
  const ui=read("src/react-app/components/OrbitExploration.tsx"),css=read("src/react-app/components/OrbitExploration.css");
  assert.match(ui,/<\/button>\s*<span className="orbit-objective-patrol-hint"><InfoHint label="Patrol objective information">Both patrol objectives must be completed in Destiny 2, not in Discordiny\. Progress is based on verified in-game patrol time\.<\/InfoHint>/);
  assert.match(css,/\.orbit-objective-patrol-hint\{[^}]*position:absolute/);
  assert.match(css,/\.orbit-objective-chevron\{grid-column:2;grid-row:1;/);
  assert.match(css,/\.orbit-objective-patrol-hint\{top:auto;bottom:2px/);
  const tooltip=read("src/react-app/components/DirectorTooltip.tsx");
  assert.match(tooltip,/onPointerUp=\{e=>\{if\(e\.pointerType==="touch"\)show\(\);\}\}/);
  assert.match(tooltip,/document\.addEventListener\("pointerdown",dismiss\)/);
});

test("exploration displays automatically loaded patrol cargo without a manual import button",()=>{
  const ui=readFileSync(new URL("../src/react-app/components/OrbitExploration.tsx",import.meta.url),"utf8");
  assert.match(ui,/Patrol tracker · Auto cargo/);
  assert.match(ui,/waiting for space/);
  assert.match(ui,/setInterval\(read,60_000\)/);
  assert.doesNotMatch(ui,/ADD TO CARGO|onBoost|mutate\("boost"\)/);
});
