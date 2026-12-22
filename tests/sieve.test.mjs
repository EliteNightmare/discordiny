import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {ACTIVITIES} from "../src/worker/game/activities.ts";
import {runShowdownActivity} from "../src/worker/game/showdown.ts";
import {cacheWeaponSources,cacheClearForActivity} from "../src/worker/game/pinnacle-caches.ts";
import {getVaultActivity,VAULT_CATEGORIES} from "../src/react-app/data/vaultCategories.ts";
import {getPinnacleBanner} from "../src/react-app/lib/pinnacleBanners.ts";
import {createWeaponIconIndex} from "../src/react-app/lib/weapon-icon-paths.ts";
import {WEAPON_ICON_KEYS} from "../src/react-app/lib/weapon-icon-manifest.ts";
const names=["Agape","Giver's Blessing","Last Thursday","Precipial","Sublimation","Ulterior Observation"];
const read=name=>readFileSync(new URL("../docs/sql/"+name,import.meta.url),"utf8");
const add=read("add-sieve-weapons.sql"),remove=read("remove-great-hunt-weapons.sql");

test("Sieve replaces the regular showdown while preserving its existing progression ID",()=>{
 const activity={id:"greathunt",...ACTIVITIES.showdowns.greathunt};
 assert.equal(activity.name,"The Sieve");
 assert.equal(activity.weapon_source,"sieve");
 assert.equal(activity.encounters.length,3);
 assert.deepEqual(cacheClearForActivity("showdown",activity.id),{kind:"pinnacle",activityId:"showdown:greathunt"});
 assert.ok(cacheWeaponSources("pinnacle").includes("sieve"));
 assert.ok(!cacheWeaponSources("pinnacle").includes("elivagar"));
 assert.ok(!Object.values(ACTIVITIES.daily.showdowns).some(a=>a.weapon_source==="sieve"));
 const vault=getVaultActivity("pinnacle","the-sieve");
 assert.equal(vault.name,"The Sieve");
 assert.equal(vault.weaponSource,"sieve");
 assert.deepEqual(getVaultActivity("pinnacle","great-hunt"),vault);
 assert.ok(!VAULT_CATEGORIES.flatMap(c=>c.activities??[]).some(a=>a.weaponSource==="elivagar"));
 assert.equal(getPinnacleBanner("sieve"),"https://assets.discordiny.com/banners/pinnacle/sieve.png");
 const original=Math.random;Math.random=()=>0;
 try{
  const result=runShowdownActivity(activity,{level:100,power:10000},[{name:"Agape",rarity:"legendary"},{name:"Agape (Adept)",rarity:"adept"}]);
  assert.equal(result.fullClear,true);
  assert.equal(result.weaponSource,"sieve");
  assert.equal(result.weapon.name,"Agape (Adept)");
 }finally{Math.random=original;}
});

test("all twelve exact Sieve icon keys resolve from R2 even with the local icons removed",()=>{
 const icons=createWeaponIconIndex({},WEAPON_ICON_KEYS);
 const keys=WEAPON_ICON_KEYS.filter(k=>k.startsWith("sieve/"));
 assert.equal(keys.length,12);
 for(const base of names)for(const name of [base,base+" (Adept)"]){
  const filename=encodeURIComponent(name+".png").replace(/[!'()*]/g,c=>"%"+c.charCodeAt(0).toString(16).toUpperCase());
  const expected="https://assets.discordiny.com/icons/weapons/sieve/"+filename;
  assert.equal(icons.find("sieve",name),expected);
  assert.equal(icons.findByName(name),expected);
 }
});

test("manual Sieve SQL is idempotent and removes retired inventory before deleting its rarity metadata",()=>{
 const db=new DatabaseSync(":memory:");
 db.exec(`
 CREATE TABLE weapons(name TEXT PRIMARY KEY, rarity TEXT, source TEXT, activity_type TEXT, emoji_id TEXT);
 CREATE TABLE player_weapons(user_id INTEGER,weapon_name TEXT,masterwork INTEGER,PRIMARY KEY(user_id,weapon_name));
 CREATE TABLE vault_weapon_favorites(user_id INTEGER,weapon_name TEXT,created_at TEXT,PRIMARY KEY(user_id,weapon_name));
 CREATE TABLE inventory_removals(name TEXT,rarity TEXT);
 CREATE TRIGGER before_remove BEFORE DELETE ON player_weapons BEGIN
   INSERT INTO inventory_removals VALUES(OLD.weapon_name,(SELECT rarity FROM weapons WHERE name=OLD.weapon_name));
 END;
 INSERT INTO weapons VALUES('Die In Vain','legendary','elivagar','showdown',NULL),
 ('Die In Vain (Adept)','adept','elivagar','showdown',NULL),
 ('An Extra Old Weapon','legendary','elivagar','showdown',NULL),
 ('Cury Mury','legendary','other','raid',NULL),
 ('Unrelated Gun','legendary','proph','dungeon',NULL);
 INSERT INTO player_weapons VALUES(1,'Die In Vain',2),(2,'Die In Vain (Adept)',77),
 (1,'An Extra Old Weapon (Adept)',19),(3,'Mute Potion (Adept)',0),
 (2,'Cury Mury',0),(3,'Unrelated Gun',0);
 INSERT INTO vault_weapon_favorites SELECT user_id,weapon_name,'2026-12-22' FROM player_weapons;
 `);
 db.exec(add);db.exec(add);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM weapons WHERE source='sieve'").get().n,12);
 assert.deepEqual(db.prepare("SELECT rarity,COUNT(*) AS n FROM weapons WHERE source='sieve' GROUP BY rarity ORDER BY rarity").all().map(row=>[row.rarity,row.n]),[["adept",6],["legendary",6]]);
 assert.equal(db.prepare("SELECT activity_type FROM weapons WHERE name=?").get("Giver's Blessing").activity_type,"showdown");
 db.exec("INSERT INTO player_weapons VALUES(1,'Agape (Adept)',0)");
 db.exec(remove);db.exec(remove);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM weapons WHERE source='elivagar'").get().n,0);
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM weapons WHERE source='sieve'").get().n,12);
 assert.deepEqual(db.prepare("SELECT weapon_name FROM player_weapons ORDER BY weapon_name").all().map(r=>r.weapon_name),["Agape (Adept)","Cury Mury","Unrelated Gun"]);
 assert.deepEqual(db.prepare("SELECT weapon_name FROM vault_weapon_favorites ORDER BY weapon_name").all().map(r=>r.weapon_name),["Cury Mury","Unrelated Gun"]);
 assert.equal(db.prepare("SELECT rarity FROM inventory_removals WHERE name='Die In Vain (Adept)'").get().rarity,"adept");
});

test("fresh database without legacy favourites can run removal; adding existing names never moves another loot pool",()=>{
 const db=new DatabaseSync(":memory:");
 db.exec(`CREATE TABLE weapons(name TEXT PRIMARY KEY, rarity TEXT, source TEXT, activity_type TEXT, emoji_id TEXT);
 CREATE TABLE player_weapons(user_id INTEGER,weapon_name TEXT,masterwork INTEGER,PRIMARY KEY(user_id,weapon_name));
 INSERT INTO weapons VALUES('Agape','legendary','other','raid',NULL);
 INSERT INTO player_weapons VALUES(1,'Jezibaba (Adept)',0);`);
 db.exec(add);db.exec(remove);
 assert.equal(db.prepare("SELECT source FROM weapons WHERE name='Agape'").get().source,"other");
 assert.equal(db.prepare("SELECT COUNT(*) AS n FROM player_weapons").get().n,0);
});
