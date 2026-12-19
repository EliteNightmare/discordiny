import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getEndgameBanner, RAID_BANNER_KEYS, DUNGEON_BANNER_KEYS } from "../src/react-app/lib/endgameBanners.ts";
import { VAULT_CATEGORIES } from "../src/react-app/data/vaultCategories.ts";

test("all 23 migrated banners resolve to the original PNG filename and correct R2 folder",()=>{
  const all=VAULT_CATEGORIES.find(category=>category.slug==="endgame")?.activities;
  assert.ok(all);
  const raids=all.filter(activity=>activity.group==="Raids");
  const dungeons=all.filter(activity=>activity.group==="Dungeons");
  assert.equal(raids.length,12);
  assert.equal(dungeons.length,11);
  assert.deepEqual([...RAID_BANNER_KEYS].sort(),raids.map(activity=>activity.weaponSource).sort());
  assert.deepEqual([...DUNGEON_BANNER_KEYS].sort(),dungeons.map(activity=>activity.weaponSource).sort());
  for(const [folder,activities] of [["raids",raids],["dungeons",dungeons]]){
    for(const activity of activities)assert.equal(getEndgameBanner(activity.weaponSource),"https://assets.discordiny.com/banners/"+folder+"/"+activity.weaponSource+".png");
  }
  assert.equal(getEndgameBanner(" VOG "),"https://assets.discordiny.com/banners/raids/vog.png");
  assert.equal(getEndgameBanner("goa"),"https://assets.discordiny.com/banners/dungeons/goa.png");
  for(const source of ["cos","coil","strike","cosmodrome","invalid","../ce",null,undefined])assert.equal(getEndgameBanner(source),undefined);
});

test("Director and Vault views no longer depend on local activitybanners",()=>{
  for(const file of ["Activities.tsx","WeaponVault.tsx","VaultCategory.tsx"]){
    const source=readFileSync(new URL("../src/react-app/pages/"+file,import.meta.url),"utf8");
    assert.doesNotMatch(source,/activitybanners/i,file);
    assert.match(source,/getEndgameBanner\(/,file);
  }
  const vault=readFileSync(new URL("../src/react-app/pages/VaultCategory.tsx",import.meta.url),"utf8");
  assert.match(vault,/vaultGeneralBannerBySource/);
  assert.match(vault,/\.\.\/assets\/general\//);
});
