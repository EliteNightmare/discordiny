import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { UI_ICON_KEYS, getUiIcon, getCurrencyIcon, getUpgradeMaterialIcon, getMaterialIcon } from "../src/react-app/lib/uiIcons.ts";
import { VAULT_CATEGORIES } from "../src/react-app/data/vaultCategories.ts";
import { ACTIVITIES } from "../src/worker/game/activities.ts";

const source = path => readFileSync(new URL("../src/" + path, import.meta.url), "utf8");

test("all seventeen UI images preserve their exact R2 folder and filename",()=>{
  const keys=[
    "currencies/armor-plating.png","currencies/glimmer.png","currencies/lumia-leaves.png","currencies/pinnacle-cipher.png","currencies/spoils-of-conquest.png","currencies/synthweave.png","currencies/weapon-token.png",
    "progression/level.png","progression/power.png","progression/xp.png",
    "upgrade-materials/ascendant-alloy.png","upgrade-materials/ascendant-shard.png","upgrade-materials/enhancement-core.png","upgrade-materials/enhancement-prism.png",
    "general/armor.png","general/artifact.png","general/weapon.png"
  ];
  assert.deepEqual([...UI_ICON_KEYS].sort(),keys.sort());
  for(const key of keys)assert.equal(getUiIcon(key),"https://assets.discordiny.com/icons/"+key);
  for(const key of keys.filter(k=>k.startsWith("currencies/")||k.startsWith("upgrade-materials/"))){
    const filename=key.split("/").pop().replace(".png","");
    const display=filename.replaceAll("-"," ");
    assert.equal(getMaterialIcon(display),getUiIcon(key));
    assert.equal(getMaterialIcon(filename.replaceAll("-","_").toUpperCase()),getUiIcon(key));
  }
  assert.equal(getCurrencyIcon("Pinnacle Cipher"),getUiIcon("currencies/pinnacle-cipher.png"));
  assert.equal(getUpgradeMaterialIcon("Ascendant Shard"),getUiIcon("upgrade-materials/ascendant-shard.png"));
  assert.equal(getMaterialIcon("Nonexistent Material"),undefined);
  assert.equal(getCurrencyIcon("Ascendant Shard"),undefined);
});
test("migrated consumers no longer import local copies of the four icon folders",()=>{
  for(const path of ["pages/Activities.tsx","pages/Profile.tsx","pages/WeaponVault.tsx","pages/Armory.tsx","components/ActivityLootOverlay.tsx","components/ActivityRunModal.tsx","components/arsenal/VaultMaterials.tsx"]){
    const code=source("react-app/"+path);
    assert.doesNotMatch(code,/assets\/icons\/(?:currencies|upgrade-materials|progression|general)\/|assets\/icons\/\{[^}]*(?:currencies|upgrade-materials|progression|general)/,path);
    assert.match(code,/uiIcons/);
  }
  const overlay=source("react-app/components/ActivityLootOverlay.tsx");
  assert.match(overlay,/destination-materials,dungeon-materials,raid-materials/);
  assert.match(overlay,/getUiIcon\("progression\/level.png"\)/);
});
test("cache preview uses R2 reward icons without a numeric Lumia Leaves preview; claim totals remain visible",()=>{
  const code=source("react-app/pages/Activities.tsx");
  assert.match(code,/getUiIcon\("progression\/xp.png"\)/);
  assert.match(code,/getUiIcon\("general\/weapon.png"\)/);
  assert.match(code,/<div className="cache-reward-preview">\{cacheRewardNames\(kind\)\.map/);
  assert.doesNotMatch(code,/500:250/);
  assert.match(code,/cacheReveal\.leaves\.toLocaleString\(\)/);
});
test("Arsenal icons appear in both navigation menus and on the corresponding pages",()=>{
  const top=source("react-app/components/TopBar.tsx");
  for(const [kind,page] of [["weapon","Vault"],["armor","Armory"],["artifact","Artifacts"]]){
    const needle=page+' <ArsenalIcon kind="'+kind+'" size="nav"/>';
    assert.equal(top.split(needle).length-1,2,page);
    assert.ok(source("react-app/pages/"+page+".tsx").includes('ArsenalIcon kind="'+kind+'"'),page);
  }
  const app=source("react-app/App.tsx");
  assert.match(app,/path === "\/artifacts".*\n\s*return <Artifacts/);
  assert.match(source("react-app/pages/Artifacts.tsx"),/fetch\("\/api\/game\/artifacts"/);
  assert.doesNotMatch(source("react-app/pages/Artifacts.tsx"),/method:\s*"POST"/);
});
test("Deep Stone Crypt is correctly named without changing its activity ID, weapon source, URL or achievement identity",()=>{
  const raid=ACTIVITIES.raids.deepstone;
  assert.equal(raid.name,"Deep Stone Crypt");
  assert.equal(raid.weapon_source,"dsc");
  const vault=VAULT_CATEGORIES.find(c=>c.slug==="endgame").activities.find(a=>a.weaponSource==="dsc");
  assert.equal(vault.name,"Deep Stone Crypt");
  assert.equal(vault.slug,"deepstone-crypt");
  const worker=source("worker/index.ts");
  assert.match(worker,/"Deep Stone Crypt":"Deepstone Crypt"/);
  assert.match(worker,/"dsc": "Deep Stone Crypt"/);
});

test("larger Arsenal menu icons retain row heights and power summary uses R2 icons",()=>{
  assert.match(source("react-app/components/arsenal/ArsenalIcon.css"),/arsenal-icon--nav\{width:34px;height:34px\}/);
  const css=source("react-app/components/TopBar.css");
  assert.match(css,/topbar-dropdown-menu \.arsenal-nav-item\{padding-block:3.5px\}/);
  assert.match(css,/mobile-submenu \.arsenal-nav-item\{padding-block:2.5px\}/);
  const profile=source("react-app/pages/Profile.tsx");
  for(const key of ["general/weapon.png","general/armor.png","general/artifact.png","progression/level.png","progression/power.png"])assert.ok(profile.includes(key));
});

test("general reward and profile power icons have larger artwork without resizing cache slots",()=>{
  const activities=source("react-app/pages/Activities.css");
  assert.match(activities,/\.director-drawer \.cache-reward-icon\{width:22px;height:22px\}/);
  assert.match(activities,/\.cache-reward-icon img\[src\*="\/icons\/general\/"\]\{width:calc\(100% \+ 6px\);height:calc\(100% \+ 6px\);max-width:none;flex-shrink:0\}/);
  assert.match(activities,/transform:scale\(2\.35\)/);
  assert.match(source("react-app/components/arsenal/ArsenalIcon.css"),/width:72px;height:72px;transform:scale\(2\.25\)/);
  const profile=source("react-app/pages/Profile.css");
  assert.match(profile,/\.power-metrics \.profile-power-icon\[src\*="\/icons\/general\/"\]\{width:32px;height:32px\}/);
  assert.match(profile,/\.profile-power-icon\{width:24px;height:24px/);
});
