import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {dailyResetIndex,dailyResetStartSeconds,secondsUntilDailyReset} from "../src/shared/daily-reset.ts";
import {getPinnacleProgress} from "../src/worker/game/pinnacle-caches.ts";
import {ACTIVITIES} from "../src/worker/game/activities.ts";
import {appendCacheClear,cacheWeaponSources} from "../src/worker/game/pinnacle-caches.ts";
import {weeklyCacheStart,WEEK_MS,WEEKLY_DEFINITIONS,weeklyRewardRanges} from "../src/shared/weekly-caches.ts";
import {TOKEN_STORE_OFFERS,WEAPON_TOKEN_COST} from "../src/shared/weapon-tokens.ts";
import {VAULT_CATEGORIES} from "../src/shared/vault-categories.ts";
import {CACHE_DEFINITIONS,CACHE_KINDS,cacheKindFromFeedType,cacheFeedIsWeekly} from "../src/shared/pinnacle-caches.ts";
import {registerHooks} from "node:module";
const hook=registerHooks({resolve(specifier,context,next){
  if(["./activities","./destiny-links","../bungie-detections"].includes(specifier)&&context.parentURL?.includes("/worker/"))return next(specifier+".ts",context);
  return next(specifier,context);
}});
const {ensureRules}=await import("../src/worker/game/destiny-rules.ts");
const {openWeeklyCache,readWeeklyStatus,readWeeklyPinnedProgress}=await import("../src/worker/game/weekly-caches.ts");
const {cacheWeaponPool,rollCacheWeapons}=await import("../src/worker/game/cache-weapons.ts");
const {purchaseTokenWeapon,weaponTokenBalance,isTokenWeaponSource,tokenWeaponPrices,exchangeTokenMaterial,exchangeStoreMaterial}=await import("../src/worker/game/weapon-tokens.ts");
hook.deregister();

function database(tracker=true) {
  const sqlite=new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE weapons(name TEXT PRIMARY KEY, source TEXT, rarity TEXT);
    CREATE TABLE player_weapons(user_id INTEGER, weapon_name TEXT, masterwork INTEGER, PRIMARY KEY(user_id,weapon_name));
    CREATE TABLE player_currencies(user_id INTEGER,currency_name TEXT,amount INTEGER,PRIMARY KEY(user_id,currency_name));
    CREATE TABLE player_upgrade_materials(user_id INTEGER,material_name TEXT,amount INTEGER,PRIMARY KEY(user_id,material_name));
    CREATE TABLE player_profiles(user_id INTEGER PRIMARY KEY,exp INTEGER);
    CREATE TABLE global_activity_feed(user_id INTEGER,activity_name TEXT,activity_type TEXT,result TEXT,weapon_name TEXT,weapon_adept INTEGER);
    INSERT INTO player_profiles VALUES(7,0),(8,0);
  `);
  if(tracker)sqlite.exec("CREATE TABLE d2_tracker_payouts(membership TEXT,instance TEXT,user_id INTEGER,period TEXT,category TEXT,payload TEXT,paid_at TEXT,claim_id TEXT,PRIMARY KEY(user_id,instance))");
  const db={
    prepare(sql){
      let args=[];
      return {bind(...values){args=values;return this;},
        run(){if(/^SELECT\b/i.test(sql))return{meta:{changes:0},results:sqlite.prepare(sql).all(...args)};return{meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};},
        all(){return {results:sqlite.prepare(sql).all(...args)};},
        first(){return sqlite.prepare(sql).get(...args)??null;}};
    },
    async batch(writes){sqlite.exec("BEGIN");try{const result=writes.map(s=>s.run());sqlite.exec("COMMIT");return result;}catch(e){sqlite.exec("ROLLBACK");throw e;}},
  };
  return {db,sqlite};
}
const week=Date.UTC(2026,11,15,17),now=week+3*86400000,user=7;
const ids=(pool,n)=>Object.keys(pool).slice(0,n);
const pools={raid:{...ACTIVITIES.raids,...ACTIVITIES.daily.raids},dungeon:{...ACTIVITIES.dungeons,...ACTIVITIES.daily.dungeons},solo_ops:ACTIVITIES.solo_ops,fireteam_ops:ACTIVITIES.fireteam_ops,arena_ops:ACTIVITIES.arena_ops,infiltration:ACTIVITIES.infiltrations,showdown:ACTIVITIES.showdowns,daily_showdown:ACTIVITIES.daily.showdowns,crawl_secret:ACTIVITIES.crawls};
async function clear(db,objective,id,at=now,u=user) {
  const writes=[];
  await appendCacheClear(db,writes,u,Math.floor(at/86400000),objective,id,at);
  await db.batch(writes);
}
async function website(db,kind) {
  for(const o of WEEKLY_DEFINITIONS[kind].website){
    const pool=Object.keys(pools[o.key]);
    for(let i=0;i<o.required;i++)await clear(db,o.key,pool[i%pool.length],now+i*1000);
  }
}
let instance=0;
function game(sqlite,category,at=now,u=user){
  sqlite.prepare("INSERT INTO d2_tracker_payouts VALUES(?,?,?,?,?,?,?,?)").run("membership"+u,String(++instance),u,new Date(at).toISOString(),category,"{}",new Date(now).toISOString(),"claim"+instance);
}
function games(sqlite,kind,shortLast=false){
  const objectives=WEEKLY_DEFINITIONS[kind].game;
  for(const [index,o] of objectives.entries()){
    const n=o.required-(shortLast&&index===objectives.length-1?1:0);
    for(let i=0;i<n;i++)game(sqlite,o.categories[i%o.categories.length]);
  }
}
function catalog(sqlite,rows){for(const [name,source,rarity="legendary"] of rows)sqlite.prepare("INSERT INTO weapons VALUES(?,?,?)").run(name,source,rarity);}
const get=(state,kind)=>state.caches.find(c=>c.kind===kind);
test("Tuesday 17 UTC reset is exact and all four reward budgets are five times daily",()=>{
  assert.equal(weeklyCacheStart(week-1),week-WEEK_MS);
  assert.equal(weeklyCacheStart(week),week);
  assert.equal(weeklyCacheStart(week+WEEK_MS-1),week);
  assert.equal(weeklyCacheStart(week+WEEK_MS),week+WEEK_MS);
  for(const kind of CACHE_KINDS){
    const d=CACHE_DEFINITIONS[kind],ranges=weeklyRewardRanges(kind);
    assert.deepEqual(ranges["Lumia Leaves"],[d.leaves*5,d.leaves*5]);
    for(const [name,r] of Object.entries({...d.currencies,...d.upgrades,XP:d.xp}))assert.deepEqual(ranges[name],r.map(n=>n*5));
    assert.equal(WEEKLY_DEFINITIONS[kind].icon[0],kind[0].toUpperCase());
    assert.match(WEEKLY_DEFINITIONS[kind].icon,/CacheBundle\.png$/);
    assert.equal(cacheKindFromFeedType("weekly_"+kind+"_cache"),kind);
    assert.equal(cacheFeedIsWeekly("weekly_"+kind+"_cache"),true);
  }
});
test("total and unique website objectives and each paid PGCR quota are independent",async()=>{
  const {db,sqlite}=database();
  for(const kind of CACHE_KINDS)await website(db,kind);
  game(sqlite,"raid",week-1);game(sqlite,"raid",week+WEEK_MS);game(sqlite,"raid",now,8);
  game(sqlite,"raid",now,8);
  for(const kind of CACHE_KINDS){
    games(sqlite,kind,true);
    const v=get(await readWeeklyStatus(db,user,now),kind);
    assert.equal(v.website.every(o=>o.completed===o.required),true,kind);
    const missing=v.inGame.at(-1);
    assert.equal(missing.completed,missing.required-1,kind);
    assert.equal(v.ready,false);
    assert.equal(await openWeeklyCache(db,user,week,kind,now),null);
    game(sqlite,WEEKLY_DEFINITIONS[kind].game.at(-1).categories.at(-1));
    assert.equal(get(await readWeeklyStatus(db,user,now),kind).ready,true,kind);
  }
  assert.equal(get(await readWeeklyStatus(db,user,week+WEEK_MS),"raid").ready,false);
  sqlite.close();
});
test("Vanguard accepts 7 verified clears of any Ops category or combination; no other activity, account or week can contribute",async()=>{
  const categories=["solo_ops","fireteam_ops","arena_ops"];
  assert.deepEqual(WEEKLY_DEFINITIONS.vanguard.website.map(o=>o.required),[10,15,8]);
  for(const sequence of [...categories.map(category=>Array(7).fill(category)),Array.from({length:7},(_,i)=>categories[i%3])]){
    const {db,sqlite}=database();
    await website(db,"vanguard");
    for(const category of sequence.slice(0,6))game(sqlite,category);
    game(sqlite,"raid");game(sqlite,"dungeon");game(sqlite,"crawl");
    game(sqlite,"solo_ops",week-1);game(sqlite,"fireteam_ops",week+WEEK_MS);game(sqlite,"arena_ops",now,8);
    let status=get(await readWeeklyStatus(db,user,now),"vanguard");
    assert.equal(status.inGame.length,1);
    assert.deepEqual(status.inGame[0],{key:"vanguard",label:"Destiny 2 Vanguard Ops clears",required:7,completed:6,eligibleActivities:[]});
    assert.equal(status.ready,false);
    assert.equal(await openWeeklyCache(db,user,week,"vanguard",now),null);
    game(sqlite,sequence[6]);
    status=get(await readWeeklyStatus(db,user,now),"vanguard");
    assert.equal(status.inGame[0].completed,7);
    assert.equal(status.ready,true);
    assert.ok(await openWeeklyCache(db,user,week,"vanguard",now));
    assert.equal(await openWeeklyCache(db,user,week,"vanguard",now),null);
    sqlite.close();
  }
});
test("weekly repeated same-day runs count towards total but do not inflate unique progress; old recorded rows survive",async()=>{
  const {db,sqlite}=database();
  const raid=ids(pools.raid,1)[0],inf=ids(pools.infiltration,1)[0];
  await clear(db,"raid",raid,week-1);await clear(db,"raid",raid,week);await clear(db,"raid",raid,week+1000);await clear(db,"raid",raid,week+86400000);
  await clear(db,"infiltration",inf,week);await clear(db,"infiltration",inf,week+1000);await clear(db,"infiltration",inf,week+86400000);
  sqlite.prepare("INSERT INTO weekly_cache_clears VALUES(?,?,?,?,?,?)").run(user,week,"raid","raid",raid,123);
  const oldOther=ids(pools.raid,2)[1];
  sqlite.prepare("INSERT INTO weekly_cache_clears VALUES(?,?,?,?,?,?)").run(user,week,"raid","raid",oldOther,123);
  const state=await readWeeklyStatus(db,user,now);
  assert.deepEqual(get(state,"raid").website.map(o=>o.completed),[5,2]);
  assert.equal(get(state,"pinnacle").website[0].completed,3);
  assert.equal(get(state,"pinnacle").website[1].completed,0);
  assert.equal(get(state,"pinnacle").website[2].completed,0);
  sqlite.close();
});
test("weekly Raid and Dungeon require both total and unique objectives, including when total is already reached",async()=>{
  const {db,sqlite}=database();
  for(const kind of ["raid","dungeon"]){
    const first=Object.keys(pools[kind])[0],def=WEEKLY_DEFINITIONS[kind].website;
    games(sqlite,kind);
    for(let i=0;i<def[0].required;i++)await clear(db,kind,first,now+i);
    let status=get(await readWeeklyStatus(db,user,now),kind);
    assert.equal(status.website[0].completed,def[0].required);
    assert.equal(status.website[1].completed,1);
    assert.equal(status.ready,false);
    assert.equal(await openWeeklyCache(db,user,week,kind,now),null);
    for(const id of Object.keys(pools[kind]).slice(1,def[1].required))await clear(db,kind,id);
    status=get(await readWeeklyStatus(db,user,now),kind);
    assert.equal(status.ready,true);
  }
  sqlite.close();
});
test("Daily Showdowns do not count for Pinnacle cache website or in-game objectives or loot; seven crawl secrets suffice",async()=>{
  const {db,sqlite}=database();
  await readWeeklyStatus(db,user,now);
  const daily=Object.keys(ACTIVITIES.daily.showdowns)[0];
  const old=sqlite.prepare("INSERT INTO weekly_cache_runs_v2 VALUES(?,?,?,?,?,?)");
  old.run(user,week,"pinnacle","daily_showdown",daily,8);
  await clear(db,"daily_showdown",daily,now);
  await clear(db,"daily_showdown",daily,now+1);
  assert.equal(sqlite.prepare("SELECT clear_count FROM weekly_cache_runs_v2 WHERE user_id=? AND objective='daily_showdown'").get(user).clear_count,8);
  for(let i=0;i<7;i++)game(sqlite,"daily_showdown");
  const p=get(await readWeeklyStatus(db,user,now),"pinnacle");
  assert.deepEqual(p.website.map(o=>[o.key,o.required,o.completed]),[["infiltration",10,0],["showdown",7,0],["crawl_secret",7,0]]);
  assert.equal(p.inGame[0].completed,0);
  assert.equal((await getPinnacleProgress(db,user,Math.floor(now/86400000))).find(c=>c.kind==="pinnacle").completedCount,0);
  for(const a of Object.values(ACTIVITIES.daily.showdowns))assert.ok(!cacheWeaponSources("pinnacle").includes(a.weapon_source));
  await website(db,"pinnacle");
  assert.equal(get(await readWeeklyStatus(db,user,now),"pinnacle").ready,false);
  games(sqlite,"pinnacle");
  const completed=get(await readWeeklyStatus(db,user,now),"pinnacle");
  assert.equal(completed.ready,true);
  assert.equal(completed.website.find(o=>o.key==="crawl_secret").completed,7);
  assert.equal(completed.inGame[0].completed,7);
  catalog(sqlite,[["Daily Crown","cos"],["Daily Spire","sos"],["Daily Eater","eow"]]);
  const receipt=await openWeeklyCache(db,user,week,"pinnacle",now);
  assert.deepEqual(receipt.weapons,[]);
  assert.equal(receipt.rewards["Weapon Token"],13);
  sqlite.close();
});
test("cache rolls honor 20% and 30% thresholds, named variants, no duplicates, and per-roll fallback",()=>{
  const pool=cacheWeaponPool([
    {name:"Raid A",source:"lw",rarity:"legendary"},
    {name:"Raid B",source:"vog",rarity:"legendary"},
    {name:"Raid B (Timelost)",source:"vog",rarity:"adept"},
    {name:"Exotic",source:"lw",rarity:"exotic"}]);
  assert.equal(pool.length,4);
  assert.ok(pool.some(w=>w.name==="Raid B (Timelost)"&&w.adept));
  assert.equal(rollCacheWeapons(pool,1,()=>.199).weapons[0].adept,true);
  assert.equal(rollCacheWeapons(pool,1,()=>.20).weapons[0].adept,false);
  const adepts=pool.filter(w=>w.adept);
  assert.equal(rollCacheWeapons(adepts,1,()=>.299).weapons[0].adept,true);
  assert.deepEqual(rollCacheWeapons(adepts,2,()=>.30),{weapons:[],bonusTokens:6});
  assert.deepEqual(rollCacheWeapons([],2),{weapons:[],bonusTokens:6});
  const normal=pool.find(w=>!w.adept);
  assert.deepEqual(rollCacheWeapons([normal,...adepts],2,()=>.9),{weapons:[normal],bonusTokens:3});
  assert.equal(new Set(rollCacheWeapons(pool,2,()=>.05).weapons.map(w=>w.name)).size,2);
});
test("Vault weapon prices follow all displayed categories and exclude Daily Showdowns, Fishing and Events",()=>{
  assert.deepEqual(WEAPON_TOKEN_COST,{pinnacle:{normal:7,adept:11},vanguard:{normal:6,adept:9},destinations:{normal:7,adept:11},endgame:{normal:8,adept:13}});
  for(const c of VAULT_CATEGORIES){
    for(const a of c.activities??[]){
      const expected=a.group==="Daily Showdowns"?undefined:WEAPON_TOKEN_COST[c.slug];
      assert.deepEqual(tokenWeaponPrices(a.weaponSource),expected,a.weaponSource);
      assert.equal(isTokenWeaponSource(a.weaponSource),!!expected);
    }
  }
  for(const source of ["events","plaguelands","fishing","cos","sos","eow","elivagar","unknown"])assert.equal(tokenWeaponPrices(source),undefined);
  const worker=readFileSync(new URL("../src/worker/index.ts",import.meta.url),"utf8");
  assert.match(worker,/const tokenPrices=c.env.DISCORDINY_ENV==="beta"\?tokenWeaponPrices\(source\):undefined/);
  assert.match(worker,/tokenCost:tokenPool.has\(normalName\)\?tokenPrices\?\.normal:undefined/);
  assert.match(worker,/tokenCost:tokenPool.has\(specialName\)\?tokenPrices\?\.adept:undefined/);
});
test("Vault purchasing charges the correct category price for every Normal and Adept tier",async()=>{
  const {db,sqlite}=database();
  catalog(sqlite,[["Raid","lw"],["Raid (Timelost)","lw","adept"],["Vanguard","gm"],["Pinnacle","sieve"],["Destination","edz"],["Dungeon","goa"],["Daily","cos"],["Daily Two","sos"],["Daily Three","eow"],["Fish","fishing"],["Event","events"],["Plague","plaguelands"],["Exotic","lw","exotic"]]);
  sqlite.prepare("INSERT INTO player_currencies VALUES(?,?,?)").run(user,"Weapon Token",72);
  for(const [name,source] of [["Daily","cos"],["Daily Two","sos"],["Daily Three","eow"],["Fish","fishing"],["Event","events"],["Plague","plaguelands"],["Exotic","lw"],["Fake","lw"]]){
    assert.equal((await purchaseTokenWeapon(db,user,source,name)).status,400);
  }
  assert.equal(await weaponTokenBalance(db,user),72);
  let balance=72;
  for(const [name,source,normal,special,suffix] of [
    ["Pinnacle","sieve",7,11,"Adept"],
    ["Vanguard","gm",6,9,"Adept"],
    ["Destination","edz",7,11,"Adept"],
    ["Raid","lw",8,13,"Timelost"],
  ]){
    for(const [weapon,price] of [[name,normal],[name+" ("+suffix+")",special]]){
      const result=await purchaseTokenWeapon(db,user,source,weapon);
      balance-=price;
      assert.deepEqual([result.success,result.cost,result.balance],[true,price,balance]);
    }
  }
  assert.equal(await weaponTokenBalance(db,user),0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM player_weapons WHERE user_id=?").get(user).n,8);
  assert.equal((await purchaseTokenWeapon(db,user,"goa","Dungeon")).status,409);
  assert.equal((await purchaseTokenWeapon(db,8,"lw","Raid")).status,409);
  const announcements=sqlite.prepare("SELECT user_id,activity_name,activity_type,result,weapon_name,weapon_adept FROM global_activity_feed").all();
  assert.equal(announcements.length,8);
  assert.ok(announcements.every(row=>row.user_id===user&&row.activity_name==="Vault · Weapon Tokens"&&row.activity_type==="weapon_purchase"&&row.result==="PURCHASE"));
  assert.deepEqual(announcements.map(row=>[row.weapon_name,row.weapon_adept]),[
    ["Pinnacle",0],["Pinnacle (Adept)",1],["Vanguard",0],["Vanguard (Adept)",1],["Destination",0],["Destination (Adept)",1],["Raid",0],["Raid (Timelost)",1],
  ]);
  sqlite.close();
});
test("Vault category prices retain atomic duplicate and overspend protections",async()=>{
  const {db,sqlite}=database();
  catalog(sqlite,[["Raid","lw"],["Raid (Adept)","lw","adept"],["Dungeon","goa"],["Vanguard","gm"]]);
  sqlite.prepare("INSERT INTO player_currencies VALUES(?,?,?)").run(user,"Weapon Token",35);
  const results=await Promise.all([purchaseTokenWeapon(db,user,"lw","Raid (Adept)"),purchaseTokenWeapon(db,user,"lw","Raid (Adept)")]);
  assert.equal(results.filter(r=>r.success).length,1);
  assert.equal(await weaponTokenBalance(db,user),22);
  await purchaseTokenWeapon(db,user,"lw","Raid");
  assert.equal(await weaponTokenBalance(db,user),14);
  await purchaseTokenWeapon(db,user,"goa","Dungeon");
  assert.equal(await weaponTokenBalance(db,user),6);
  const normals=await Promise.all([purchaseTokenWeapon(db,user,"gm","Vanguard"),purchaseTokenWeapon(db,user,"gm","Vanguard")]);
  assert.equal(normals.filter(r=>r.success).length,1);
  assert.equal(await weaponTokenBalance(db,user),0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM player_weapons WHERE user_id=?").get(user).n,4);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM global_activity_feed WHERE user_id=? AND activity_type='weapon_purchase'").get(user).n,4);
  sqlite.close();
});
test("weapon purchase and announcement commit together or roll back together",async()=>{
  const {db,sqlite}=database();
  catalog(sqlite,[["Raid","lw"]]);
  sqlite.prepare("INSERT INTO player_currencies VALUES(?,?,?)").run(user,"Weapon Token",10);
  sqlite.exec("CREATE TRIGGER reject_purchase_announcement BEFORE INSERT ON global_activity_feed BEGIN SELECT RAISE(ABORT,'announcement failure'); END");
  await assert.rejects(purchaseTokenWeapon(db,user,"lw","Raid"),/announcement failure/);
  assert.equal(await weaponTokenBalance(db,user),10);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM player_weapons").get().n,0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM weapon_token_purchases").get().n,0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM global_activity_feed").get().n,0);
  sqlite.exec("DROP TRIGGER reject_purchase_announcement");
  assert.equal((await purchaseTokenWeapon(db,user,"lw","Raid")).success,true);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM global_activity_feed").get().n,1);
  sqlite.close();
});
test("Token Store exchanges exact upgrade material quantities and validates server-side offers",async()=>{
  const {db,sqlite}=database();
  sqlite.prepare("INSERT INTO player_currencies VALUES(?,?,?)").run(user,"Weapon Token",7);
  const expected=[
    ["enhancement-core","Enhancement Core",1,500],
    ["enhancement-prism","Enhancement Prism",1,350],
    ["ascendant-shard","Ascendant Shard",2,175],
    ["ascendant-alloy","Ascendant Alloy",3,100],
  ];
  assert.deepEqual(TOKEN_STORE_OFFERS.map(o=>[o.id,o.material,o.cost,o.amount]),expected);
  sqlite.prepare("INSERT INTO player_upgrade_materials VALUES(?,?,?)").run(user,"Enhancement Core",12);
  assert.equal((await exchangeTokenMaterial(db,user,"invalid")).status,400);
  assert.equal((await exchangeTokenMaterial(db,user,{id:"enhancement-core",cost:0,amount:9000})).status,400);
  assert.equal(await weaponTokenBalance(db,user),7);
  let balance=7;
  for(const [id,material,cost,amount] of expected){
    const receipt=await exchangeTokenMaterial(db,user,id);
    balance-=cost;
    assert.equal(receipt.success,true);
    assert.deepEqual([receipt.material,receipt.cost,receipt.amount,receipt.balance],[material,cost,amount,balance]);
    assert.equal(receipt.materialBalance,amount+(material==="Enhancement Core"?12:0));
    assert.equal(sqlite.prepare("SELECT amount FROM player_upgrade_materials WHERE user_id=? AND material_name=?").get(user,material).amount,receipt.materialBalance);
  }
  assert.equal(await weaponTokenBalance(db,user),0);
  assert.equal((await exchangeTokenMaterial(db,user,"enhancement-core")).status,409);
  assert.equal((await exchangeTokenMaterial(db,8,"enhancement-core")).status,409);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM weapon_token_material_exchanges").get().n,4);
  assert.equal(sqlite.prepare("SELECT amount FROM player_upgrade_materials WHERE user_id=? AND material_name=?").get(user,"Enhancement Core").amount,512);
  sqlite.close();
});
test("Token Store and weapon purchases share the same atomic token balance",async()=>{
  const {db,sqlite}=database();
  catalog(sqlite,[["Raid","lw"]]);
  sqlite.prepare("INSERT INTO player_currencies VALUES(?,?,?)").run(user,"Weapon Token",8);
  const results=await Promise.all([
    purchaseTokenWeapon(db,user,"lw","Raid"),
    exchangeTokenMaterial(db,user,"ascendant-alloy"),
    exchangeTokenMaterial(db,user,"ascendant-alloy"),
  ]);
  const successes=results.filter(r=>r.success);
  const spent=successes.reduce((sum,r)=>sum+r.cost,0);
  const boughtWeapon=successes.some(r=>r.cost===8);
  assert.ok(spent===8||spent===6);
  assert.equal(await weaponTokenBalance(db,user),8-spent);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM player_weapons WHERE user_id=?").get(user).n,boughtWeapon?1:0);
  assert.equal(sqlite.prepare("SELECT amount FROM player_upgrade_materials WHERE user_id=? AND material_name=?").get(user,"Ascendant Alloy")?.amount??0,boughtWeapon?0:200);
  sqlite.close();
});
test("Exchange Store bulk trades debit both inputs and return authoritative wallet totals",async()=>{
  const {db,sqlite}=database();
  sqlite.prepare("INSERT INTO player_currencies VALUES(?,?,?)").run(user,"Weapon Token",20);
  sqlite.prepare("INSERT INTO player_currencies VALUES(?,?,?)").run(user,"Glimmer",1_000_000);
  sqlite.prepare("INSERT INTO player_upgrade_materials VALUES(?,?,?)").run(user,"Enhancement Core",500);
  const prism=await exchangeStoreMaterial(db,user,"core-to-prism",25);
  assert.equal(prism.success,true);
  assert.equal(prism.amount,25);
  assert.equal(prism.upgradeMaterials["Enhancement Core"],250);
  assert.equal(prism.upgradeMaterials["Enhancement Prism"],25);
  assert.equal(prism.currencies.Glimmer,875000);
  const tokens=await exchangeStoreMaterial(db,user,"enhancement-prism",3);
  assert.equal(tokens.cost,3);
  assert.equal(tokens.amount,1050);
  assert.equal(tokens.balance,17);
  const shard=await exchangeStoreMaterial(db,user,"prism-to-shard",10);
  assert.equal(shard.amount,10);
  assert.equal(shard.upgradeMaterials["Enhancement Prism"],1005);
  assert.equal(shard.currencies.Glimmer,775000);
  const alloy=await exchangeStoreMaterial(db,user,"prism-to-alloy",25);
  assert.equal(alloy.amount,25);
  assert.equal(alloy.upgradeMaterials["Enhancement Prism"],655);
  assert.equal(alloy.currencies.Glimmer,400000);
  assert.equal(alloy.upgradeMaterials["Ascendant Shard"],10);
  assert.equal(alloy.upgradeMaterials["Ascendant Alloy"],25);
  assert.equal(alloy.balance,17);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM material_exchange_receipts_v1").get().n,3);
  assert.equal((await exchangeTokenMaterial(db,user,"core-to-prism",1)).status,400);
  for(const quantity of [0,-1,1.1,null,"10",NaN,Infinity,100001])assert.equal((await exchangeStoreMaterial(db,user,"core-to-prism",quantity)).status,400);
  sqlite.close();
});
test("Exchange Store cannot partially debit or double-spend materials or Glimmer",async()=>{
  const {db,sqlite}=database();
  sqlite.prepare("INSERT INTO player_currencies VALUES(?,?,?)").run(user,"Glimmer",15000);
  sqlite.prepare("INSERT INTO player_upgrade_materials VALUES(?,?,?)").run(user,"Enhancement Prism",14);
  const insufficient=await exchangeStoreMaterial(db,user,"prism-to-shard",2);
  assert.equal(insufficient.status,409);
  assert.equal(insufficient.currencies.Glimmer,15000);
  assert.equal(insufficient.upgradeMaterials["Enhancement Prism"],14);
  const results=await Promise.all([exchangeStoreMaterial(db,user,"prism-to-alloy",1),exchangeStoreMaterial(db,user,"prism-to-alloy",1)]);
  assert.equal(results.filter(r=>r.success).length,1);
  assert.equal(results.filter(r=>r.status===409).length,1);
  assert.equal(sqlite.prepare("SELECT amount FROM player_currencies WHERE currency_name='Glimmer'").get().amount,0);
  assert.equal(sqlite.prepare("SELECT amount FROM player_upgrade_materials WHERE material_name='Enhancement Prism'").get().amount,0);
  assert.equal(sqlite.prepare("SELECT amount FROM player_upgrade_materials WHERE material_name='Ascendant Alloy'").get().amount,1);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM material_exchange_receipts_v1").get().n,1);
  sqlite.close();
});
test("Ascendant Shards and Alloys convert in both directions at 2:1 plus 10,000 Glimmer per exchange",async()=>{
  const {db,sqlite}=database();
  sqlite.prepare("INSERT INTO player_currencies VALUES(?,?,?)").run(user,"Glimmer",500000);
  sqlite.prepare("INSERT INTO player_upgrade_materials VALUES(?,?,?)").run(user,"Ascendant Shard",100);
  sqlite.prepare("INSERT INTO player_upgrade_materials VALUES(?,?,?)").run(user,"Ascendant Alloy",50);
  const alloys=await exchangeStoreMaterial(db,user,"shard-to-alloy",10);
  assert.equal(alloys.success,true);
  assert.equal(alloys.amount,10);
  assert.equal(alloys.upgradeMaterials["Ascendant Shard"],80);
  assert.equal(alloys.upgradeMaterials["Ascendant Alloy"],60);
  assert.equal(alloys.currencies.Glimmer,400000);
  const shards=await exchangeStoreMaterial(db,user,"alloy-to-shard",25);
  assert.equal(shards.success,true);
  assert.equal(shards.amount,25);
  assert.equal(shards.upgradeMaterials["Ascendant Shard"],105);
  assert.equal(shards.upgradeMaterials["Ascendant Alloy"],10);
  assert.equal(shards.currencies.Glimmer,150000);
  const insufficientMaterial=await exchangeStoreMaterial(db,user,"alloy-to-shard",6);
  assert.equal(insufficientMaterial.status,409);
  assert.equal(insufficientMaterial.upgradeMaterials["Ascendant Alloy"],10);
  assert.equal(insufficientMaterial.currencies.Glimmer,150000);
  const insufficientGlimmer=await exchangeStoreMaterial(db,user,"shard-to-alloy",16);
  assert.equal(insufficientGlimmer.status,409);
  assert.equal(insufficientGlimmer.upgradeMaterials["Ascendant Shard"],105);
  assert.equal(insufficientGlimmer.currencies.Glimmer,150000);
  sqlite.close();
});
test("Vault Token Store uses R2 banner, shows balance, and is Beta-authenticated",()=>{
  const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
  const component=read("src/react-app/components/TokenStore.tsx");
  assert.match(component,/https:\/\/assets\.discordiny\.com\/banners\/general\/tokenstore\.png/);
  assert.equal((component.match(/url\("\$\{STORE_BANNER\}"\)/g)||[]).length,2);
  assert.match(component,/EXCHANGE_STORE_OFFERS\.filter/);
  assert.match(read("src/react-app/pages/Vault.tsx"),/<TokenStore balance=\{overview.weaponTokens\}/);
  const worker=read("src/worker/index.ts");
  const route=worker.slice(worker.indexOf('app.post("/api/game/vault/token-store"'),worker.indexOf('app.post("/api/game/vault/favorites"'));
  assert.match(route,/DISCORDINY_ENV!=="beta"/);
  assert.match(route,/await vaultUserId\(c\)/);
  assert.match(route,/exchangeTokenMaterial\(c.env.DB,user,body\?\.offerId,body\?\.quantity\)/);
  assert.match(route,/exchangeStoreMaterial\(c.env.DB,user,body\?\.offerId,body\?\.quantity\)/);
});
test("open one weekly raid cache, grant two unique drops, seven tokens, and five-times rewards without a selection",async()=>{
  const {db,sqlite}=database();
  catalog(sqlite,[["Raid A","lw"],["Raid B","gos"],["Raid C","dsc"],["Raid D","kf"],["Raid E","vow"],["Dungeon","goa"],["Exotic","lw","exotic"]]);
  await website(db,"raid");games(sqlite,"raid");
  const receipt=await openWeeklyCache(db,user,week,"raid",now);
  for(const name of ["Ascendant Shard","Ascendant Alloy"]){
    assert.equal(receipt.rewards[name],5000);
    assert.deepEqual(weeklyRewardRanges("raid")[name],[5000,5000]);
    assert.equal(sqlite.prepare("SELECT amount FROM player_upgrade_materials WHERE user_id=? AND material_name=?").get(user,name).amount,5000);
  }
  assert.equal(receipt.weapons.length,2);
  assert.equal(new Set(receipt.weapons.map(w=>w.name)).size,2);
  for(const [name,[min,max]] of Object.entries(weeklyRewardRanges("raid"))){
    const amount=name==="XP"?receipt.xp:receipt.rewards[name];assert.ok(amount>=min&&amount<=max);
  }
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM player_weapons WHERE user_id=?").get(user).n,2);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM global_activity_feed WHERE activity_type='weekly_raid_cache'").get().n,2);
  assert.equal(await openWeeklyCache(db,user,week,"raid",now),null);
  const status=await readWeeklyStatus(db,user,week+WEEK_MS);
  assert.equal(status.pending.length,0);
  assert.equal(receipt.rewards["Weapon Token"],7);
  sqlite.close();
});
test("empty and completed cache collections pay tokens instead of unfilled rolls, not out-of-category weapons",async()=>{
  const {db,sqlite}=database();
  await website(db,"vanguard");games(sqlite,"vanguard");
  const v=await openWeeklyCache(db,user,week,"vanguard",now);
  assert.deepEqual(v.weapons,[]);assert.equal(v.rewards["Lumia Leaves"],2500);
  assert.equal(v.rewards["Weapon Token"],13);
  assert.equal(get(await readWeeklyStatus(db,user,now),"vanguard").choice,null);
  await website(db,"pinnacle");games(sqlite,"pinnacle");
  catalog(sqlite,[["Pinnacle","coil"],["Global","goa"],["Daily","cos"]]);
  sqlite.prepare("INSERT INTO player_weapons VALUES(?,?,0)").run(user,"Pinnacle");
  sqlite.prepare("INSERT INTO player_weapons VALUES(?,?,0)").run(user,"Pinnacle (Adept)");
  const p=await openWeeklyCache(db,user,week,"pinnacle",now);
  assert.deepEqual(p.weapons,[]);assert.equal(p.rewards["Weapon Token"],13);
  sqlite.close();
});
test("missing tracker table never breaks the panel or permits weekly payout; choice input validated",async()=>{
  const {db,sqlite}=database(false);
  await website(db,"dungeon");
  const s=await readWeeklyStatus(db,user,now);
  assert.equal(s.trackerAvailable,false);assert.equal(get(s,"dungeon").ready,false);
  assert.equal(await openWeeklyCache(db,user,week,"dungeon",now),null);
  sqlite.close();
});
test("weekly endpoints are Beta session-scoped, icons route to PNG bundle assets, and Director launches the panel",()=>{
  const worker=readFileSync(new URL("../src/worker/index.ts",import.meta.url),"utf8");
  assert.match(worker,/WEEKLY_DEFINITIONS\[kind\]\.icon/);
  assert.match(worker,/app\.get\("\/api\/game\/weekly-cache\/status"[\s\S]{0,150}DISCORDINY_ENV!=="beta"/);
  assert.match(worker,/app\.post\("\/api\/game\/weekly-cache\/claim"[\s\S]{0,150}DISCORDINY_ENV!=="beta"/);
  const director=readFileSync(new URL("../src/react-app/pages/Activities.tsx",import.meta.url),"utf8");
  assert.match(director,/className="director-weekly-caches" onClick/);
  assert.match(director,/<WeeklyCaches onClose/);
});
test("all legacy pending choices convert to eight tokens exactly once across users and weeks",async()=>{
  const {db,sqlite}=database();
  sqlite.exec("CREATE TABLE weekly_cache_claims(user_id INTEGER,week_start INTEGER,kind TEXT,token TEXT UNIQUE,receipt TEXT,choice_token TEXT UNIQUE,choice_receipt TEXT,PRIMARY KEY(user_id,week_start,kind))");
  const insert=sqlite.prepare("INSERT INTO weekly_cache_claims VALUES(?,?,?,?,?,?,?)");
  const receipt=JSON.stringify({rewards:{},xp:0,weapons:[]});
  insert.run(user,week,"raid","old1",receipt,null,null);
  insert.run(user,week-WEEK_MS,"dungeon","old2",receipt,null,null);
  insert.run(8,week,"pinnacle","old3",receipt,null,null);
  insert.run(user,week,"vanguard","old4",receipt,"already redeemed",JSON.stringify({label:"Already redeemed",rewards:{},weapons:[]}));
  await readWeeklyStatus(db,user,now);
  const balance=u=>sqlite.prepare("SELECT amount FROM player_currencies WHERE user_id=? AND currency_name='Weapon Token'").get(u).amount;
  assert.equal(balance(user),16);assert.equal(balance(8),8);
  assert.equal((await readWeeklyStatus(db,user,now)).pending.length,0);
  assert.equal(balance(user),16);
  assert.equal(balance(user),16);
  sqlite.close();
});
test("daily reset keys preserve the old current date until 17:00 UTC, then advance at exactly the weekly reset hour",()=>{
  const at=week/1000,before=at-1,utcDay=Math.floor(at/86400);
  assert.equal(dailyResetIndex(before),utcDay);
  assert.equal(dailyResetIndex(at),utcDay+1);
  assert.equal(dailyResetIndex(at+7*3600),utcDay+1);
  assert.equal(secondsUntilDailyReset(before),1);
  assert.equal(secondsUntilDailyReset(at),86400);
  assert.equal(dailyResetStartSeconds(utcDay+1),at);
  const worker=readFileSync(new URL("../src/worker/index.ts",import.meta.url),"utf8");
  assert.match(worker,/intervalSeconds===DAILY_ROTATION_SECONDS \? dailyResetIndex\(nowSeconds\)/);
  assert.match(worker,/intervalSeconds===DAILY_ROTATION_SECONDS\)return secondsUntilDailyReset\(nowSeconds\)/);
  assert.match(worker,/getPinnacleProgress\(c.env.DB, session.user_id, dailyResetIndex\(nowSeconds\)\)/);
  const home=readFileSync(new URL("../src/react-app/pages/Home.tsx",import.meta.url),"utf8");
  assert.match(home,/secondsUntilDailyReset\(Math.floor\(Date.now\(\)\/1000\)\)/);
  const director=readFileSync(new URL("../src/react-app/pages/Activities.tsx",import.meta.url),"utf8");
  assert.match(director,/director-tracker-warning/);
  assert.match(director,/director-weekly-pile[^>]*src="\/api\/game\/cache\/icon\?kind=pile"/);
  assert.match(worker,/kind==="pile"\?"CachePile\.png"/);
});

test("weekly reward previews are always visible and the popup uses dark themed scrollbars",()=>{
  const source=readFileSync(new URL("../src/react-app/components/WeeklyCaches.tsx",import.meta.url),"utf8");
  const css=readFileSync(new URL("../src/react-app/components/WeeklyCaches.css",import.meta.url),"utf8");
  const preview=source.slice(source.indexOf("function RewardPreview"),source.indexOf("export default function WeeklyCaches"));
  assert.match(preview,/<section className="weekly-preview"/);
  assert.doesNotMatch(preview,/<details|<summary/);
  assert.match(preview,/WEEKLY_WEAPON_COUNT/);
  assert.match(preview,/CACHE_WEAPON_TOOLTIP/);
  assert.match(preview,/WEEKLY_WEAPON_TOKENS/);
  assert.match(preview,/InfoHint/);
  assert.doesNotMatch(preview,/format\(min\)|format\(max\)/);
  assert.doesNotMatch(source,/TrackerHealthNotice/);
  assert.match(preview,/weeklyRewardRanges\(kind\)/);
  assert.match(css,/weekly-caches-dialog,\.weekly-choice select\{color-scheme:dark;scrollbar-width:thin;scrollbar-color:/);
});

test("weekly cache popup displays four equal-width columns on desktop and wraps on narrow screens",()=>{
  const css=readFileSync(new URL("../src/react-app/components/WeeklyCaches.css",import.meta.url),"utf8");
  assert.match(css,/\.weekly-caches-dialog\{width:min\(1360px,calc\(100vw - 28px\)\)/);
  assert.match(css,/\.weekly-caches-grid\{display:grid;grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(css,/@media\(max-width:1099px\)[^\n]*weekly-caches-grid\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css,/@media\(max-width:680px\)\{\.weekly-caches-grid\{grid-template-columns:1fr/);
});

test("weekly requirements use one in-game raid and dungeon, distinct tooltips use actual IDs and in-game lists use saved categories",async()=>{
  const {db,sqlite}=database();
  await ensureRules(db);
  const rule={run(name,difficulty,category){sqlite.prepare("INSERT INTO d2_grouped_reward_rules VALUES(?,?,?,?,NULL,1,1,0,'today')").run(name+difficulty+category,name,difficulty,category);}};
  rule.run("K1 Logistics","Standard","solo_ops");rule.run("K1 Logistics","Master","solo_ops");
  rule.run("The Warrior","Master","crawl");rule.run("A fireteam activity","Expert","fireteam_ops");
  rule.run("A different activity","Master","raid");
  const rids=ids(pools.raid,2);await clear(db,"raid",rids[0]);await clear(db,"raid",rids[0],now+1);await clear(db,"raid",rids[1]);
  const s=await readWeeklyStatus(db,user,now);
  const raid=get(s,"raid");
  assert.deepEqual(WEEKLY_DEFINITIONS.raid.website.map(o=>o.required),[7,5]);
  assert.deepEqual(WEEKLY_DEFINITIONS.dungeon.website.map(o=>o.required),[12,7]);
  assert.equal(raid.inGame[0].required,1);
  assert.equal(get(s,"dungeon").inGame[0].required,1);
  assert.deepEqual(raid.website.find(o=>o.count==="unique").completedActivities,rids.map(id=>pools.raid[id].name).sort((a,b)=>a.localeCompare(b)));
  assert.equal(raid.website.find(o=>o.count==="unique").completed,2);
  assert.deepEqual(get(s,"vanguard").inGame[0].eligibleActivities,[
    {name:"A fireteam activity",category:"fireteam_ops",difficulties:["Expert"]},
    {name:"K1 Logistics",category:"solo_ops",difficulties:["Master","Standard"]},
  ]);
  assert.deepEqual(get(s,"pinnacle").inGame[0].eligibleActivities,[{name:"The Warrior",category:"crawl",difficulties:["Master"]}]);
  sqlite.close();
});

test("pinned weekly progress agrees with the full status, without reading weapon choices or old receipts",async()=>{
  const {db,sqlite}=database();
  await website(db,"raid");games(sqlite,"raid");
  const full=get(await readWeeklyStatus(db,user,now),"raid");
  const pin=await readWeeklyPinnedProgress(db,user,"raid",now);
  assert.deepEqual(pin.website,full.website);assert.deepEqual(pin.inGame,full.inGame);
  assert.equal(pin.ready,true);assert.equal(pin.opened,false);
  const receipt=await openWeeklyCache(db,user,week,"raid",now);
  assert.ok(receipt);
  // A claimed cache normally needs the entire ownership/catalogue for its
  // reserved choice. A pinned progress widget must not perform those reads.
  const prepare=db.prepare;let collectionReads=0;
  db.prepare=query=>{if(/FROM weapons|FROM player_weapons/.test(query))collectionReads++;return prepare(query);};
  const opened=await readWeeklyPinnedProgress(db,user,"raid",now);
  assert.equal(opened.opened,true);assert.equal(opened.choiceRedeemed,true);
  assert.equal(collectionReads,0);
  assert.equal("choice" in opened,false);assert.equal("receipt" in opened,false);
  sqlite.close();
});

test("Sieve weapons are available to Pinnacle caches, and the retired Elivagar pool cannot reappear in random bundles",()=>{
 const pool=cacheWeaponPool([
  {name:"Die In Vain",source:"elivagar",rarity:"legendary"},
  {name:"Agape",source:"sieve",rarity:"legendary"},
  {name:"Agape (Adept)",source:"sieve",rarity:"adept"},
 ]);
 assert.deepEqual(pool.map(w=>[w.name,w.source]),[["Agape","sieve"],["Agape (Adept)","sieve"]]);
 assert.equal(pool.filter(w=>cacheWeaponSources("pinnacle").includes(w.source)).length,2);
});

test("daily and weekly card tracks accommodate every cache's objectives and rewards",()=>{
  for(const kind of CACHE_KINDS){
    assert.ok(CACHE_DEFINITIONS[kind].objectives.length<=3);
    assert.ok(WEEKLY_DEFINITIONS[kind].website.length<=3);
    assert.equal(WEEKLY_DEFINITIONS[kind].game.length,1);
    assert.ok(Object.keys(weeklyRewardRanges(kind)).length-1<=8);
  }
  const daily=readFileSync(new URL("../src/react-app/pages/Activities.css",import.meta.url),"utf8");
  const weekly=readFileSync(new URL("../src/react-app/components/WeeklyCaches.css",import.meta.url),"utf8");
  assert.match(daily,/\.director-drawer \.director-pinnacle-caches\{grid-auto-rows:1fr\}/);
  assert.match(weekly,/\.weekly-caches-grid\{grid-auto-rows:1fr\}/);
  assert.match(daily,/grid-template-rows:repeat\(2,24px\) 32px/);
  assert.match(weekly,/\.weekly-resource-icons\{[^}]*grid-template-rows:repeat\(2,24px\)/);
  assert.match(daily,/\.director-drawer \.director-cache-hero>\.cache-pin-button\{[^}]*width:30px;height:30px/);
  assert.match(weekly,/\.weekly-cache-card-title>\.cache-pin-button\{[^}]*width:30px;height:30px/);
});

test("opened weekly caches keep their objective and reward previews and expose receipts separately",()=>{
  const ui=readFileSync(new URL("../src/react-app/components/WeeklyCaches.tsx",import.meta.url),"utf8");
  assert.match(ui,/<div className="weekly-objectives">[\s\S]*?<RewardPreview kind=\{cache.kind\}\/>\s*\{cache.receipt\?/);
  assert.match(ui,/<\/article>\)\}<\/div>\s*\{openedCache\?\.receipt&&<section/);
  assert.match(ui,/VIEW REWARDS/);
  assert.match(ui,/<Receipt receipt=\{openedCache.receipt\}/);
  assert.match(ui,/<ChoiceReceipt receipt=\{openedCache.choiceReceipt\}/);
});


test("cache info markers center the i independent of font and preserve centering at each size",async()=>{
  const {readFileSync}=await import("node:fs");
  const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
  const shared=read("src/react-app/components/DirectorTooltip.css");
  assert.match(shared,/\.director-info-symbol\{[^}]*display:inline-grid[^}]*place-items:center[^}]*font-size:0/);
  assert.match(shared,/\.director-info-symbol::before,\.director-info-symbol::after\{[^}]*left:50%;transform:translateX\(-50%\)/);
  for(const path of ["src/react-app/pages/Activities.css","src/react-app/components/WeeklyCaches.css","src/react-app/components/PinnedCache.css"]){
    const css=read(path);
    assert.doesNotMatch(css,/\.director-info-symbol\{[^}]*(display:inline-flex|font-size:8px)/);
  }
});
test("weekly cache polling avoids schema scans and only refreshes eligible names on a catalogue revision",async()=>{
  const {db,sqlite}=database();await ensureRules(db);
  sqlite.exec("INSERT INTO d2_grouped_reward_rules VALUES('weekly-rule','First','Master','raid',NULL,1,1,0,'today')");
  const prepare=db.prepare,queries=[];db.prepare=query=>{queries.push(query);return prepare(query);};
  let result=await readWeeklyStatus(db,user,now);
  assert.equal(get(result,"raid").inGame[0].eligibleActivities[0].name,"First");
  const names=()=>queries.filter(q=>q.includes("SELECT DISTINCT name,category,difficulty FROM d2_grouped_reward_rules")).length;
  assert.equal(names(),1);
  for(let i=0;i<10;i++)await readWeeklyPinnedProgress(db,user,"raid",now);
  assert.equal(names(),1);
  assert.equal(queries.filter(q=>q.includes("sqlite_master")).length,0);
  assert.equal(queries.filter(q=>q.includes("FROM d2_grouped_reward_signatures")).length,0);
  sqlite.exec("UPDATE d2_grouped_reward_rules SET name='Updated' WHERE id='weekly-rule'");
  assert.equal((await readWeeklyPinnedProgress(db,user,"raid",now)).inGame[0].eligibleActivities[0].name,"Updated");
  assert.equal(names(),2);
  sqlite.close();
});

test("weekly cache claims use the daily charge animation and shared reward reveal",()=>{
  const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
  const weekly=read("src/react-app/components/WeeklyCaches.tsx");
  const director=read("src/react-app/pages/Activities.tsx");
  const css=read("src/react-app/pages/Activities.css");
  assert.match(weekly,/busy===cache\.kind\+cache\.weekStart\?" cache-opening":""/);
  assert.match(weekly,/<div className="weekly-cache-card-title"><img className="director-cache-icon"/);
  assert.match(weekly,/if\(!response\.ok\|\|!result\.result\)throw Error[^\n]*\n\s*onReward\(kind,result\.result\)/);
  assert.match(director,/setCacheReveal\(\{kind,weekly:true,leaves,weapons:receipt\.weapons\.map\(w=>w\.name\),weaponSources:Object\.fromEntries\(receipt\.weapons\.map\(w=>\[w\.name,w\.source\]\)\),materials,xp:receipt\.xp\}\)/);
  assert.match(director,/cacheReveal\.weekly\?"&weekly=1":""/);
  assert.match(director,/cacheReveal\.weekly\?WEEKLY_DEFINITIONS:CACHE_DEFINITIONS/);
  assert.match(director,/cacheReveal\.weekly\?WEEKLY_WEAPON_COUNT:CACHE_DEFINITIONS/);
  assert.match(director,/missingCacheRolls\*EMPTY_WEAPON_SLOT_TOKENS/);
  assert.match(director,/cacheReveal && createPortal\(<dialog className="director-cache-reveal-toplayer"/);
  assert.match(css,/\.cache-opening \.director-cache-icon\{animation:cache-charge/);
  assert.match(css,/\.director-cache-reveal\{[^}]*animation:cache-reveal/);
  assert.match(css,/@media\(prefers-reduced-motion:reduce\)\{\.cache-opening \.director-cache-icon,\.director-cache-reveal\{animation:none\}/);
});
