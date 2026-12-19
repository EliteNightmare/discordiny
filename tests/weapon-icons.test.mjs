import test from "node:test";
import assert from "node:assert/strict";
import { createWeaponIconIndex } from "../src/react-app/lib/weapon-icon-paths.ts";

test("maps exact case-sensitive repository icon paths to R2, preserving variants and escapes", () => {
  const index = createWeaponIconIndex({
    "../assets/icons/weapons/Pale Heart/The Call.png":"/assets/call.png",
    "../assets/icons/weapons/Pale Heart/The Call (Adept).png":"/assets/call-adept.png",
    "../assets/icons/weapons/ce/Fang of Ir Yût.png":"/assets/fang.png",
    "../assets/icons/weapons/vow/Lubrae's Ruin.png":"/assets/ruin.png",
    "../assets/icons/weapons/vog/Fatebringer (Timelost).png":"/assets/fate.png",
    "../assets/icons/weapons/kf/Smite of Merain (Harrowed).png":"/assets/smite.png",
    "../assets/icons/weapons/elivagar/Old Weapon.png":"/assets/old.png",
  });
  const normal="https://assets.discordiny.com/icons/weapons/Pale%20Heart/The%20Call.png";
  const adept="https://assets.discordiny.com/icons/weapons/Pale%20Heart/The%20Call%20%28Adept%29.png";
  assert.equal(index.find("pale heart","the call"),normal);
  assert.equal(index.findByName("The Call (Adept)"),adept);
  assert.equal(index.findByName("Fang of Ir Yût (Adept)"),"https://assets.discordiny.com/icons/weapons/ce/Fang%20of%20Ir%20Y%C3%BBt.png");
  assert.equal(index.find("vow","Lubrae’s Ruin"),"https://assets.discordiny.com/icons/weapons/vow/Lubrae%27s%20Ruin.png");
  assert.match(index.findByName("Fatebringer (Timelost)"),/Timelost%29\.png$/);
  assert.match(index.findByName("Smite of Merain (Harrowed)"),/Harrowed%29\.png$/);
  assert.equal(index.localFallback(adept),"/assets/call-adept.png");
  assert.equal(index.localFallback("/assets/call-adept.png"),undefined);
  assert.equal(index.find("elivagar","Old Weapon"),"/assets/old.png");
  assert.equal(index.findByName("Old Weapon"),"/assets/old.png");
  assert.equal(index.find("other","The Call"),undefined);
  assert.equal(index.findByName("Missing Weapon"),undefined);
});

test("remote-only manifest keeps exact weapon icon URLs when all migrated repository icons are removed",async()=>{
  const {WEAPON_ICON_KEYS}=await import("../src/react-app/lib/weapon-icon-manifest.ts");
  const index=createWeaponIconIndex({},WEAPON_ICON_KEYS);
  assert.ok(WEAPON_ICON_KEYS.length>=570);
  assert.equal(new Set(WEAPON_ICON_KEYS).size,WEAPON_ICON_KEYS.length);
  assert.ok(WEAPON_ICON_KEYS.every(key=>!key.startsWith("elivagar/")));
  for(const key of WEAPON_ICON_KEYS){
    const parts=key.split("/");
    const name=parts.at(-1).replace(/\.(?:png|jpe?g|webp)$/i,"");
    const resolved=index.find(parts[0],name);
    assert.ok(resolved,key);
    assert.ok(resolved.startsWith("https://assets.discordiny.com/icons/weapons/"),key);
  }
  assert.equal(index.find("pale heart","The Call"),"https://assets.discordiny.com/icons/weapons/Pale%20Heart/The%20Call.png");
  assert.equal(index.find("ce","Fang of Ir Yût (Adept)"),"https://assets.discordiny.com/icons/weapons/ce/Fang%20of%20Ir%20Y%C3%BBt%20%28Adept%29.png");
  assert.equal(index.find("dsc","Trustee (Adept)"),"https://assets.discordiny.com/icons/weapons/dsc/Trustee%20%28Adept%29.png");
  assert.equal(index.findByName("Trustee (Adept)"),"https://assets.discordiny.com/icons/weapons/dsc/Trustee%20%28Adept%29.png");
  const withOldJpg=createWeaponIconIndex({"../assets/icons/weapons/dsc/Trustee (Adept).jpg":"/assets/old-trustee.jpg"},WEAPON_ICON_KEYS);
  assert.equal(withOldJpg.find("dsc","Trustee (Adept)"),index.find("dsc","Trustee (Adept)"));
  assert.equal(withOldJpg.findByName("Trustee (Adept)"),index.findByName("Trustee (Adept)"));

  assert.equal(index.find("elivagar","Die In Vain"),undefined);
  assert.equal(index.localFallback(index.find("pale heart","The Call")),undefined);
  const local=index.find("pale heart","The Call");
  const withFallback=createWeaponIconIndex({"../assets/icons/weapons/Pale Heart/The Call.png":"/assets/call.png","../assets/icons/weapons/elivagar/Die In Vain.png":"/assets/die.png"},WEAPON_ICON_KEYS);
  assert.equal(withFallback.find("pale heart","The Call"),local);
  assert.equal(withFallback.localFallback(local),"/assets/call.png");
  assert.equal(withFallback.find("elivagar","Die In Vain"),"/assets/die.png");
});
