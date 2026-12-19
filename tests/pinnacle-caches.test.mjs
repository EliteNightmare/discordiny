import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { ACTIVITIES } from "../src/worker/game/activities.ts";
import { CACHE_DEFINITIONS, CACHE_KINDS, cacheRewardNames, cacheKindFromFeedType } from "../src/shared/pinnacle-caches.ts";
import { appendCacheClear, buildCacheProgress, cacheClaimInsert, cacheClearForActivity, cacheWeaponSources, getPinnacleProgress } from "../src/worker/game/pinnacle-caches.ts";

function database() {
  const sqlite=new DatabaseSync(":memory:");
  const db={
    prepare(sql) {
      let args=[];
      return {bind(...values){args=values;return this;},
        run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};},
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
  assert.match(worker,/!isDailyShowdown && showdownResult.fullClear[\s\S]{0,250}"showdown",showdownActivity.id/);
  assert.match(worker,/result.fullClear[\s\S]{0,250}vanguardActivity.type,vanguardActivity.id/);
  assert.match(worker,/result.fullClear[\s\S]{0,250}"infiltration",currentInfiltration.id/);
  assert.equal(worker.match(/appendCacheClear\(c.env.DB/g)?.length,5);
  assert.match(worker,/cacheClaimInsert\(db,user,day,kind,token\)/);
  assert.match(worker,/player_upgrade_materials\(user_id,material_name,amount\) SELECT \?,\?,\? WHERE "\+guard/);
});
