import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {registerHooks} from "node:module";
const hook=registerHooks({resolve(specifier,context,next){
  if(["./activities","./destiny-links","./destiny-rules","../bungie-detections","./game/external-tracker"].includes(specifier)&&context.parentURL?.includes("/worker/"))return next(specifier+".ts",context);
  return next(specifier,context);
}});
const {simulateTrackerBatch,readTrackerSimulations}=await import("../src/worker/game/tracker-simulation.ts");
const {PAYOUT_CUTOFF,readPayoutStatus,updatePayoutSettings,processTrackerPayouts,claimTrackerLoot,acknowledgeTrackerLoot}=await import("../src/worker/game/tracker-payouts.ts");
const {eligibleTrackerAccounts,ingestTracker}=await import("../src/worker/game/external-tracker.ts");
const {ensureRules,parseRule,saveGroupedRules}=await import("../src/worker/game/destiny-rules.ts");
const {registerTrackerOwnerRoutes,registerTrackerRoutes,registerTrackerLootRoutes}=await import("../src/worker/tracker.routes.ts");
const {ensurePatrolTables,savePatrolLink,readPatrolStatus,processPatrolCredits,verifiedPatrolSeconds}=await import("../src/worker/game/patrol-credits.ts");
const {readPatrolCredits}=await import("../src/worker/game/patrol-credit-summary.ts");
hook.deregister();
const {Hono}=await import("hono");

function adapter(sql){
  return {prepare(query){return {args:[],bind(...args){this.args=args;return this;},
    async run(){return sql.prepare(query).run(...this.args);},async all(){return {results:sql.prepare(query).all(...this.args).map(r=>({...r}))};},
    async first(){return (await this.all()).results[0]??null;},async execute(){return query.startsWith("SELECT")?this.all():this.run();}};},
    async batch(statements){sql.exec("BEGIN");try{const results=[];for(const statement of statements)results.push(await statement.execute());sql.exec("COMMIT");return results;}catch(e){sql.exec("ROLLBACK");throw e;}}};
}
function fixture(){
  const sql=new DatabaseSync(":memory:"),access=new DatabaseSync(":memory:");
  sql.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,discord_id TEXT); INSERT INTO users VALUES(42,'owner'),(43,'invited');
    CREATE TABLE weapons(name TEXT PRIMARY KEY,rarity TEXT,emoji_id TEXT,source TEXT);
    INSERT INTO weapons VALUES('Test Rifle','legendary',NULL,'proph'),('Test Ops Rifle','legendary',NULL,'strike');
    CREATE TABLE player_weapons(user_id INTEGER,weapon_name TEXT,masterwork INTEGER,PRIMARY KEY(user_id,weapon_name));
    INSERT INTO player_weapons VALUES(42,'Test Rifle',0);
    CREATE TABLE player_profiles(user_id INTEGER PRIMARY KEY,exp INTEGER,updated_at TEXT); INSERT INTO player_profiles VALUES(42,12345,NULL),(43,1000,NULL);
    CREATE TABLE player_currencies(user_id INTEGER,currency_name TEXT,amount INTEGER,PRIMARY KEY(user_id,currency_name)); INSERT INTO player_currencies VALUES(42,'Glimmer',500);
    CREATE TABLE player_upgrade_materials(user_id INTEGER,material_name TEXT,amount INTEGER,PRIMARY KEY(user_id,material_name)); INSERT INTO player_upgrade_materials VALUES(42,'Enhancement Core',5);
    CREATE TABLE player_armor(user_id INTEGER,helmet TEXT,arms TEXT,chest TEXT,legs TEXT);
    CREATE TABLE player_artifacts(user_id INTEGER,artifact_name TEXT,level INTEGER);
    CREATE TABLE global_activity_feed(user_id INTEGER,activity_name TEXT,activity_type TEXT,result TEXT,weapon_name TEXT,weapon_adept INTEGER);`);
  access.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,discord_id TEXT); INSERT INTO users VALUES(1,'owner'),(2,'invited');
    CREATE TABLE beta_settings(id INTEGER PRIMARY KEY,enabled INTEGER); INSERT INTO beta_settings VALUES(1,1);
    CREATE TABLE beta_invites(redeemed_by_discord_id TEXT,redeemed_at TEXT); INSERT INTO beta_invites VALUES('invited','2026-01-01');
    CREATE TABLE bungie_accounts(user_id INTEGER,membership_id TEXT,membership_type INTEGER,updated_at TEXT);
    INSERT INTO bungie_accounts VALUES(1,'1234567890123456789',3,'2026-01-01'),(1,'345',1,'2026-01-01'),(2,'234',2,'2026-01-01');`);
  return {sql,access,env:{DISCORDINY_ENV:"beta",DESTINY_TRACKER_TOKEN:"x".repeat(64),BUNGIE_API_KEY:"fixture",DB:adapter(sql),ACCESS_DB:adapter(access)}};
}

test("patrol destination credits backfill complete and incomplete reports once, with verified participant duration",async()=>{
 const {env,sql}=fixture();
 const a=(await eligibleTrackerAccounts(env)).find(a=>a.membership_type===3);
 const r={membership:a.membership,version:a.version,instance:"11111",character:"55555",period:PAYOUT_CUTOFF,completed:false,fresh:null,reference_hash:"123",director_hash:"456",mode:6,tier:null,display_mode:6,outcome:null,name_hash:"123",activity_name:"Cosmodrome Patrol"};
 const rows=[r,{...r,instance:"11112",completed:true,tier:7},{...r,instance:"11113",mode:4},{...r,instance:"11114",period:"2026-12-17T22:59:59.999Z"},{...r,instance:"11115",director_hash:"457"}];
 assert.equal((await ingestTracker(env,rows,[])).accepted.length,rows.length);
 assert.deepEqual(await readPatrolCredits(env.DB,42),[]);
 await ensurePatrolTables(env.DB);
 const link=(instance,destination="cosmodrome",action="link")=>savePatrolLink(env,{action,membership:r.membership,instance,destination});
 assert.ok((await link("11113")).error);
 assert.ok((await link("11111","plaguelands")).error);
 assert.equal((await link("11111")).ok,true);
 const pending=()=>sql.prepare("SELECT instance FROM d2_patrol_pending ORDER BY instance").all().map(row=>row.instance);
 assert.deepEqual(pending(),["11111","11112","11115"]);
 const originalFetch=globalThis.fetch;
 const report=(row,seconds)=>({period:row.period,activityDetails:{instanceId:row.instance,mode:row.mode,referenceId:Number(row.reference_hash),directorActivityHash:Number(row.director_hash)},entries:[{characterId:row.character,player:{destinyUserInfo:{membershipId:row.membership.split(":")[1],membershipType:Number(row.membership.split(":")[0])}},values:{timePlayedSeconds:{basic:{value:seconds}},activityDurationSeconds:{basic:{value:99999}},completed:{basic:{value:row.completed?1:0}}}}]});
 const e={...r,completed:0};
 assert.equal(verifiedPatrolSeconds(report(r,419),e),419);
 assert.equal(verifiedPatrolSeconds(report(r,-1),e),null);
 assert.equal(verifiedPatrolSeconds(report(r,1.5),e),null);
 assert.equal(verifiedPatrolSeconds(report({...r,mode:4},419),e),null);
 const noTime=report(r,419);delete noTime.entries[0].values.timePlayedSeconds;assert.equal(verifiedPatrolSeconds(noTime,e),null);
 const wrongPlayer=report(r,419);wrongPlayer.entries[0].characterId="1";assert.equal(verifiedPatrolSeconds(wrongPlayer,e),null);
 let mismatch=false;
 globalThis.fetch=async url=>{
   const id=String(url).match(/CarnageReport\/(\d+)\//)[1],row=rows.find(row=>row.instance===id);
   return Response.json({ErrorCode:1,Response:report(mismatch?{...row,mode:4}:row,id==="11111"?419:id==="11112"?119:240)});
 };
 try{
   assert.deepEqual(await processPatrolCredits(env,undefined,5),{processed:3,credited:3});
   assert.deepEqual(await readPatrolCredits(env.DB,42),[{destination:"",seconds:240,cycles:0,reports:1},{destination:"cosmodrome",seconds:538,cycles:3,reports:2}]);
   assert.deepEqual(await readPatrolCredits(env.DB,43),[]);
   assert.deepEqual(pending(),[]);
   assert.equal((await link("11112","edz")).ok,true);
   assert.deepEqual(pending(),[],"Relinking does not double credit or move previous verified playtime");
   const next={...r,instance:"11116"};rows.push(next);
   await ingestTracker(env,[next],[]);
   assert.deepEqual(pending(),["11116"]);
   mismatch=true;assert.equal((await processPatrolCredits(env,"11116")).credited,0);
   assert.equal(sql.prepare("SELECT reason FROM d2_patrol_pending").get().reason,"missing_or_mismatched_patrol_playtime");
   mismatch=false;assert.equal((await processPatrolCredits(env,"11116")).credited,1);
   await ingestTracker(env,[next],[]);
   assert.deepEqual(pending(),[]);
   assert.equal((await processPatrolCredits(env)).processed,0);
   assert.deepEqual(await readPatrolCredits(env.DB,42),[{destination:"",seconds:240,cycles:0,reports:1},{destination:"cosmodrome",seconds:538,cycles:3,reports:2},{destination:"edz",seconds:240,cycles:2,reports:1}]);
   assert.equal((await link("11115","moon")).ok,true);
   const mapped=[{destination:"cosmodrome",seconds:538,cycles:3,reports:2},{destination:"edz",seconds:240,cycles:2,reports:1},{destination:"moon",seconds:240,cycles:2,reports:1}];
   assert.deepEqual(await readPatrolCredits(env.DB,42),mapped,"Attribution moves seconds and enables cycles without increasing general playtime");
   assert.deepEqual(pending(),[]);
   assert.equal((await link("11115","moon")).ok,true);
   assert.deepEqual(await readPatrolCredits(env.DB,42),mapped,"Repeated linking cannot credit either counter twice");
   assert.equal((await link("11115","moon","unlink")).ok,true);
   assert.equal((await readPatrolStatus(env,"11111")).reports[0].cycles,3);
   assert.equal((await link("11111","edz","unlink")).ok,true);
   assert.equal((await readPatrolStatus(env)).links.length,0);
   assert.equal(sql.prepare("SELECT amount FROM player_currencies WHERE user_id=42").get().amount,500);
   assert.equal(sql.prepare("SELECT exp FROM player_profiles WHERE user_id=42").get().exp,12345);
   assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM player_weapons").get().n,1);
   assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM global_activity_feed").get().n,0);
 }finally{globalThis.fetch=originalFetch;}
});
test("patrol management endpoints are owner-only and Beta-only",async()=>{
 const {env}=fixture();const app=new Hono();
 registerTrackerOwnerRoutes(app,r=>r.headers.get("X-Test-Owner")==="yes");
 for(const [path,method] of [["patrols","GET"],["patrol-link","POST"],["patrol-verify","POST"]]){
   const url="https://beta.discordiny.com/api/dev/destiny-tracker/"+path;
   assert.equal((await app.request(url,{method},env)).status,403);
   assert.equal((await app.request(url,{method,headers:{"X-Test-Owner":"yes"}},{...env,DISCORDINY_ENV:"production"})).status,403);
 }
 assert.equal((await app.request("https://beta.discordiny.com/api/dev/destiny-tracker/patrols",{headers:{"X-Test-Owner":"yes"}},env)).status,200);
});

test("upgrade from mapping-only patrol tracking backfills unlinked evidence once and keeps existing credits",async()=>{
  const {env,sql}=fixture();const a=(await eligibleTrackerAccounts(env)).find(a=>a.membership_type===3);
  const r={membership:a.membership,version:a.version,instance:"22221",character:"55555",period:PAYOUT_CUTOFF,completed:false,fresh:null,reference_hash:"321",director_hash:"654",mode:6,tier:null,display_mode:6,outcome:null,name_hash:"321",activity_name:"Patrol"};
  await ensurePatrolTables(env.DB);
  // Recreate the prior version's behavior: no queue rows for unlinked patrols.
  sql.exec("DELETE FROM d2_patrol_migrations; DROP TRIGGER d2_patrol_receive; DROP TRIGGER d2_patrol_attribute;");
  await ingestTracker(env,[r,{...r,instance:"22222",director_hash:"655"},{...r,instance:"22223",mode:4}],[]);
  sql.prepare("INSERT INTO d2_patrol_credits VALUES(?,?,?,?,?,?,?,?,?)").run(r.membership,r.instance,42,"cosmodrome",480,4,r.period,r.period,"existing-credit");
  sql.prepare("INSERT INTO d2_patrol_credit_totals VALUES(?,?,?,?,?)").run(42,"cosmodrome",480,4,1);
  const cold={...env,DB:adapter(sql)};
  await ensurePatrolTables(cold.DB);
  assert.deepEqual(sql.prepare("SELECT instance FROM d2_patrol_pending").all().map(row=>row.instance),["22222"]);
  const previous=await readPatrolCredits(cold.DB,42);
  assert.deepEqual(previous,[{destination:"cosmodrome",seconds:480,cycles:4,reports:1}]);
  await ensurePatrolTables(adapter(sql));
  assert.deepEqual(sql.prepare("SELECT instance FROM d2_patrol_pending").all().map(row=>row.instance),["22222"]);
  // Unlinked reports collected after the migration queue automatically.
  await ingestTracker(cold,[{...r,instance:"22224",director_hash:"656"}],[]);
  assert.deepEqual(sql.prepare("SELECT instance FROM d2_patrol_pending ORDER BY instance").all().map(row=>row.instance),["22222","22224"]);
});
