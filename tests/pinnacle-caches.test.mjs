import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { ACTIVITIES } from "../src/worker/game/activities.ts";
import { CACHE_DEFINITIONS, CACHE_KINDS, cacheRewardNames, cacheKindFromFeedType } from "../src/shared/pinnacle-caches.ts";
import { ensurePinnacleTables, appendCacheClear, buildCacheProgress, cacheClaimInsert, cacheClearForActivity, cacheWeaponSources, getPinnacleProgress, claimPinnacleCache } from "../src/worker/game/pinnacle-caches.ts";

function database() {
  const sqlite=new DatabaseSync(":memory:");
  const db={
    prepare(sql) {
      let args=[];
      return {bind(...values){args=values;return this;},
        run(){if(/^SELECT\b/i.test(sql))return {meta:{changes:0},results:sqlite.prepare(sql).all(...args)};return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};},
        all(){return {results:sqlite.prepare(sql).all(...args)};}};
    },
    async batch(writes){sqlite.exec("BEGIN");try{const result=writes.map(w=>w.run());sqlite.exec("COMMIT");return result;}catch(e){sqlite.exec("ROLLBACK");throw e;}},
  };
  return {db,sqlite};
}
const ids=(pool,n)=>Object.keys(pool).slice(0,n);
const day=20806, user=7;
async function clear(db,objective,id,d=day,u=user) {
  const writes=[];
  await appendCacheClear(db,writes,u,d,objective,id);
  await db.batch(writes);
}
const get=async(db,kind,d=day)=>(await getPinnacleProgress(db,user,d)).find(c=>c.kind===kind&&c.day===d);

test("four daily cards; every requirement and R2 icon is defined; regular weapon pools exclude daily showdown",()=>{
  assert.equal(buildCacheProgress([],day).length,4);
  assert.deepEqual(CACHE_KINDS,["raid","dungeon","vanguard","pinnacle"]);
  assert.deepEqual(CACHE_DEFINITIONS.vanguard.objectives.map(o=>o.required),[3,7,3]);
  assert.deepEqual(CACHE_DEFINITIONS.pinnacle.objectives.map(o=>o.required),[2,1,1]);
  assert.equal(CACHE_DEFINITIONS.vanguard.icon,"VanguardCache.png");
  assert.equal(CACHE_DEFINITIONS.pinnacle.icon,"PinnacleCache.png");
  assert.deepEqual(cacheWeaponSources("vanguard").sort(),["gm","nf","strike"]);
  for(const a of Object.values(ACTIVITIES.daily.showdowns))assert.ok(!cacheWeaponSources("pinnacle").includes(a.weapon_source));
  assert.equal(cacheKindFromFeedType("pinnacle_cache"),"pinnacle");
  assert.equal(cacheKindFromFeedType("other_cache"),undefined);
  assert.equal(cacheRewardNames("vanguard")[0],"Lumia Leaves");
});

test("Vanguard requires distinct clears in all three playlists; claims are atomic and reset daily",async()=>{
  const {db,sqlite}=database();
  for(const id of ids(ACTIVITIES.solo_ops,7))await clear(db,"solo_ops",id);
  await clear(db,"solo_ops",ids(ACTIVITIES.solo_ops,1)[0]);
  for(const id of ids(ACTIVITIES.fireteam_ops,7))await clear(db,"fireteam_ops",id);
  for(const id of ids(ACTIVITIES.arena_ops,2))await clear(db,"arena_ops",id);
  const lastArena=ids(ACTIVITIES.arena_ops,3)[2];
  await clear(db,"arena_ops",lastArena,day-1);
  await clear(db,"arena_ops",lastArena,day,user+1);
  assert.equal((await get(db,"vanguard")).completedCount,12);
  assert.equal((await get(db,"vanguard")).ready,false);
  assert.equal(cacheClaimInsert(db,user,day,"vanguard","premature").run().meta.changes,0);
  await clear(db,"arena_ops",lastArena);
  assert.equal((await get(db,"vanguard")).completedCount,13);
  assert.equal((await get(db,"vanguard")).ready,true);
  assert.equal(cacheClaimInsert(db,user,day,"vanguard","first").run().meta.changes,1);
  assert.equal(cacheClaimInsert(db,user,day,"vanguard","second").run().meta.changes,0);
  assert.equal((await get(db,"vanguard")).claimed,true);
  assert.equal((await get(db,"vanguard",day+1)).completedCount,0);
  sqlite.close();
});

test("Pinnacle accepts unique regular infiltrations, successful regular showdown and secret crawl only",async()=>{
  const {db,sqlite}=database();
  for(const id of ids(ACTIVITIES.infiltrations,2))await clear(db,"infiltration",id);
  const daily=ids(ACTIVITIES.daily.showdowns,1)[0];
  assert.equal(cacheClearForActivity("showdown",daily),undefined);
  await clear(db,"showdown",daily);
  await clear(db,"showdown",ids(ACTIVITIES.showdowns,1)[0]);
  assert.equal((await get(db,"pinnacle")).completedCount,3);
  assert.equal(cacheClaimInsert(db,user,day,"pinnacle","early").run().meta.changes,0);
  await clear(db,"crawl_secret",ids(ACTIVITIES.crawls,1)[0]);
  assert.equal((await get(db,"pinnacle")).ready,true);
  assert.equal((await getPinnacleProgress(db,user,day+1)).filter(c=>c.kind==="pinnacle").length,2);
  assert.equal(cacheClaimInsert(db,user,day,"pinnacle","success").run().meta.changes,1);
  assert.equal((await getPinnacleProgress(db,user,day+1)).filter(c=>c.kind==="pinnacle").length,1);
  sqlite.close();
});

test("legacy raid/dungeon cache keys and thresholds remain compatible",async()=>{
  const {db,sqlite}=database();
  for(const id of ids(ACTIVITIES.raids,3))await clear(db,"raid",id);
  assert.equal((await get(db,"raid")).ready,true);
  assert.equal((await get(db,"raid")).requiredCount,3);
  assert.equal((await get(db,"dungeon")).ready,false);
  assert.equal(cacheClaimInsert(db,user,day,"raid","ready").run().meta.changes,1);
  sqlite.close();
});

test("only verified website success branches write progress alongside their activity payout",()=>{
  const worker=readFileSync(new URL("../src/worker/index.ts",import.meta.url),"utf8");
  assert.match(worker,/secretSuccess && finalResult.fullClear[\s\S]{0,250}"crawl_secret",pending.activity_id/);
  assert.match(worker,/showdownResult.fullClear[\s\S]{0,250}isDailyShowdown\?"daily_showdown":"showdown",showdownActivity.id/);
  assert.match(worker,/result.fullClear[\s\S]{0,250}vanguardActivity.type,vanguardActivity.id/);
  assert.match(worker,/result.fullClear[\s\S]{0,250}"infiltration",currentInfiltration.id/);
  assert.equal(worker.match(/appendCacheClear\(c.env.DB/g)?.length,4);
  const endgame=readFileSync(new URL("../src/worker/game/endgame-live.ts",import.meta.url),"utf8");
  assert.match(endgame,/if\(result.fullClear\)await appendCacheClear\(db,writes,user/);
  assert.match(worker,/claimPinnacleCache\(db,user,day,kind\)/);
  const claims=readFileSync(new URL("../src/worker/game/pinnacle-caches.ts",import.meta.url),"utf8");
  assert.match(claims,/cacheClaimInsert\(db,user,day,kind,token,cacheOwnershipGuard/);
  assert.match(claims,/player_upgrade_materials\(user_id,material_name,amount\) SELECT \?,\?,\? WHERE "\+guard/);
});

function setupRewards(sqlite) {
  sqlite.exec(`
    CREATE TABLE weapons(name TEXT PRIMARY KEY, source TEXT, rarity TEXT);
    CREATE TABLE player_weapons(user_id INTEGER, weapon_name TEXT, masterwork INTEGER, PRIMARY KEY(user_id,weapon_name));
    CREATE TABLE player_currencies(user_id INTEGER,currency_name TEXT,amount INTEGER,PRIMARY KEY(user_id,currency_name));
    CREATE TABLE player_upgrade_materials(user_id INTEGER,material_name TEXT,amount INTEGER,PRIMARY KEY(user_id,material_name));
    CREATE TABLE player_profiles(user_id INTEGER PRIMARY KEY,exp INTEGER);
    CREATE TABLE global_activity_feed(user_id INTEGER,activity_name TEXT,activity_type TEXT,result TEXT,weapon_name TEXT,weapon_adept INTEGER);
    INSERT INTO player_profiles VALUES(7,0);
  `);
}
async function completePinnacle(db,d=day) {
  for(const id of ids(ACTIVITIES.infiltrations,2))await clear(db,"infiltration",id,d);
  await clear(db,"showdown",ids(ACTIVITIES.showdowns,1)[0],d);
  await clear(db,"crawl_secret",ids(ACTIVITIES.crawls,1)[0],d);
}
async function completeVanguard(db,d=day) {
  for(const [objective,n] of [["solo_ops",3],["fireteam_ops",7],["arena_ops",3]])for(const id of ids(ACTIVITIES[objective],n))await clear(db,objective,id,d);
}
const checks=(amount,[min,max])=>assert.ok(amount>=min&&amount<=max,`${amount} within [${min},${max}]`);
test("Pinnacle awards one unowned regular-pinnacle weapon, plating and synthweave in one claim",async()=>{
  const {db,sqlite}=database();setupRewards(sqlite);
  const candidates=[["Infiltration A","bgs","legendary"],["Crawl B","coil","legendary"],["Showdown C","seraph","legendary"]];
  const excluded=[["Daily Crown","cos","legendary"],["Daily Spire","sos","legendary"],["Daily Eater","eow","legendary"],["Crawl (Adept)","coil","legendary"],["Crawl exotic","nether","exotic"],["Already Owned","lucent","legendary"],["Vanguard","gm","legendary"]];
  for(const row of [...candidates,...excluded])sqlite.prepare("INSERT INTO weapons VALUES(?,?,?)").run(...row);
  sqlite.prepare("INSERT INTO player_weapons VALUES(?,?,0)").run(user,"Already Owned");
  assert.equal(await claimPinnacleCache(db,user,day,"pinnacle"),null);
  await completePinnacle(db);
  const result=await claimPinnacleCache(db,user,day,"pinnacle");
  assert.equal(result.weapons.length,1);
  assert.equal(new Set(result.weapons).size,1);
  for(const name of result.weapons)assert.ok([...candidates,["Already Owned","lucent"]].some(row=>row[0]===name.replace(/ \(Adept\)$/,"")));
  assert.equal(result.leaves,350);
  checks(result.materials["Armor Plating"],[6000,9000]);
  checks(result.materials.Synthweave,[8000,12000]);
  checks(result.xp,[75000,100000]);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM player_weapons WHERE user_id=?").get(user).n,2);
  assert.deepEqual(sqlite.prepare("SELECT weapon_name FROM global_activity_feed WHERE activity_type='pinnacle_cache' ORDER BY weapon_name").all().map(row=>row.weapon_name),result.weapons);
  assert.equal(sqlite.prepare("SELECT exp FROM player_profiles WHERE user_id=?").get(user).exp,result.xp);
  assert.equal(await claimPinnacleCache(db,user,day,"pinnacle"),null);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM global_activity_feed").get().n,1);
  await completePinnacle(db,day+1);
  const next=await claimPinnacleCache(db,user,day+1,"pinnacle");
  assert.equal(next.weapons.length,1);
  assert.ok(!result.weapons.includes(next.weapons[0]));
  assert.equal(next.leaves,350);
  assert.equal(next.materials["Weapon Token"],3);
  assert.equal(sqlite.prepare("SELECT amount FROM player_currencies WHERE user_id=? AND currency_name='Lumia Leaves'").get(user).amount,700);
  sqlite.close();
});
test("Vanguard grants normal rewards while catalog is empty, then automatically grants one weapon when added",async()=>{
  const {db,sqlite}=database();setupRewards(sqlite);
  await completeVanguard(db);
  const empty=await claimPinnacleCache(db,user,day,"vanguard");
  assert.deepEqual(empty.weapons,[]);
  assert.equal(empty.leaves,500);
  assert.equal(empty.materials["Weapon Token"],6);
  for(const [name,range] of Object.entries(CACHE_DEFINITIONS.vanguard.upgrades)){
    checks(empty.materials[name],range);
    assert.equal(sqlite.prepare("SELECT amount FROM player_upgrade_materials WHERE user_id=? AND material_name=?").get(user,name).amount,empty.materials[name]);
  }
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM global_activity_feed").get().n,0);
  await completeVanguard(db,day+1);
  for(const row of [["Solo","strike","legendary"],["Fireteam","nf","legendary"],["Arena","gm","legendary"],["Pinnacle","coil","legendary"]])sqlite.prepare("INSERT INTO weapons VALUES(?,?,?)").run(...row);
  const filled=await claimPinnacleCache(db,user,day+1,"vanguard");
  assert.equal(filled.weapons.length,1);
  assert.equal(filled.materials["Weapon Token"],3);
  assert.equal(new Set(filled.weapons).size,1);
  assert.ok(!filled.weapons.includes("Pinnacle"));
  assert.equal(filled.leaves,500);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM global_activity_feed WHERE activity_type='vanguard_cache'").get().n,1);
  sqlite.close();
});
test("Raid cache grants exactly 1,000 Ascendant Shards and 1,000 Ascendant Alloys once",async()=>{
  const {db,sqlite}=database();setupRewards(sqlite);
  for(const id of ids(ACTIVITIES.raids,3))await clear(db,"raid",id);
  const result=await claimPinnacleCache(db,user,day,"raid");
  for(const name of ["Ascendant Shard","Ascendant Alloy"]){
    assert.equal(result.materials[name],1000);
    assert.ok(cacheRewardNames("raid").includes(name));
    assert.equal(sqlite.prepare("SELECT amount FROM player_upgrade_materials WHERE user_id=? AND material_name=?").get(user,name).amount,1000);
  }
  assert.equal(await claimPinnacleCache(db,user,day,"raid"),null);
  sqlite.close();
});
test("Dungeon cache adds XP and selects one weapon from the full dungeon pool and its currency payouts",async()=>{
  const {db,sqlite}=database();setupRewards(sqlite);
  for(const id of ids(ACTIVITIES.dungeons,3))await clear(db,"dungeon",id);
  for(const row of [["Featured","goa","legendary"],["Not featured","wr","legendary"]])sqlite.prepare("INSERT INTO weapons VALUES(?,?,?)").run(...row);
  const result=await claimPinnacleCache(db,user,day,"dungeon");
  assert.equal(result.weapons.length,1);
  assert.ok(["Featured","Not featured"].includes(result.weapon.replace(/ \(Adept\)$/,"")));
  checks(result.xp,[80000,120000]);
  assert.equal(sqlite.prepare("SELECT exp FROM player_profiles WHERE user_id=?").get(user).exp,result.xp);
  checks(result.materials["Armor Plating"],[12000,18000]);
  checks(result.materials.Synthweave,[16000,24000]);
  assert.ok(cacheRewardNames("dungeon").includes("XP"));
  sqlite.close();
});
test("Director previews one weapon and three tokens and reveals every awarded weapon",()=>{
  const director=readFileSync(new URL("../src/react-app/pages/Activities.tsx",import.meta.url),"utf8");
  assert.match(director,/cache-weapon-count/);
  assert.match(director,/cacheReveal\.weapons\.map/);
  assert.match(director,/result\.weapons\?\?/);
  assert.equal(CACHE_DEFINITIONS.pinnacle.weaponCount,1);
  assert.equal(CACHE_DEFINITIONS.vanguard.weaponCount,1);
  assert.equal(CACHE_DEFINITIONS.raid.weaponCount,1);
  assert.equal(CACHE_DEFINITIONS.dungeon.weaponCount,1);
});

test("historical readiness migration preserves earned caches and skips incomplete days",async()=>{
 const {db,sqlite}=database();
 // Emulate pre-index production data, including already-claimed days.
 sqlite.exec("CREATE TABLE pinnacle_clears_reset1(user_id INTEGER NOT NULL,day INTEGER NOT NULL,kind TEXT NOT NULL,activity_id TEXT NOT NULL,PRIMARY KEY(user_id,day,kind,activity_id)); CREATE TABLE pinnacle_claims_reset1(user_id INTEGER NOT NULL,day INTEGER NOT NULL,kind TEXT NOT NULL,token TEXT NOT NULL,PRIMARY KEY(user_id,day,kind));");
 const raidIds=ids({...ACTIVITIES.raids,...ACTIVITIES.daily.raids},3);
 const insert=sqlite.prepare("INSERT INTO pinnacle_clears_reset1 VALUES(?,?,?,?)");
 for(let d=day-1000;d<day;d++)insert.run(user,d,"raid",raidIds[0]);
 for(const d of [day-2,day-1])for(const id of raidIds.slice(1))insert.run(user,d,"raid",id);
 sqlite.prepare("INSERT INTO pinnacle_claims_reset1 VALUES(?,?,?,?)").run(user,day-2,"raid","claimed");
 insert.run(user,day,"raid",raidIds[0]);
 await ensurePinnacleTables(db);
 assert.deepEqual(sqlite.prepare("SELECT day FROM pinnacle_ready_reset1").all().map(r=>r.day),[day-1]);
 const progress=await getPinnacleProgress(db,user,day);
 assert.equal(progress.filter(p=>p.day<day).length,1);
 assert.equal(progress.find(p=>p.day===day-1).ready,true);
 assert.equal(progress.find(p=>p.kind==="raid"&&p.day===day).completedCount,1);
 assert.equal(cacheClaimInsert(db,user,day-1,"raid","historical").run().meta.changes,1);
 assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM pinnacle_ready_reset1").get().n,0);
 assert.equal((await getPinnacleProgress(db,user,day)).filter(p=>p.day<day).length,0);
 // A new binding wrapper must not re-run the historical backfill.
 const wrapper={...db,batch(){throw Error("unexpected migration");}};
 await ensurePinnacleTables(wrapper);
 sqlite.close();
});
