import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {ARMORY_MAJOR_RANKS,canSimulateArmoryEvolution} from "../src/shared/armory-preview.ts";
const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");

test("all 49 simulated evolutions, including the five majors, use the same forge and attune gate",()=>{
  assert.deepEqual(ARMORY_MAJOR_RANKS,[11,21,31,41,50]);
  const pieces=[0,1,2,3,4];
  for(let rank=1;rank<50;rank++){
    assert.ok(canSimulateArmoryEvolution(rank,rank+1,pieces,true),"rank "+(rank+1));
    assert.equal(canSimulateArmoryEvolution(rank,rank+1,pieces,false),false);
    assert.equal(canSimulateArmoryEvolution(rank,rank+1,pieces.slice(0,4),true),false);
    assert.equal(canSimulateArmoryEvolution(rank,rank+2,pieces,true),false);
  }
  assert.equal(canSimulateArmoryEvolution(49,50,[0,1,2,3,3],true),false);
  assert.equal(canSimulateArmoryEvolution(50,51,pieces,true),false);
  assert.equal(canSimulateArmoryEvolution(0,1,pieces,true),false);
});

test("major evolution playing the cinematic is separate from preview-only buttons and game account mutations",()=>{
  const source=read("src/react-app/pages/Armory.tsx");
  assert.doesNotMatch(source,/MAJOR EVOLUTION LOCKED|major evolution locked/);
  assert.match(source,/if\(leaves\[target\]\)setCinematic\(\{rank:target,mode:"evolution"/);
  assert.match(source,/ARMORY_MAJOR_RANKS\.map\(rank=>.*onClick=\{\(\)=>setCinematic\(\{rank,mode:"preview"\}\)\}/);
  assert.match(source,/canSimulateArmoryEvolution\(rank,target,forged\[index\],attuned\[index\]\)/);
  assert.match(source,/Simulate attunement completion/);
  assert.match(source,/localStorage\.setItem\("discordiny-armory-preview-v1"/);
  assert.match(source,/setPreviewRanks\(old=>old\.map\(\(v,i\)=>i===index\?target:v\)\)/);
  assert.doesNotMatch(source,/method:\s*["'](?:POST|PUT|PATCH|DELETE)["']/);
});

test("both real simulation and standalone cinematics share the rarity-aware one-shot burst and respect reduced motion",()=>{
  const source=read("src/react-app/pages/Armory.tsx");
  assert.match(source,/<ArmoryLevelBurst rarity=\{tier\(cinematic.rank\)\}\/>/);
  assert.match(source,/<ArmoryLevelBurst rarity=\{tier\(animations\[index\].rank\)\} compact\/>/);
  const component=read("src/react-app/components/ArmoryLevelBurst.tsx");
  assert.match(component,/aria-hidden="true"/);
  for(const name of ["floor","rays","column","shockwave","glyph","ring","spark-field"])assert.ok(component.includes("armory-burst-"+name));
  const css=read("src/react-app/components/ArmoryLevelBurst.css");
  for(let rarity=1;rarity<=5;rarity++)assert.ok(css.includes('data-rarity="'+rarity+'"'));
  assert.match(css,/prefers-reduced-motion:reduce/);
  assert.doesNotMatch(css,/infinite/);
});

test("the orbit objective shows its token price even while mobile details are collapsed",()=>{
  const source=read("src/react-app/components/OrbitExploration.tsx");
  const mobile=source.slice(source.indexOf('className="orbit-objective-mobile-toggle"'),source.indexOf('className="orbit-objective-patrol-hint"'));
  assert.match(mobile,/orbit-mobile-token-cost/);
  assert.match(mobile,/format\(objective.tokenCost\)/);
  assert.match(mobile,/currencies\/weapon-token.png/);
  assert.match(source,/className="orbit-upgrade-price"><strong>\{format\(objective.tokenCost\)\}<\/strong><small>Weapon Tokens<\/small>/);
  assert.match(source,/className="orbit-upgrade-balance">\{format\(state.weaponTokens\)\} owned/);
  assert.match(source,/disabled=\{busy\|\|!objective.canUnlock\}/);
});
