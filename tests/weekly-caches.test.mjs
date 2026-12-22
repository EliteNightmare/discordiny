import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {dailyResetIndex,dailyResetStartSeconds,secondsUntilDailyReset} from "../src/shared/daily-reset.ts";
import {getPinnacleProgress} from "../src/worker/game/pinnacle-caches.ts";
import {ACTIVITIES} from "../src/worker/game/activities.ts";
import {appendCacheClear,cacheWeaponSources} from "../src/worker/game/pinnacle-caches.ts";
import {weeklyCacheStart,WEEK_MS,WEEKLY_DEFINITIONS,WEEKLY_BUNDLES,weeklyRewardRanges} from "../src/shared/weekly-caches.ts";
import {CACHE_DEFINITIONS,CACHE_KINDS,cacheKindFromFeedType,cacheFeedIsWeekly} from "../src/shared/pinnacle-caches.ts";
import {registerHooks} from "node:module";
const hook=registerHooks({resolve(specifier,context,next){
  if(["./activities","./destiny-links","../bungie-detections"].includes(specifier)&&context.parentURL?.includes("/worker/"))return next(specifier+".ts",context);
  return next(specifier,context);
}});
const {ensureRules}=await import("../src/worker/game/destiny-rules.ts");
const {availableWeeklyWeapons,chooseWeeklyReward,getWeeklyChoice,isWeeklySelection,openWeeklyCache,readWeeklyStatus,readWeeklyPinnedProgress,rollWeeklyWeapons,weeklyWeaponPool}=await import("../src/worker/game/weekly-caches.ts");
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
test("Vanguard accepts 10 verified clears of any Ops category or combination; no other activity, account or week can contribute",async()=>{
  const categories=["solo_ops","fireteam_ops","arena_ops"];
  assert.deepEqual(WEEKLY_DEFINITIONS.vanguard.website.map(o=>o.required),[10,15,8]);
  for(const sequence of [...categories.map(category=>Array(10).fill(category)),Array.from({length:10},(_,i)=>categories[i%3])]){
    const {db,sqlite}=database();
    await website(db,"vanguard");
    for(const category of sequence.slice(0,9))game(sqlite,category);
    game(sqlite,"raid");game(sqlite,"dungeon");game(sqlite,"crawl");
    game(sqlite,"solo_ops",week-1);game(sqlite,"fireteam_ops",week+WEEK_MS);game(sqlite,"arena_ops",now,8);
    let status=get(await readWeeklyStatus(db,user,now),"vanguard");
    assert.equal(status.inGame.length,1);
    assert.deepEqual(status.inGame[0],{key:"vanguard",label:"Destiny 2 Vanguard Ops clears",required:10,completed:9,eligibleActivities:[]});
    assert.equal(status.ready,false);
    assert.equal(await openWeeklyCache(db,user,week,"vanguard",now),null);
    game(sqlite,sequence[9]);
    status=get(await readWeeklyStatus(db,user,now),"vanguard");
    assert.equal(status.inGame[0].completed,10);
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
test("successful daily Showdowns count for weekly Pinnacle requirements and not daily Pinnacle progress or category loot",async()=>{
  const {db,sqlite}=database();
  const id=Object.keys(ACTIVITIES.daily.showdowns)[0];
  await clear(db,"daily_showdown",id,now);
  await clear(db,"daily_showdown",id,now+1);
  const p=get(await readWeeklyStatus(db,user,now),"pinnacle");
  assert.equal(p.website.find(o=>o.key==="daily_showdown").completed,2);
  assert.equal((await getPinnacleProgress(db,user,Math.floor(now/86400000))).find(c=>c.kind==="pinnacle").completedCount,0);
  assert.ok(!cacheWeaponSources("pinnacle").includes(ACTIVITIES.daily.showdowns[id].weapon_source));
  for(let i=0;i<7;i++)game(sqlite,"daily_showdown");
  assert.equal(get(await readWeeklyStatus(db,user,now),"pinnacle").inGame[0].completed,7);
  sqlite.close();
});
test("catalogue family and 25% Adept selection: exact named variants; distinct rolls; whole pool not featured",()=>{
  const rows=[{name:"Raid A",source:"lw",rarity:"legendary"},{name:"Raid B",source:"vog",rarity:"legendary"},{name:"Raid B (Timelost)",source:"vog",rarity:"legendary"},{name:"Raid C",source:"dsc",rarity:"legendary"},{name:"Pinnacle A",source:"bgs",rarity:"legendary"},{name:"Daily",source:"cos",rarity:"legendary"}];
  const pool=weeklyWeaponPool(rows);
  const raid=availableWeeklyWeapons(pool,[],"raid");
  assert.equal(raid.length,6);
  assert.ok(raid.some(w=>w.name==="Raid B (Timelost)"&&w.adept));
  assert.ok(!raid.some(w=>w.name==="Raid B (Adept)"));
  assert.equal(rollWeeklyWeapons(raid,1,()=>.249)[0].adept,true);
  assert.equal(rollWeeklyWeapons(raid,1,()=>.25)[0].adept,false);
  assert.equal(new Set(rollWeeklyWeapons(raid,3,()=>.05).map(w=>w.name)).size,3);
  assert.deepEqual(availableWeeklyWeapons(pool,[],"pinnacle").map(w=>w.source),["bgs","bgs"]);
  assert.equal(getWeeklyChoice(pool,[],"raid").mode,"adept");
  assert.equal(getWeeklyChoice(pool,raid.filter(w=>w.adept).map(w=>w.name),"raid").mode,"regular");
  assert.equal(getWeeklyChoice(pool,raid.map(w=>w.name),"raid").mode,"bundle");
  assert.ok(cacheWeaponSources("raid").includes("dsc")&&cacheWeaponSources("raid").includes("lw"));
  const dailyOnly=pool.filter(w=>w.source==="cos");
  assert.equal(getWeeklyChoice(dailyOnly,[],"pinnacle").randomAvailable,false);
  assert.equal(getWeeklyChoice(dailyOnly,[],"raid").randomAvailable,true);
});
test("open one weekly raid cache, grant three unique drops and five-times rewards, then independently redeem an unowned Adept once across reset",async()=>{
  const {db,sqlite}=database();
  catalog(sqlite,[["Raid A","lw"],["Raid B","gos"],["Raid C","dsc"],["Raid D","kf"],["Raid E","vow"],["Dungeon","goa"],["Exotic","lw","exotic"]]);
  await website(db,"raid");games(sqlite,"raid");
  const receipt=await openWeeklyCache(db,user,week,"raid",now);
  assert.equal(receipt.weapons.length,3);
  assert.equal(new Set(receipt.weapons.map(w=>w.name)).size,3);
  for(const [name,[min,max]] of Object.entries(weeklyRewardRanges("raid"))){
    const amount=name==="XP"?receipt.xp:receipt.rewards[name];assert.ok(amount>=min&&amount<=max);
  }
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM player_weapons WHERE user_id=?").get(user).n,3);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM global_activity_feed WHERE activity_type='weekly_raid_cache'").get().n,3);
  assert.equal(await openWeeklyCache(db,user,week,"raid",now),null);
  const status=await readWeeklyStatus(db,user,week+WEEK_MS);
  assert.equal(status.pending.length,1);
  const choice=status.pending[0].choice;
  assert.equal(choice.mode,"adept");
  assert.ok(choice.weapons.every(w=>w.adept&&!receipt.weapons.some(r=>r.name===w.name)));
  assert.equal(await chooseWeeklyReward(db,user,week,"raid",{type:"bundle",bundle:"currency"}),null);
  assert.equal(await chooseWeeklyReward(db,8,week,"raid",{type:"weapon",name:choice.weapons[0].name}),null);
  const result=await chooseWeeklyReward(db,user,week,"raid",{type:"weapon",name:choice.weapons[0].name});
  assert.equal(result.weapons[0].name,choice.weapons[0].name);
  assert.equal(await chooseWeeklyReward(db,user,week,"raid",{type:"weapon",name:choice.weapons[1]?.name??"else"}),null);
  assert.equal((await readWeeklyStatus(db,user,week+WEEK_MS)).pending.length,0);
  sqlite.close();
});
test("empty Vanguard loot pool still pays 5x rewards and permits one bundle; full Pinnacle selects random all-pool weapon only once",async()=>{
  const {db,sqlite}=database();
  await website(db,"vanguard");games(sqlite,"vanguard");
  const v=await openWeeklyCache(db,user,week,"vanguard",now);
  assert.deepEqual(v.weapons,[]);assert.equal(v.rewards["Lumia Leaves"],2500);
  assert.equal(get(await readWeeklyStatus(db,user,now),"vanguard").choice.mode,"bundle");
  const armory=await chooseWeeklyReward(db,user,week,"vanguard",{type:"bundle",bundle:"armory"});
  assert.deepEqual(armory.rewards,WEEKLY_BUNDLES.armory.currencies);
  assert.equal(await chooseWeeklyReward(db,user,week,"vanguard",{type:"bundle",bundle:"currency"}),null);
  await website(db,"pinnacle");games(sqlite,"pinnacle");
  catalog(sqlite,[["Pinnacle","coil"],["Global","goa"],["Daily","cos"]]);
  sqlite.prepare("INSERT INTO player_weapons VALUES(?,?,0)").run(user,"Pinnacle");
  sqlite.prepare("INSERT INTO player_weapons VALUES(?,?,0)").run(user,"Pinnacle (Adept)");
  const p=await openWeeklyCache(db,user,week,"pinnacle",now);
  assert.deepEqual(p.weapons,[]);
  assert.equal(get(await readWeeklyStatus(db,user,now),"pinnacle").choice.mode,"bundle");
  const random=await chooseWeeklyReward(db,user,week,"pinnacle",{type:"random"});
  assert.equal(random.weapons.length,1);
  assert.equal(random.weapons[0].source,"goa");
  assert.equal(await chooseWeeklyReward(db,user,week,"pinnacle",{type:"random"}),null);
  sqlite.close();
});
test("missing tracker table never breaks the panel or permits weekly payout; choice input validated",async()=>{
  const {db,sqlite}=database(false);
  await website(db,"dungeon");
  const s=await readWeeklyStatus(db,user,now);
  assert.equal(s.trackerAvailable,false);assert.equal(get(s,"dungeon").ready,false);
  assert.equal(await openWeeklyCache(db,user,week,"dungeon",now),null);
  assert.equal(isWeeklySelection({type:"bundle",bundle:"__proto__"}),false);
  assert.equal(isWeeklySelection({type:"weapon",name:""}),false);
  assert.equal(isWeeklySelection({type:"random"}),true);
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
test("when every category Adept is owned, the reserved choice is a remaining regular weapon",async()=>{
  const {db,sqlite}=database();
  const names=["Dungeon A","Dungeon B","Dungeon C","Dungeon D","Dungeon E"];
  catalog(sqlite,names.map(name=>[name,"goa"]));
  for(const name of names)sqlite.prepare("INSERT INTO player_weapons VALUES(?,?,0)").run(user,name+" (Adept)");
  await website(db,"dungeon");games(sqlite,"dungeon");
  const receipt=await openWeeklyCache(db,user,week,"dungeon",now);
  assert.equal(receipt.weapons.length,3);
  assert.ok(receipt.weapons.every(w=>!w.adept));
  const choice=get(await readWeeklyStatus(db,user,now),"dungeon").choice;
  assert.equal(choice.mode,"regular");assert.equal(choice.weapons.length,2);
  assert.equal(await chooseWeeklyReward(db,user,week,"dungeon",{type:"bundle",bundle:"weapon"}),null);
  const redeemed=await chooseWeeklyReward(db,user,week,"dungeon",{type:"weapon",name:choice.weapons[0].name});
  assert.equal(redeemed.weapons[0].adept,false);
  assert.equal(redeemed.weapons[0].name,choice.weapons[0].name);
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
  assert.match(preview,/WEEKLY_ADEPT_CHANCE/);
  assert.match(preview,/\+1 choice/);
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
  assert.equal(opened.opened,true);assert.equal(opened.choiceRedeemed,false);
  assert.equal(collectionReads,0);
  assert.equal("choice" in opened,false);assert.equal("receipt" in opened,false);
  sqlite.close();
});

test("Sieve weapons are available to Pinnacle caches, and the retired Elivagar pool cannot reappear in random bundles",()=>{
 const pool=weeklyWeaponPool([
  {name:"Die In Vain",source:"elivagar",rarity:"legendary"},
  {name:"Agape",source:"sieve",rarity:"legendary"},
  {name:"Agape (Adept)",source:"sieve",rarity:"adept"},
 ]);
 assert.deepEqual(pool.map(w=>[w.name,w.source]),[["Agape","sieve"],["Agape (Adept)","sieve"]]);
 assert.equal(availableWeeklyWeapons(pool,[],"pinnacle").length,2);
});
