import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PINNACLE_BANNER_KEYS, getPinnacleBanner, getPinnacleImage } from "../src/react-app/lib/pinnacleBanners.ts";
import { VAULT_CATEGORIES } from "../src/react-app/data/vaultCategories.ts";

test("all 13 uploaded pinnacle objects use the exact R2 folder including renamed Savathun banner",()=>{
  const keys=["battlegrounds.png","cos.png","empirehunt.png","eow.png","exochallenge.png","fishbg.png","greathunt.png","savathunspire.png","grandmaster.png","nightfall.png","nightmarehunt.png","sos.png","strike.png"];
  assert.deepEqual([...PINNACLE_BANNER_KEYS].sort(),keys.sort());
  for(const key of keys)assert.equal(getPinnacleImage(key),"https://assets.discordiny.com/banners/pinnacle/"+key);
  assert.equal(getPinnacleImage("lucentfireteam.png"),getPinnacleImage("savathunspire.png"));
  assert.equal(getPinnacleBanner("lucent"),getPinnacleImage("savathunspire.png"));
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

test("Director restores full-height cache content while reducing desktop slot widths",()=>{
  const code=readFileSync(new URL("../src/react-app/pages/Activities.tsx",import.meta.url),"utf8");
  const header=code.slice(code.indexOf('<header className="activities-header director-header">'),code.indexOf("</header>",code.indexOf('<header className="activities-header director-header">')));
  assert.match(header,/DAILY PINNACLE/);
  assert.match(header,/objective\.completed\.slice\(0,objective\.required\)\.map/);
  assert.match(header,/Complete \{objective\.required-objective\.completed\.length\} different/);
  assert.match(header,/director-cache-segments/);
  assert.match(header,/\/api\/game\/pinnacle\/claim/);
  assert.doesNotMatch(header,/director-weekly-caches/);
  assert.doesNotMatch(header,/director-cache-progress-details/);
  const css=readFileSync(new URL("../src/react-app/pages/Activities.css",import.meta.url),"utf8");
  assert.match(css,/grid-template-columns:repeat\(4,minmax\(0,\.7fr\)\) minmax\(0,1\.82fr\)/);
  assert.match(css,/\.director-header \.director-cache-icon\{width:52px;height:52px;flex-shrink:0\}/);
  assert.match(css,/\.director-header \.director-cache-card\{display:flex;flex-direction:column;padding:7px;min-width:0;gap:5px\}/);
});
