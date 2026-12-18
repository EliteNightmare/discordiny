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
