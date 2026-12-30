import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {registerHooks} from "node:module";
const hook=registerHooks({resolve(specifier,context,next){
  if(["./activities","./destiny-links","./destiny-rules","../bungie-detections","./game/external-tracker"].includes(specifier)&&context.parentURL?.includes("/worker/"))return next(specifier+".ts",context);
  return next(specifier,context);
}});
const {simulateCompletion,simulateTrackerBatch,readTrackerSimulations}=await import("../src/worker/game/tracker-simulation.ts");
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
    CREATE TABLE player_profiles(user_id INTEGER PRIMARY KEY,exp INTEGER); INSERT INTO player_profiles VALUES(42,12345),(43,1000);
    CREATE TABLE player_currencies(user_id INTEGER,currency_name TEXT,amount INTEGER); INSERT INTO player_currencies VALUES(42,'Glimmer',500);
    CREATE TABLE player_upgrade_materials(user_id INTEGER,material_name TEXT,amount INTEGER); INSERT INTO player_upgrade_materials VALUES(42,'Enhancement Core',5);
    CREATE TABLE player_armor(user_id INTEGER,helmet TEXT,arms TEXT,chest TEXT,legs TEXT);
    CREATE TABLE player_artifacts(user_id INTEGER,artifact_name TEXT,level INTEGER);
    CREATE TABLE global_activity_feed(user_id INTEGER,activity_name TEXT);`);
  access.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,discord_id TEXT); INSERT INTO users VALUES(1,'owner'),(2,'invited');
    CREATE TABLE beta_settings(id INTEGER PRIMARY KEY,enabled INTEGER); INSERT INTO beta_settings VALUES(1,1);
    CREATE TABLE beta_invites(redeemed_by_discord_id TEXT,redeemed_at TEXT); INSERT INTO beta_invites VALUES('invited','2026-01-01');
    CREATE TABLE bungie_accounts(user_id INTEGER,membership_id TEXT,membership_type INTEGER,updated_at TEXT);
    INSERT INTO bungie_accounts VALUES(1,'1234567890123456789',3,'2026-01-01'),(1,'345',1,'2026-01-01'),(2,'234',2,'2026-01-01');`);
  return {sql,access,env:{DISCORDINY_ENV:"beta",DESTINY_TRACKER_TOKEN:"x".repeat(64),DB:adapter(sql),ACCESS_DB:adapter(access)}};
}
const base={id:"rule",name:"Prophecy",difficulty:"Master",category:"dungeon",activityId:"proph",multiplier:2,rolls:2,fresh:true};
test("Beta full-clear packages and configured roll attempts, without gameplay secrets or Lumia Leaves",()=>{
 const original=Math.random;Math.random=()=>0;
 try{
  const catalog=[{name:"A",rarity:"legendary"},{name:"B",rarity:"legendary"}];
  const raid=simulateCompletion({...base,category:"raid",activityId:"garden"},catalog,["A (Adept)"],0);
  assert.deepEqual(raid.rewards,{"Glimmer":50000,"Ascendant Alloy":120,"Spoils of Conquest":20000,"Enhancement Core":150,"Enhancement Prism":100});
  assert.equal(raid.xp,150000);
  assert.equal(raid.rollAttempts,2);
  assert.deepEqual(raid.drops.map(w=>w.name),["B (Adept)"]);
  const dungeon=simulateCompletion(base,catalog,[],0);
  assert.equal(dungeon.xp,60000);
  assert.equal(dungeon.rewards.Glimmer,80000);
  assert.deepEqual(dungeon.drops.map(w=>w.name),["A (Adept)","B (Adept)"]);
  const types=[
   ["solo_ops",null,10000,5000,"Enhancement Core",20],
   ["fireteam_ops",null,10000,5000,"Enhancement Prism",20],
   ["arena_ops",null,50000,undefined,"Enhancement Prism",50],
   ["infiltration",null,5000,15000,"Pinnacle Cipher",9],
   ["showdown",null,17500,30000,"Pinnacle Cipher",9],
   ["daily_showdown",null,17500,30000,"Pinnacle Cipher",9],
   ["crawl",null,25000,30000,"Pinnacle Cipher",40],
  ];
  for(const [category,activityId,xp,glimmer,material,amount] of types){
   const result=simulateCompletion({...base,category,activityId,rolls:0,multiplier:1},[],[],0);
   assert.equal(result.xp,xp,category);
   assert.equal(result.rewards.Glimmer,glimmer,category);
   assert.equal(result.rewards[material],amount,category);
   assert.equal("Lumia Leaves" in result.rewards,false);
   assert.equal(result.rollAttempts,0);
   assert.ok(result.weaponSources.length);
  }
  assert.equal(simulateCompletion({...base,category:"showdown",activityId:null,multiplier:1,rolls:0},[],[],10000).rewards.Glimmer,60000);
  const zero=simulateCompletion({...base,multiplier:0},catalog,[],0);
  assert.equal(zero.xp,0);assert.deepEqual(zero.rewards,{});assert.equal(zero.drops.length,2);
 }finally{Math.random=original;}
});

test("persistent simulations are immutable, safely recheck skips, deduplicate player PGCRs and never credit real rewards",async()=>{
 const {env,sql,access}=fixture();
 const accounts=await eligibleTrackerAccounts(env);
 const a=accounts.find(a=>a.membership_type===3),other=accounts.find(a=>a.membership_type===1),invited=accounts.find(a=>a.membership_type===2);
 await ensureRules(env.DB);
 const r={membership:a.membership,version:a.version,instance:"11111",character:"55555",period:new Date(Date.now()+1000).toISOString(),
  completed:true,fresh:true,reference_hash:"123",director_hash:"456",mode:82,tier:9,display_mode:82,outcome:null,name_hash:"123",activity_name:"Prophecy: Customize"};
 const reports=[r,{...r,instance:"11112",fresh:false},{...r,instance:"11113",fresh:null},{...r,instance:"11114",tier:null},{...r,instance:"11115",completed:false},
  {...r,instance:"11116",period:"2020-01-01T00:00:00.000Z"},{...r,instance:"11117",tier:8},{...r,instance:"11118",reference_hash:"789",director_hash:"789",name_hash:"789",activity_name:"Unconfigured Activity"},
  {...r,membership:other.membership,version:other.version},{...r,instance:"11119",membership:invited.membership,version:invited.version}];
 assert.equal((await ingestTracker(env,reports,[])).accepted.length,reports.length);
 const rule=parseRule({...base,id:null,signatures:[{reference_hash:"123",director_hash:"456",mode:82,tier:9}]});
 await saveGroupedRules(env.DB,[rule]);
 // Direct old conflicting data must not authorize simulation, even if exact.
 sql.prepare("INSERT INTO d2_grouped_reward_signatures VALUES('123','456',82,8,?)").run(rule.id);
 access.exec("DELETE FROM beta_invites WHERE redeemed_by_discord_id='invited'");
 const before={profiles:sql.prepare("SELECT * FROM player_profiles").all(),currencies:sql.prepare("SELECT * FROM player_currencies").all(),
  materials:sql.prepare("SELECT * FROM player_upgrade_materials").all(),weapons:sql.prepare("SELECT * FROM player_weapons").all()};
 assert.equal((await readTrackerSimulations(env)).pending,10);
 const original=Math.random;Math.random=()=>0;
 try{
  const batch=await simulateTrackerBatch(env,undefined,10);
  assert.deepEqual(batch,{processed:10,errors:0,payoutsEnabled:false});
  const ledger=await readTrackerSimulations(env);
  assert.equal(ledger.simulated,1);assert.equal(ledger.skipped,9);assert.equal(ledger.pending,0);
  const sim=ledger.rows.find(r=>r.status==="simulated");
  assert.equal(sim.instance,"11111");assert.equal(sim.result.xp,60000);assert.equal(sim.result.drops.length,1);
  assert.equal(sim.result.drops[0].name,"Test Rifle (Adept)");
  assert.equal(ledger.rows.find(r=>r.instance==="11111"&&r.status==="skipped").reason,"duplicate_player_pgcr");
  for(const [instance,reason] of [["11112","checkpoint"],["11113","fresh_unknown"],["11114","tierless_customize_unknown"],["11115","incomplete"],["11116","historical"],["11117","difficulty_conflict"],["11118","unverified_signature"],["11119","inactive_enrollment"]]){
   assert.equal(ledger.rows.find(r=>r.instance===instance).reason,reason,instance);
  }
  sql.prepare("UPDATE d2_grouped_reward_rules SET multiplier=7 WHERE id=?").run(rule.id);
  Math.random=()=>0.99;
  await simulateTrackerBatch(env,"11111");
  assert.deepEqual((await readTrackerSimulations(env,"11111")).rows.find(r=>r.status==="simulated"),sim);
  sql.prepare("INSERT INTO d2_grouped_reward_signatures VALUES('789','789',82,9,?)").run(rule.id);
  await simulateTrackerBatch(env,"11118");
  assert.equal((await readTrackerSimulations(env,"11118")).rows[0].result.xp,210000);
  assert.equal((await readTrackerSimulations(env)).simulated,2);
 }finally{Math.random=original;}
 assert.deepEqual(sql.prepare("SELECT * FROM player_profiles").all(),before.profiles);
 assert.deepEqual(sql.prepare("SELECT * FROM player_currencies").all(),before.currencies);
 assert.deepEqual(sql.prepare("SELECT * FROM player_upgrade_materials").all(),before.materials);
 assert.deepEqual(sql.prepare("SELECT * FROM player_weapons").all(),before.weapons);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM global_activity_feed").get().n,0);
 assert.equal(await simulateTrackerBatch({...env,DISCORDINY_ENV:"production"}),null);
 assert.equal(await readTrackerSimulations({...env,DISCORDINY_ENV:"production"}),null);
 sql.close();access.close();
});

test("simulation endpoints are Beta owner-only and validate input",async()=>{
 const {env,sql,access}=fixture(),app=new Hono();
 registerTrackerOwnerRoutes(app,r=>r.headers.get("X-Test-Owner")==="yes");
 const url="https://beta.discordiny.com/api/dev/destiny-tracker/simulations",headers={"X-Test-Owner":"yes","Content-Type":"application/json"};
 assert.equal((await app.request(url,{},env)).status,403);
 assert.equal((await app.request(url,{headers},{...env,DISCORDINY_ENV:"production"})).status,403);
 assert.equal((await app.request(url+"?instance=bad",{headers},env)).status,400);
 assert.equal((await app.request(url,{method:"POST",headers,body:'{"instance":5}'},env)).status,400);
 assert.equal((await app.request(url,{method:"POST",headers,body:"{}"},env)).status,200);
 assert.equal((await app.request(url,{method:"POST",headers,body:'{"recheckTierless":"yes"}'},env)).status,400);
 assert.equal((await app.request(url,{method:"POST",headers,body:'{"recheckTierless":true,"instance":"123"}'},env)).status,400);
 assert.equal((await app.request(url,{method:"POST",headers,body:'{"recheckTierless":true}'},env)).status,200);
 const result=await (await app.request(url,{headers},env)).json();
 assert.deepEqual(result,{payoutsEnabled:false,pending:0,tierlessPending:0,simulated:0,skipped:0,rows:[]});
 sql.close();access.close();
});

test("accepted tracker ingestion schedules a simulation without changing its acknowledgement",async()=>{
 const {env,sql,access}=fixture(),app=new Hono();registerTrackerRoutes(app);
 const [account]=await eligibleTrackerAccounts(env);
 const report={membership:account.membership,version:account.version,instance:"22222",character:"55555",period:new Date(Date.now()+1000).toISOString(),
  completed:true,fresh:true,reference_hash:"987",director_hash:"987",mode:3,tier:6,display_mode:3,outcome:null,name_hash:"987",activity_name:"K1 Logistics"};
 // Establish exact observed evidence from a previous PGCR before the new ingestion.
 await ingestTracker(env,[{...report,instance:"22221"}],[]);
 const rule=parseRule({id:null,name:"K1 Logistics",difficulty:"Standard",category:"solo_ops",activityId:"solo_ops_k1_logistics",multiplier:1,rolls:0,fresh:false,
  signatures:[{reference_hash:"987",director_hash:"987",mode:3,tier:6}]});
 await saveGroupedRules(env.DB,[rule]);
 const tasks=[];
 const response=await app.fetch(new Request("https://beta.discordiny.com/api/tracker/v1/ingest",{method:"POST",
  headers:{Authorization:"Bearer "+env.DESTINY_TRACKER_TOKEN,"Content-Type":"application/json"},body:JSON.stringify({reports:[report],statuses:[]})}),env,
  {waitUntil(p){tasks.push(p);},passThroughOnException(){}});
 assert.equal(response.status,200);assert.deepEqual(await response.json(),{accepted:[account.membership+":22222"],rejected:[],payoutsEnabled:false});
 assert.equal(tasks.length,1);await Promise.all(tasks);
 const result=await readTrackerSimulations(env,"22222");
 assert.equal(result.rows[0].status,"simulated");assert.equal(result.rows[0].result.xp,10000);
 assert.deepEqual(result.rows[0].result.evidence,{reference_hash:"987",director_hash:"987",mode:3,tier:6,fresh:1,eligible_from:account.eligible_from});
 assert.equal(result.rows[0].result.targetName,"K1 Logistics");
 sql.close();access.close();
});

test("tierless Manifest and lowest-difficulty matches register and simulate without inventing a numeric signature",async()=>{
 const {env,sql,access}=fixture();
 const a=(await eligibleTrackerAccounts(env)).find(a=>a.membership_type===3);
 const {trackerStatus,assignTrackerSignature}=await import("../src/worker/game/external-tracker.ts");
 const name="Nightmare Hunt: Insanity";
 const baseReport={membership:a.membership,version:a.version,character:"55555",period:new Date(Date.now()+1000).toISOString(),
  completed:true,fresh:true,reference_hash:"987",director_hash:"987",mode:3,tier:null,display_mode:3,outcome:null,name_hash:"987",activity_name:name+": Advanced"};
 const reports=[
  {...baseReport,instance:"33001"},
  {...baseReport,instance:"33002",activity_name:name+": Master"},
  {...baseReport,instance:"33003",activity_name:name},
  {...baseReport,instance:"33004",activity_name:name+": Customize"},
  {...baseReport,instance:"33005",activity_name:name+": Expert"},
  {...baseReport,instance:"33006",fresh:false},
  {...baseReport,instance:"33007",period:"2020-01-01T00:00:00.000Z"},
  {...baseReport,instance:"33008",completed:false},
  {...baseReport,instance:"33009",activity_name:"Unconfigured Activity: Advanced",reference_hash:"123",director_hash:"123",name_hash:"123"},
  {...baseReport,instance:"33010",activity_name:"Prophecy",reference_hash:"456",director_hash:"456",name_hash:"456",mode:82,display_mode:82},
  {...baseReport,instance:"33011",activity_name:null,name_hash:null},
  {...baseReport,instance:"33012",activity_name:"Duplicate Hunt: Advanced",reference_hash:"111",director_hash:"111",name_hash:"111"},
  {...baseReport,instance:"33013",activity_name:"Wrong target: Advanced",reference_hash:"222",director_hash:"222",name_hash:"222"},
 ];
 assert.equal((await ingestTracker(env,reports,[])).accepted.length,reports.length);
 const mk=(name,difficulty,multiplier,category="infiltration",activityId="nightmarehunts",fresh=true)=>parseRule({id:null,name,difficulty,category,activityId,multiplier,rolls:0,fresh,signatures:[]});
 const standard=mk(name,"Standard",5),advanced=mk(name,"Advanced",2),master=mk(name,"Master",3);
 await saveGroupedRules(env.DB,[standard,advanced,master]);
 const prophecy=mk("Prophecy","Standard",2,"dungeon","proph");
 await saveGroupedRules(env.DB,[prophecy,mk("Prophecy","Master",4,"dungeon","proph")]);
 await saveGroupedRules(env.DB,[mk("Duplicate Hunt","Advanced",2)]);
 await saveGroupedRules(env.DB,[mk("Duplicate Hunt","Standard",1,"crawl",null)]);
 // A manual association must not override Customize/unknown activity identity.
 sql.prepare("INSERT INTO d2_external_tracker_preview_links VALUES(?,?,?,?,?,?)").run("987","987",3,master.id,"33004","today");
 const advancedPreview=(await trackerStatus(env,"33001")).recent[0];
 assert.equal(advancedPreview.match_status,"named_difficulty");
 assert.equal(advancedPreview.automatic_preview.rule_id,advanced.id);
 assert.equal(advancedPreview.tierless_basis,"manifest");
 assert.equal(advancedPreview.tierless_registered,false);
 const assignment={membership:a.membership,instance:"33001",ruleId:advanced.id};
 assert.equal((await assignTrackerSignature(env,{...assignment,ruleId:master.id})).status,409);
 assert.equal((await assignTrackerSignature(env,{...assignment,instance:"33004"})).status,409);
 assert.equal((await assignTrackerSignature(env,assignment)).status,200);
 assert.equal((await assignTrackerSignature(env,assignment)).status,200);
 assert.equal((await trackerStatus(env,"33001")).recent[0].tierless_registered,true);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_grouped_reward_tierless_observations").get().n,1);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_grouped_reward_signatures").get().n,0);
 // Simulate phase 1's pre-upgrade skips and bulk recheck them exactly once.
 await readTrackerSimulations(env);
 const old=sql.prepare("INSERT INTO d2_tracker_simulations(membership,instance,period,activity_name,tier,status,reason,processed_at) VALUES(?,?,?,?,NULL,'skipped','unknown_difficulty','old')");
 for(const r of reports.slice(0,6))old.run(r.membership,r.instance,r.period,r.activity_name);
 assert.equal((await readTrackerSimulations(env)).tierlessPending,6);
 assert.deepEqual(await simulateTrackerBatch(env,undefined,10,true),{processed:6,errors:0,payoutsEnabled:false});
 const migrated=await readTrackerSimulations(env);
 assert.equal(migrated.tierlessPending,0);
 assert.equal(migrated.simulated,3);
 assert.deepEqual(await simulateTrackerBatch(env,undefined,10,true),{processed:0,errors:0,payoutsEnabled:false});
 assert.deepEqual(await simulateTrackerBatch(env,undefined,10),{processed:7,errors:0,payoutsEnabled:false});
 const state=await readTrackerSimulations(env);
 assert.equal(state.simulated,4);assert.equal(state.skipped,9);assert.equal(state.pending,0);
 const map=new Map(state.rows.map(r=>[r.instance,r]));
 for(const [instance,rule,basis,xp] of [["33001",advanced,"manifest",10000],["33002",master,"manifest",15000],["33003",standard,"lowest",25000],["33010",prophecy,"lowest",60000]]){
   const row=map.get(instance);
   assert.equal(row.status,"simulated",instance);
   assert.equal(row.tier,null);
   assert.equal(row.result.evidence.tier,null);
   assert.equal(row.result.rule.id,rule.id);
   assert.equal(row.result.matchBasis,basis);
   assert.equal(row.result.policyVersion,2);
   assert.equal(row.result.xp,xp);
 }
 for(const [instance,reason] of [["33004","tierless_customize_unknown"],["33005","tierless_unmapped"],["33006","checkpoint"],["33007","historical"],
   ["33008","incomplete"],["33009","tierless_unmapped"],["33011","tierless_unknown"],["33012","tierless_ambiguous"],["33013","tierless_unmapped"]]){
   assert.equal(map.get(instance).reason,reason,instance);
 }
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_grouped_reward_tierless_observations").get().n,4);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_grouped_reward_signatures").get().n,0);
 assert.equal((await trackerStatus(env,"33002")).recent[0].tierless_registered,true);
 const snapshot=map.get("33001");
 sql.prepare("UPDATE d2_grouped_reward_rules SET multiplier=99 WHERE id=?").run(advanced.id);
 await simulateTrackerBatch(env,"33001");
 assert.deepEqual((await readTrackerSimulations(env,"33001")).rows[0],snapshot);
 // An owner can correct a missing difficulty and reevaluate the old skip.
 await saveGroupedRules(env.DB,[mk(name,"Expert",4)]);
 await simulateTrackerBatch(env,"33005");
 assert.equal((await readTrackerSimulations(env,"33005")).rows[0].result.rule.difficulty,"Expert");
 assert.equal(sql.prepare("SELECT exp FROM player_profiles WHERE user_id=42").get().exp,12345);
 assert.equal(sql.prepare("SELECT amount FROM player_currencies WHERE user_id=42").get().amount,500);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM player_weapons").get().n,1);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM global_activity_feed").get().n,0);
 sql.close();access.close();
});
