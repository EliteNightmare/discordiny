import test from "node:test";
import assert from "node:assert/strict";
import {dailyCacheEntries,weeklyCacheEntries,remainingCaches} from "../src/react-app/lib/homeCacheProgress.ts";
import {readFileSync} from "node:fs";
test("daily homepage counts only today's caches and distinguishes ready from claimed",()=>{
  const base={day:12,completedCount:3,requiredCount:3,ready:true,claimed:false};
  const items=dailyCacheEntries([{...base,kind:"raid",claimed:true},{...base,kind:"dungeon"},{...base,kind:"vanguard",completedCount:1,ready:false},{...base,kind:"pinnacle",completedCount:0,ready:false},{...base,day:11,kind:"pinnacle",claimed:true}],12);
  assert.deepEqual(items.map(i=>i.status),["claimed","ready","progress","progress"]);
  assert.equal(remainingCaches(items),3);
  assert.equal(remainingCaches(dailyCacheEntries(undefined,12)),null);
});
test("weekly cache progress includes website and in-game objectives, caps overshoots, and counts pending weapon choices as opened",()=>{
  const base={weekStart:17,website:[{completed:10,required:7}],inGame:[{completed:0,required:1}],ready:false,receipt:null,choiceReceipt:null};
  const entries=weeklyCacheEntries({weekStart:17,caches:[{...base,kind:"raid",receipt:{}},{...base,kind:"dungeon",receipt:{},choiceReceipt:{}},{...base,kind:"vanguard",ready:true},{...base,kind:"pinnacle"}]});
  assert.equal(entries[0].completed,7);
  assert.equal(entries[0].required,8);
  assert.deepEqual(entries.map(i=>i.status),["claimed","claimed","ready","progress"]);
  assert.equal(remainingCaches(entries),2);
});
test("homepage exposes private terminal only after unlock, profile catalog total, and Director deep links",()=>{
  const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
  const home=read("src/react-app/pages/Home.tsx");
  assert.match(home,/terminalUnlocked && <a className="dh-terminal-fab"/);
  assert.match(read("src/react-app/pages/Home.css"),/\.dh-terminal-fab\{position:fixed/);
  assert.match(home,/\/activities\?panel=weekly/);
  assert.match(home,/\/activities#director-daily-showdown/);
  assert.match(home,/getEndgameBanner\(activity.weapon_source\)/);
  assert.match(read("src/worker/index.ts"),/weapons: \{owned:Number\(weaponSummary\?\.owned \?\? 0\), masterworked:Number\(weaponSummary\?\.masterworked \?\? 0\), total:totalWeaponCount\}/);
});

test("homepage removes the redundant Activities shortcut but retains Director navigation and balances the remaining tiles",()=>{
  const home=readFileSync(new URL("../src/react-app/pages/Home.tsx",import.meta.url),"utf8");
  const shortcuts=home.split('<nav className="dh-home-shortcuts"')[1].split("</nav>")[0];
  assert.doesNotMatch(shortcuts,/href="\/activities"/);
  assert.match(home,/href="\/activities">OPEN DIRECTOR/);
  assert.match(shortcuts,/Fishing/);
  for(const name of ["Vault","Armory","Artifacts"])assert.ok(shortcuts.includes(name));
  assert.match(readFileSync(new URL("../src/react-app/pages/Home.css",import.meta.url),"utf8"),/\.dh-home-shortcuts\{display:grid;grid-template-columns:repeat\(4,/);
});
test("Beta full profile displays current orbit and three destination progress tracks instead of a Director shortcut",()=>{
  const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
  const profile=read("src/react-app/pages/Profile.tsx");
  assert.match(profile,/<ProfileOrbitProgress progress=\{data.orbitProgress\}/);
  assert.match(profile,/getExplorationEngramIcon\(orbit.id\)/);
  assert.match(profile,/role="progressbar"/);
  assert.match(profile,/progress.nextDestination/);
  assert.doesNotMatch(profile,/Open Director/);
  assert.match(profile,/className="profile-block travel-director"/);
  const worker=read("src/worker/index.ts");
  assert.match(worker,/const orbitProgress = c.env.DISCORDINY_ENV==="beta"\s*\? await readOrbitProfileProgress\(c.env.DB,session.user_id,levelProgress.level\)/);
});

test("Profile applies the same green, blue and purple orbit accents as exploration",()=>{
  const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
  const profile=read("src/react-app/pages/Profile.tsx"),css=read("src/react-app/pages/Profile.css"),explore=read("src/react-app/components/OrbitExploration.css");
  assert.ok(profile.includes("data-orbit={progress?.currentOrbit??undefined}"));
  assert.ok(profile.includes("data-orbit={orbit.id}"));
  for(const id of ["inner","central","outer"]){
    const rgb=explore.match(new RegExp("\\.orbit-"+id+"\\{--orbit-rgb:([^}]+)\\}"))[1];
    assert.ok(css.includes('[data-orbit="'+id+'"]{--profile-orbit-rgb:'+rgb+"}"));
  }
  assert.ok(css.includes(".profile-orbit-meter .filled{background:rgb(var(--profile-orbit-rgb))"));
  assert.ok(css.includes(".profile-orbit-card.current{background:linear-gradient(135deg,rgba(var(--profile-orbit-rgb)"));
});
