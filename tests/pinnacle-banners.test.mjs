import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PINNACLE_BANNER_KEYS, getPinnacleBanner, getPinnacleImage } from "../src/react-app/lib/pinnacleBanners.ts";
import { VAULT_CATEGORIES } from "../src/react-app/data/vaultCategories.ts";

test("all 14 uploaded pinnacle objects use the exact R2 folder including renamed Savathun banner",()=>{
  const keys=["battlegrounds.png","cos.png","empirehunt.png","eow.png","exochallenge.png","fishbg.png","greathunt.png","sieve.png","savathunspire.png","grandmaster.png","nightfall.png","nightmarehunt.png","sos.png","strike.png"];
  assert.deepEqual([...PINNACLE_BANNER_KEYS].sort(),keys.sort());
  for(const key of keys)assert.equal(getPinnacleImage(key),"https://assets.discordiny.com/banners/pinnacle/"+key);
  assert.equal(getPinnacleImage("lucentfireteam.png"),getPinnacleImage("savathunspire.png"));
  assert.equal(getPinnacleBanner("lucent"),getPinnacleImage("savathunspire.png"));
  assert.equal(getPinnacleBanner("sieve"),getPinnacleImage("sieve.png"));
  assert.equal(getPinnacleBanner("elivagar"),undefined);
  for(const invalid of ["../cos.png","missing.png","coil.png"])assert.equal(getPinnacleImage(invalid),undefined);
});

test("all non-crawl pinnacle weapon sources resolve without changing Vanguard layout",()=>{
  const pinnacle=VAULT_CATEGORIES.find(category=>category.slug==="pinnacle").activities;
  for(const activity of pinnacle.filter(a=>a.group!=="Crawls"))assert.ok(getPinnacleBanner(activity.weaponSource),activity.weaponSource);
  for(const source of ["coil","contest","nether","strike","nf","gm","unknown",null])assert.equal(getPinnacleBanner(source),undefined);
  assert.equal(getPinnacleBanner(" BGS "),getPinnacleImage("battlegrounds.png"));
});

test("Director, Home and Vault views no longer import local root general PNG files",()=>{
  for(const file of ["Activities.tsx","Home.tsx","VaultCategory.tsx","WeaponVault.tsx"]){
    const code=readFileSync(new URL("../src/react-app/pages/"+file,import.meta.url),"utf8");
    assert.doesNotMatch(code,/\.\.\/assets\/general\//);
    assert.match(code,/getPinnacle(?:Banner|Image)\(/);
  }
  const director=readFileSync(new URL("../src/react-app/pages/Activities.tsx",import.meta.url),"utf8");
  for(const key of ["fishbg.png","strike.png","nightfall.png","grandmaster.png"])assert.ok(director.includes('getPinnacleImage("'+key+'")'));
  assert.doesNotMatch(director,/lucentfireteam\.png/);
});

test("Director shows compact unique progress tooltips instead of listing activity names",()=>{
  const code=readFileSync(new URL("../src/react-app/pages/Activities.tsx",import.meta.url),"utf8");
  const header=code.slice(code.indexOf('<DirectorDrawer kind="caches"'),code.indexOf("</DirectorDrawer>",code.indexOf('<DirectorDrawer kind="caches"')));
  assert.match(header,/DAILY PINNACLE/);
  assert.match(header,/CompletedActivitiesHint key=\{objective.key\} names=\{objective.completed.map/);
  assert.doesNotMatch(header,/objective\.completed\.slice\(0,objective\.required\)\.map/);
  assert.match(header,/director-cache-segments/);
  assert.match(header,/\/api\/game\/pinnacle\/claim/);
  assert.match(header,/director-weekly-caches/);
  assert.doesNotMatch(header,/director-cache-progress-details/);
  const css=readFileSync(new URL("../src/react-app/pages/Activities.css",import.meta.url),"utf8");
  assert.match(css,/grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css,/\.director-drawer \.director-cache-icon\{width:60px;height:60px;flex-shrink:0\}/);
  assert.match(css,/\.director-drawer \.director-cache-card\{display:flex;flex-direction:column;padding:10px;min-width:0;gap:7px\}/);
});
