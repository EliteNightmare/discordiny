import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {registerHooks} from "node:module";
const hook=registerHooks({resolve(specifier,context,next){
  if(["./activities","./destiny-links","./destiny-rules","../bungie-detections","./game/external-tracker"].includes(specifier)&&context.parentURL?.includes("/worker/"))return next(specifier+".ts",context);
  return next(specifier,context);
}});
const {simulateTrackerBatch,readTrackerSimulations}=await import("../src/worker/game/tracker-simulation.ts");
const {PAYOUT_CUTOFF,readPayoutStatus,updatePayoutSettings,processTrackerPayouts}=await import("../src/worker/game/tracker-payouts.ts");
const {eligibleTrackerAccounts,ingestTracker}=await import("../src/worker/game/external-tracker.ts");
const {ensureRules,parseRule,saveGroupedRules}=await import("../src/worker/game/destiny-rules.ts");
const {registerTrackerOwnerRoutes,registerTrackerRoutes}=await import("../src/worker/tracker.routes.ts");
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
    CREATE TABLE global_activity_feed(user_id INTEGER,activity_name TEXT);`);
  access.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,discord_id TEXT); INSERT INTO users VALUES(1,'owner'),(2,'invited');
    CREATE TABLE beta_settings(id INTEGER PRIMARY KEY,enabled INTEGER); INSERT INTO beta_settings VALUES(1,1);
    CREATE TABLE beta_invites(redeemed_by_discord_id TEXT,redeemed_at TEXT); INSERT INTO beta_invites VALUES('invited','2026-01-01');
    CREATE TABLE bungie_accounts(user_id INTEGER,membership_id TEXT,membership_type INTEGER,updated_at TEXT);
    INSERT INTO bungie_accounts VALUES(1,'1234567890123456789',3,'2026-01-01'),(1,'345',1,'2026-01-01'),(2,'234',2,'2026-01-01');`);
  return {sql,access,env:{DISCORDINY_ENV:"beta",DESTINY_TRACKER_TOKEN:"x".repeat(64),BUNGIE_API_KEY:"fixture",DB:adapter(sql),ACCESS_DB:adapter(access)}};
}
const base={id:"rule",name:"Prophecy",difficulty:"Master",category:"dungeon",activityId:"proph",multiplier:2,rolls:2,fresh:true};
test("payouts: hard cutoff, historical backfill, independently verified, whitelisted, exactly once",async()=>{
 const {env,sql}=fixture();
 const accounts=await eligibleTrackerAccounts(env);
 const a=accounts.find(a=>a.membership_type===3),other=accounts.find(a=>a.membership_type===1),invited=accounts.find(a=>a.membership_type===2);
 await ensureRules(env.DB);
 const r={membership:a.membership,version:a.version,instance:"11111",character:"55555",period:PAYOUT_CUTOFF,
  completed:true,fresh:true,reference_hash:"123",director_hash:"456",mode:82,tier:9,display_mode:82,outcome:null,name_hash:"123",activity_name:"Prophecy: Customize"};
 const rows=[r,{...r,instance:"11112",period:"2026-12-17T22:59:59.999Z"},{...r,instance:"11113",fresh:false},
  {...r,instance:"11114",tier:null,activity_name:"Prophecy"},{...r,instance:"11115",completed:false},
  {...r,instance:"11116"},{...r,instance:"11117"},{...r,instance:"11118"},{...r,instance:"11119"},
  {...r,membership:other.membership,version:other.version},{...r,instance:"11120",membership:invited.membership,version:invited.version}];
 assert.equal((await ingestTracker(env,rows,[])).accepted.length,rows.length);
 const rule=parseRule({...base,id:null,signatures:[{reference_hash:"123",director_hash:"456",mode:82,tier:9}]});
 await saveGroupedRules(env.DB,[rule]);
 await simulateTrackerBatch(env,"11111",10);
 assert.equal((await readTrackerSimulations(env,"11111")).rows[0].reason,"historical");
 const status=await readPayoutStatus(env);
 assert.equal(status.enabled,false);assert.equal(status.paid,0);assert.ok(status.categories.every(c=>!c.enabled));assert.ok(status.accounts.every(a=>!a.enabled));
 const originalFetch=globalThis.fetch,originalRandom=Math.random;
 let calls=0,killOnFetch=false,editOnFetch=false;
 globalThis.fetch=async(url)=>{
  calls++;
  if(url.includes("Manifest/"))return Response.json({ErrorCode:1,Response:{hash:123,displayProperties:{name:"Prophecy"}}});
  const id=url.match(/CarnageReport\/(\d+)\//)[1],row=rows.find(r=>r.instance===id);
  if(killOnFetch)await updatePayoutSettings(env,{action:"master",enabled:false});
  if(editOnFetch)sql.prepare("UPDATE d2_grouped_reward_rules SET multiplier=3 WHERE id=?").run(rule.id);
  return Response.json({ErrorCode:1,Response:{period:row.period,activityDetails:{instanceId:id,referenceId:123,directorActivityHash:456,mode:82},
   activityDifficultyTier:row.tier,activityWasStartedFromBeginning:row.fresh,
   entries:rows.filter(r=>r.instance===id).map(r=>({characterId:r.character,player:{destinyUserInfo:{membershipId:r.membership.split(":")[1],membershipType:Number(r.membership.split(":")[0])}},values:{completed:{basic:{value:id==="11116"?0:1}}}}))}});
 };
 Math.random=()=>0;
 try{
  assert.equal((await processTrackerPayouts(env,"11111")).paid,0);assert.equal(calls,0);
  assert.equal(await updatePayoutSettings(env,{action:"master",enabled:true}),false);
  assert.equal(await updatePayoutSettings(env,{action:"master",enabled:true,confirmBackfill:true}),true);
  assert.equal((await processTrackerPayouts(env,"11111")).paid,0);
  await updatePayoutSettings(env,{action:"category",category:"dungeon",enabled:true});
  assert.equal((await processTrackerPayouts(env,"11111")).paid,0);
  await updatePayoutSettings(env,{action:"account",membership:a.membership,enabled:true});
  await updatePayoutSettings(env,{action:"account",membership:other.membership,enabled:true});
  assert.equal((await processTrackerPayouts(env,"11112")).processed,0);
  assert.equal((await processTrackerPayouts(env,"11113")).paid,0);
  assert.equal((await processTrackerPayouts(env,"11115")).processed,0);
  assert.equal((await processTrackerPayouts(env,"11116")).paid,0);
  assert.equal((await processTrackerPayouts(env,"11120")).processed,0);
  assert.equal((await processTrackerPayouts(env,"11111")).paid,1);
  assert.equal((await processTrackerPayouts(env,"11111")).paid,0);
  assert.equal(sql.prepare("SELECT exp FROM player_profiles WHERE user_id=42").get().exp,72345);
  assert.equal(sql.prepare("SELECT amount FROM player_currencies WHERE user_id=42 AND currency_name='Glimmer'").get().amount,80500);
  assert.equal(sql.prepare("SELECT amount FROM player_upgrade_materials WHERE user_id=42 AND material_name='Enhancement Core'").get().amount,105);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM player_weapons WHERE user_id=42 AND weapon_name='Test Rifle (Adept)'").get().n,1);
  const paid=await readPayoutStatus(env);assert.equal(paid.paid,1);assert.equal(paid.entries[0].result.xp,60000);
  assert.equal((await processTrackerPayouts(env,"11114")).paid,1);
  assert.equal((await readPayoutStatus(env)).entries.find(e=>e.instance==="11114").result.matchBasis,"lowest");
  killOnFetch=true;assert.equal((await processTrackerPayouts(env,"11117")).paid,0);killOnFetch=false;
  await updatePayoutSettings(env,{action:"master",enabled:true,confirmBackfill:true});
  editOnFetch=true;assert.equal((await processTrackerPayouts(env,"11118")).paid,0);editOnFetch=false;
  // A failure in a post-claim write rolls back XP, currencies and the ledger.
  const exp=sql.prepare("SELECT exp FROM player_profiles WHERE user_id=42").get().exp;
  sql.exec("CREATE TRIGGER reject_reward BEFORE UPDATE ON player_currencies BEGIN SELECT RAISE(ABORT,'test failure'); END");
  assert.equal((await processTrackerPayouts(env,"11119")).paid,0);
  assert.equal((await readPayoutStatus(env)).paid,2);
  assert.equal(sql.prepare("SELECT exp FROM player_profiles WHERE user_id=42").get().exp,exp);
  sql.exec("DROP TRIGGER reject_reward");
  assert.equal((await processTrackerPayouts(env,"11119")).paid,1);
  assert.equal(await readPayoutStatus({...env,DISCORDINY_ENV:"production"}),null);
  assert.equal(await processTrackerPayouts({...env,DISCORDINY_ENV:"production"}),null);
 }finally{globalThis.fetch=originalFetch;Math.random=originalRandom;}
});
