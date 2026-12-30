import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {runLiveEndgame} from "../src/worker/game/endgame-live.ts";
import {ACTIVITIES} from "../src/worker/game/activities.ts";

function database(){
 const sqlite=new DatabaseSync(":memory:");
 sqlite.exec(`
 CREATE TABLE player_cooldowns(user_id INTEGER,activity TEXT,timestamp INTEGER,PRIMARY KEY(user_id,activity));
 CREATE TABLE player_profiles(user_id INTEGER PRIMARY KEY,exp INTEGER,updated_at TEXT);
 INSERT INTO player_profiles VALUES(7,0,NULL);
 CREATE TABLE player_currencies(user_id INTEGER,currency_name TEXT,amount INTEGER,PRIMARY KEY(user_id,currency_name));
 CREATE TABLE player_upgrade_materials(user_id INTEGER,material_name TEXT,amount INTEGER,PRIMARY KEY(user_id,material_name));
 CREATE TABLE player_weapons(user_id INTEGER,weapon_name TEXT,masterwork INTEGER,PRIMARY KEY(user_id,weapon_name));
 CREATE TABLE global_activity_feed(user_id INTEGER,activity_name TEXT,activity_type TEXT,result TEXT,weapon_name TEXT,weapon_adept INTEGER);
 `);
 const db={
  prepare(sql){let args=[];return {bind(...values){args=values;return this;},
    run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};},
    all(){return {results:sqlite.prepare(sql).all(...args)};},
    first(){return sqlite.prepare(sql).get(...args)??null;}};},
  async batch(writes){sqlite.exec("BEGIN");try{const result=writes.map(s=>s.run());sqlite.exec("COMMIT");return result;}catch(e){sqlite.exec("ROLLBACK");throw e;}},
 };
 return {db,sqlite};
}
const activity={id:"vowdisciple",...ACTIVITIES.raids.vowdisciple};
const now=Date.UTC(2026,11,21,17)/1000;
const none={rolled:true,dropped:false,name:null,rarity:null,emojiId:null,adept:false};
const originalRandom=Math.random;
function harness(selectedActivity=activity){
 const {db,sqlite}=database();
 let playerLoads=0,weaponRolls=0;
 const run=(phase,elapsed,requestedStart=phase==="start"?undefined:now,featured=false)=>runLiveEndgame({
  db,user:7,activity:selectedActivity,phase,requestedStart,now:now+elapsed,isFeatured:()=>featured,
  loadPlayer:async()=>{playerLoads++;return {level:0,power:0};},
  loadWeapon:async()=>{weaponRolls++;return none;},
 });
 const count=table=>sqlite.prepare("SELECT COUNT(*) AS n FROM "+table).get().n;
 return {db,sqlite,run,count,loads:()=>playerLoads,rolls:()=>weaponRolls};
}

test("Vow wipes at the Caretaker after 40 seconds, not at Rhulk after 80; progress and payment are authoritative",async()=>{
 const h=harness();let rolls=0;
 Math.random=()=>rolls++===7?.99:0;
 try{
  const start=(await h.run("start",0)).payload;
  assert.equal(start.nextEncounterSeconds,20);
  assert.deepEqual(start.resolvedEncounters,[]);
  assert.equal(start.result,undefined);
  assert.equal((await h.run("finish",19)).status,409);
  assert.deepEqual((await h.run("advance",19)).payload.resolvedEncounters,[]);
  const first=(await h.run("advance",20)).payload;
  assert.deepEqual(first.resolvedEncounters,[{name:"Acquisition",cleared:true}]);
  assert.equal(first.nextEncounterSeconds,20);
  assert.equal(first.result,undefined);
  assert.equal(h.count("player_currencies"),0);
  assert.equal(h.count("global_activity_feed"),0);
  assert.equal(h.loads(),1);
  assert.equal(h.rolls(),0);
  assert.equal((await h.run("advance",39)).payload.nextEncounterSeconds,1);
  const wipe=(await h.run("advance",40)).payload;
  assert.equal(wipe.result.wipedAt,"The Caretaker");
  assert.equal(wipe.result.fullClear,false);
  assert.equal(wipe.result.xp,0);
  assert.deepEqual(wipe.resolvedEncounters,[{name:"Acquisition",cleared:true},{name:"The Caretaker",cleared:false}]);
  assert.equal(wipe.result.rewards.Glimmer,3750);
  assert.equal(wipe.result.rewards["Ascendant Alloy"],undefined);
  assert.equal(wipe.result.rewards.Synthweave,undefined);
  assert.equal(h.sqlite.prepare("SELECT amount FROM player_upgrade_materials WHERE material_name='Ascendant Alloy'").get()?.amount??0,0);
  assert.equal(h.count("player_cooldowns"),0);
  assert.equal(h.count("global_activity_feed"),1);
  assert.equal(h.sqlite.prepare("SELECT result FROM global_activity_feed").get().result,"WIPE");
  assert.equal(h.count("endgame_run_receipts_v1"),1);
  assert.equal(h.rolls(),0);
  assert.deepEqual((await h.run("advance",41)).payload,wipe);
  assert.equal(h.count("global_activity_feed"),1);
  assert.equal(h.sqlite.prepare("SELECT amount FROM player_currencies WHERE currency_name='Glimmer'").get().amount,3750);
  // A stale request for a previous run can only replay its receipt.
  const newer=(await h.run("start",42)).payload;
  assert.equal(newer.startedAt,now+42);
  assert.deepEqual((await h.run("advance",43)).payload,wipe);
  assert.equal(h.count("player_cooldowns"),1);
 }finally{Math.random=originalRandom;}
});

test("full featured clear grants the same 2x materials and XP only at the final encounter, idempotently",async()=>{
 const h=harness();
 Math.random=()=>0;
 try{
  const started=await h.run("start",0,undefined,true);
  assert.equal(started.payload.featured,true);
  assert.equal((await h.run("advance",60)).payload.resolvedEncounters.length,3);
  assert.equal(h.count("player_currencies"),0);
  assert.equal(h.count("global_activity_feed"),0);
  assert.equal(h.rolls(),0);
  const results=await Promise.all([h.run("advance",80),h.run("advance",80)]);
  assert.deepEqual(results[0].payload,results[1].payload);
  assert.equal(results[0].payload.result.fullClear,true);
  assert.equal(results[0].payload.result.rewards.Glimmer,50000);
  assert.equal(results[0].payload.result.rewards["Ascendant Alloy"],120);
  assert.ok(results[0].payload.result.encounters.every(encounter=>encounter.rewards["Ascendant Alloy"]===30));
  assert.equal(h.sqlite.prepare("SELECT amount FROM player_upgrade_materials WHERE material_name='Ascendant Alloy'").get().amount,120);
  assert.equal(h.sqlite.prepare("SELECT exp FROM player_profiles").get().exp,75000);
  assert.equal(h.count("global_activity_feed"),1);
  assert.equal(h.count("pinnacle_clears_reset1"),1);
  assert.equal(h.sqlite.prepare("SELECT clear_count FROM weekly_cache_runs_v2").get().clear_count,1);
  assert.equal(h.count("endgame_run_receipts_v1"),1);
  assert.equal(h.count("player_cooldowns"),0);
 }finally{Math.random=originalRandom;}
});

test("featured dungeons grant 20 shards per cleared encounter and ordinary dungeons do not",async()=>{
 const dungeon={id:"proph",...ACTIVITIES.dungeons.proph};
 Math.random=()=>0;
 try{
  for(const featured of [false,true]){
   const h=harness(dungeon);
   await h.run("start",0,undefined,featured);
   const completed=(await h.run("advance",dungeon.encounters.length*10)).payload.result;
   assert.equal(completed.fullClear,true);
   assert.equal(completed.rewards["Ascendant Alloy"],undefined);
   assert.equal(completed.rewards["Ascendant Shard"],featured?dungeon.encounters.length*20:undefined);
   assert.ok(completed.encounters.every(e=>e.rewards["Ascendant Shard"]===(featured?20:undefined)));
   assert.equal(h.sqlite.prepare("SELECT amount FROM player_upgrade_materials WHERE material_name='Ascendant Shard'").get()?.amount??0,featured?dungeon.encounters.length*20:0);
   h.sqlite.close();
  }
 }finally{Math.random=originalRandom;}
});
