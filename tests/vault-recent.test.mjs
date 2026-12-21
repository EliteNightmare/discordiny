import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readVaultRecentHistory,recentVaultWeapons,readVaultFavorites } from "../src/worker/game/vault-recent.ts";
import { readFileSync } from "node:fs";
function fixture(legacy=false){
  const sql=new DatabaseSync(":memory:");
  sql.exec(`CREATE TABLE player_weapons(user_id INTEGER,weapon_name TEXT,masterwork INTEGER);
    CREATE TABLE global_activity_feed(id INTEGER PRIMARY KEY,user_id INTEGER,activity_name TEXT,activity_type TEXT,result TEXT,weapon_name TEXT,created_at TEXT);
    INSERT INTO player_weapons VALUES (1,'Website',5),(1,'Cache',0),(1,'D2 (Adept)',2),(1,'Legacy',0),(1,'Masterworked',77),(2,'Other',0);
    INSERT INTO global_activity_feed(user_id,activity_type,result,weapon_name,created_at) VALUES
      (1,'raid','CLEAR','Website','2026-12-20 11:00:00'),
      (1,'raid_cache','DROP','Cache','2026-12-20 12:00:00'),
      (1,'destiny2_dungeon','DROP','D2 (Adept)','2026-12-21T10:00:00Z'),
      (1,'dungeon','DROP','Website','2026-12-20 10:00:00'),
      (1,'masterwork','ACHIEVEMENT','Masterworked','2026-12-21 12:00:00'),
      (1,'raid','DROP','Deleted','2026-12-21 13:00:00'),
      (2,'raid','DROP','Other','2026-12-21 14:00:00');`);
  if(legacy)sql.exec(`CREATE TABLE vault_weapon_drops(id INTEGER PRIMARY KEY,user_id INTEGER,weapon_name TEXT,source TEXT,acquired_at TEXT);
    INSERT INTO vault_weapon_drops(user_id,weapon_name,source,acquired_at) VALUES
      (1,'Website','raid','2026-12-20 11:00:00'),(1,'Legacy','old','2026-12-19 10:00:00'),(1,'Deleted','old','2026-12-21 15:00:00');`);
  const db={prepare(query){return {args:[],bind(...args){this.args=args;return this;},async all(){return {results:sql.prepare(query).all(...this.args).map(r=>({...r}))};},async run(){return sql.prepare(query).run(...this.args);}}}};
  const catalog=[{name:"Website",source:"raid"},{name:"Cache",source:"raid"},{name:"D2",source:"proph"},{name:"Legacy",source:"old"}];
  return {sql,db,catalog,owned:sql.prepare("SELECT weapon_name,masterwork FROM player_weapons WHERE user_id=1").all()};
}
test("recent Vault drops come from committed feed awards even without legacy drop table",async()=>{
  const {db,catalog,owned}=fixture();
  const recent=recentVaultWeapons(await readVaultRecentHistory(db,1),catalog,owned);
  assert.deepEqual(recent.map(r=>r.name),["D2 (Adept)","Cache","Website"]);
  assert.equal(recent[0].source,"proph");
  assert.equal(recent[0].masterwork,2);
  assert.equal(recent.at(-1).acquiredAt,"2026-12-20 11:00:00");
});
test("legacy entries survive, duplicates merge, and deleted and other-player weapons are excluded",async()=>{
  const {db,catalog,owned}=fixture(true);
  assert.deepEqual(recentVaultWeapons(await readVaultRecentHistory(db,1),catalog,owned).map(r=>r.name),["D2 (Adept)","Cache","Website","Legacy"]);
});
test("missing favourites table is created automatically, without inventing drops or favorites",async()=>{
  const {db,sql}=fixture();
  assert.deepEqual((await readVaultFavorites(db,1)).results,[]);
  sql.prepare("INSERT INTO vault_weapon_favorites(user_id,weapon_name) VALUES(?,?)").run(1,"Website");
  assert.deepEqual((await readVaultFavorites(db,1)).results,[{weapon_name:"Website"}]);
});
test("new tracker loot automatically refreshes Vault history and feed styling is consistent on profile and Director",()=>{
  const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
  assert.match(read("src/react-app/pages/Vault.tsx"),/addEventListener\("discordiny-tracker-loot",onLoot\)/);
  assert.match(read("src/worker/index.ts"),/recent: recentVaultWeapons\(recent,catalog.results,owned.results\)/);
  for(const page of ["Activities","Profile"]){
    const src=read("src/react-app/pages/"+page+".tsx");
    assert.match(src,/event.origin==="destiny2"\?" global-destiny2-drop"/);
    assert.match(src,/DESTINY 2 DROP/);
  }
  assert.match(read("src/react-app/components/FeedWeaponIcon.css"),/\.global-destiny2-drop\.global-activity-event-drop/);
});
