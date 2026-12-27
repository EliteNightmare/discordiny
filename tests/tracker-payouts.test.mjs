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
const base={id:"rule",name:"Prophecy",difficulty:"Master",category:"dungeon",activityId:"proph",multiplier:2,rolls:2,fresh:true};
test("payouts: hard cutoff, historical backfill, independently verified, owner exclusions, exactly once",async()=>{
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
 assert.equal(status.enabled,true);assert.equal(status.paid,0);assert.ok(status.categories.every(c=>c.enabled));assert.ok(status.accounts.every(a=>a.enabled));
 assert.equal(status.categories.some(c=>c.category==="exploration"),false);
 assert.equal(await updatePayoutSettings(env,{action:"category",category:"exploration",enabled:true}),false);
 await updatePayoutSettings(env,{action:"master",enabled:false});
 await updatePayoutSettings(env,{action:"category",category:"dungeon",enabled:false});
 await updatePayoutSettings(env,{action:"account",membership:a.membership,enabled:false});
 await updatePayoutSettings(env,{action:"account",membership:other.membership,enabled:false});
 await updatePayoutSettings(env,{action:"account",membership:invited.membership,enabled:false});
 // A cold Worker must not re-enable switches after the one-time rollout.
 const cold={...env,DB:adapter(sql)};
 const coldStatus=await readPayoutStatus(cold);
 assert.equal(coldStatus.enabled,false);
 assert.equal(coldStatus.categories.find(c=>c.category==="dungeon").enabled,false);
 assert.equal(coldStatus.accounts.find(c=>c.membership===a.membership).enabled,false);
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
  assert.deepEqual(sql.prepare("SELECT activity_name,activity_type,result,weapon_name FROM global_activity_feed").all().map(row=>({...row})),[{activity_name:"Prophecy",activity_type:"destiny2_dungeon",result:"DROP",weapon_name:"Test Rifle (Adept)"}]);
  const noOther=await claimTrackerLoot(env,43);assert.deepEqual(noOther,{lease:null,entries:[]});
  const loot=await claimTrackerLoot(env,42);assert.equal(loot.entries.length,1);assert.equal(loot.entries[0].xp,60000);
  assert.equal(loot.entries[0].materials.Glimmer,80000);assert.equal(loot.entries[0].weapons[0].name,"Test Rifle (Adept)");
  assert.deepEqual(await claimTrackerLoot(env,42),{lease:null,entries:[]});
  await acknowledgeTrackerLoot(env,43,loot.lease); // another account cannot consume it
  assert.equal(sql.prepare("SELECT acknowledged_at FROM d2_tracker_loot_delivery").get().acknowledged_at,null);
  sql.exec("UPDATE d2_tracker_loot_delivery SET lease_until='2000-01-01'");
  const retry=await claimTrackerLoot(env,42);assert.equal(retry.entries[0].instance,loot.entries[0].instance);assert.notEqual(retry.lease,loot.lease);
  await acknowledgeTrackerLoot(env,42,loot.lease); // stale lease cannot consume it
  assert.equal(sql.prepare("SELECT acknowledged_at FROM d2_tracker_loot_delivery").get().acknowledged_at,null);
  await acknowledgeTrackerLoot(env,42,retry.lease);
  assert.deepEqual(await claimTrackerLoot(env,42),{lease:null,entries:[]});
  assert.equal(await claimTrackerLoot({...env,DISCORDINY_ENV:"production"},42),null);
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

test("one-time rollout includes future enrollments and leaves revoked access out",async()=>{
 const {env,sql,access}=fixture();
 // An already deployed pre-rollout DB has some disabled switches.
 sql.exec(`CREATE TABLE d2_tracker_payout_settings(id INTEGER PRIMARY KEY,enabled INTEGER NOT NULL,updated_at TEXT NOT NULL);
 INSERT INTO d2_tracker_payout_settings VALUES(1,0,'old');
 CREATE TABLE d2_tracker_payout_categories(category TEXT PRIMARY KEY,enabled INTEGER NOT NULL);
 INSERT INTO d2_tracker_payout_categories VALUES('fireteam_ops',0);
 CREATE TABLE d2_tracker_payout_accounts(membership TEXT PRIMARY KEY,version TEXT NOT NULL,enabled INTEGER NOT NULL);
 INSERT INTO d2_tracker_payout_accounts VALUES('3:1234567890123456789','old',0);`);
 const initial=await readPayoutStatus(env);
 assert.equal(initial.enabled,true);assert.equal(initial.categories.length,9);assert.ok(initial.categories.every(c=>c.enabled));
 assert.ok(initial.accounts.every(a=>a.enabled));
 access.exec("INSERT INTO users VALUES(3,'future'); INSERT INTO beta_invites VALUES('future','2026-12-19'); INSERT INTO bungie_accounts VALUES(3,'987',3,'2026-12-19')");
 sql.exec("INSERT INTO users VALUES(44,'future'); INSERT INTO player_profiles VALUES(44,0,NULL)");
 const fresh=await readPayoutStatus(env);
 assert.equal(fresh.accounts.find(a=>a.membership==="3:987").enabled,true);
 const account=(await eligibleTrackerAccounts(env)).find(a=>a.membership==="3:987");
 const report={membership:account.membership,version:account.version,instance:"22221",character:"55555",period:PAYOUT_CUTOFF,
  completed:true,fresh:true,reference_hash:"123",director_hash:"456",mode:82,tier:9,display_mode:82,outcome:null,name_hash:"123",activity_name:"Prophecy: Customize"};
 await ingestTracker(env,[report,{...report,instance:"22222"}],[]);
 await saveGroupedRules(env.DB,[parseRule({...base,id:null,rolls:0,signatures:[{reference_hash:"123",director_hash:"456",mode:82,tier:9}]})]);
 const original=globalThis.fetch;
 globalThis.fetch=async url=>Response.json({ErrorCode:1,Response:{period:report.period,activityDetails:{instanceId:url.match(/CarnageReport\/(\d+)\//)[1],referenceId:123,directorActivityHash:456,mode:82},
   activityDifficultyTier:9,activityWasStartedFromBeginning:true,entries:[{characterId:"55555",player:{destinyUserInfo:{membershipId:"987",membershipType:3}},values:{completed:{basic:{value:1}}}}]}});
 try{
   assert.equal((await processTrackerPayouts(env,"22221")).paid,1);
   assert.equal(sql.prepare("SELECT exp FROM player_profiles WHERE user_id=44").get().exp,60000);
   access.exec("DELETE FROM beta_invites WHERE redeemed_by_discord_id='future'");
   assert.equal((await readPayoutStatus(env)).accounts.some(a=>a.membership==="3:987"),false);
   assert.equal((await processTrackerPayouts(env,"22222")).paid,0);
 }finally{globalThis.fetch=original;}
});

test("personal loot endpoint requires a Beta session and same-origin JSON; cannot claim another player",async()=>{
 const {env}=fixture();
 let user=null;
 const app=new Hono();registerTrackerLootRoutes(app,async()=>user);
 const invoke=(body,headers={},bindings=env)=>app.request("https://beta.discordiny.com/api/game/tracker-loot",{method:"POST",
   headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(body)},bindings);
 assert.equal((await invoke({action:"claim"})).status,401);
 user=42;
 assert.equal((await invoke({action:"claim"},{Origin:"https://evil.example"})).status,403);
 assert.equal((await invoke({action:"claim"},{"Content-Type":"text/plain"})).status,403);
 assert.equal((await invoke({action:"claim"},{},{...env,DISCORDINY_ENV:"production"})).status,404);
 assert.equal((await invoke({action:"ack",lease:"bogus"})).status,400);
 const response=await invoke({action:"claim",userId:43});
 assert.equal(response.status,200);assert.deepEqual(await response.json(),{lease:null,entries:[]});
});

test("linked K1 Logistics Customize can pay Solo Ops; diagnostic distinguishes Bungie and D1 failures",async()=>{
 const {env,sql}=fixture();
 const a=(await eligibleTrackerAccounts(env)).find(a=>a.membership_type===3);
 const report={membership:a.membership,version:a.version,instance:"17316924888",character:"55555",period:"2026-12-19T03:25:41.000Z",
  completed:true,fresh:true,reference_hash:"9876",director_hash:"1234",mode:3,tier:9,display_mode:3,outcome:null,name_hash:"9876",activity_name:"K1 Logistics: Customize"};
 await ingestTracker(env,[report],[]);
 const rule=parseRule({...base,id:null,name:"K1 Logistics",category:"solo_ops",activityId:"solo_ops_k1_logistics",multiplier:2,rolls:1,
  signatures:[{reference_hash:"9876",director_hash:"1234",mode:3,tier:9}]});
 assert.ok(rule);
 await saveGroupedRules(env.DB,[rule]);
 const original=globalThis.fetch,random=Math.random;
 const actual={period:report.period,activityDetails:{instanceId:report.instance,referenceId:9876,directorActivityHash:1234,mode:3},
   activityDifficultyTier:9,activityWasStartedFromBeginning:true,entries:[{characterId:report.character,
   player:{destinyUserInfo:{membershipId:a.membership_id,membershipType:a.membership_type}},values:{completed:{basic:{value:1}}}}]};
 try{
  Math.random=()=>0;
  // API rate limits do not invalidate the saved rule or credit any rewards.
  globalThis.fetch=async()=>new Response("rate limited",{status:429});
  let result=await processTrackerPayouts(env,report.instance);
  assert.equal(result.paid,0);assert.equal(result.checks[0].reason,"bungie_pgcr:http:429");
  assert.equal(result.checks[0].ruleName,"K1 Logistics");assert.equal(result.checks[0].difficulty,"Master");
  let status=await readPayoutStatus(env);
  assert.equal(status.attempts[0].rule_name,"K1 Logistics");assert.equal(status.attempts[0].category,"solo_ops");
  // Bungie's API error can be diagnosed even when the HTTP response is 200.
  globalThis.fetch=async()=>Response.json({ErrorCode:36,Message:"not a secret but should not be stored"});
  result=await processTrackerPayouts(env,report.instance);assert.equal(result.checks[0].reason,"bungie_pgcr:api:36");
  // Never send the key to a non-Bungie redirect.
  let calls=0;
  globalThis.fetch=async()=>{calls++;return new Response(null,{status:302,headers:{Location:"https://evil.example/Platform/Destiny2/Stats/PostGameCarnageReport/"+report.instance+"/"}});};
  result=await processTrackerPayouts(env,report.instance);assert.equal(result.checks[0].reason,"bungie_pgcr:redirect");assert.equal(calls,1);
  // A legitimate same-path Bungie redirect is supported.
  calls=0;
  globalThis.fetch=async url=>{
   calls++;
   if(url.startsWith("https://stats.bungie.net/"))return new Response(null,{status:302,headers:{Location:url.replace("stats.bungie.net","www.bungie.net")}});
   assert.ok(url.startsWith("https://www.bungie.net/"));
   return Response.json({ErrorCode:1,Response:actual});
  };
  sql.exec("ALTER TABLE player_upgrade_materials RENAME COLUMN amount TO broken_amount");
  result=await processTrackerPayouts(env,report.instance);assert.equal(result.paid,0);
  assert.match(result.checks[0].reason,/^database_commit:missing_column:/);
  assert.equal(calls,2);assert.equal(sql.prepare("SELECT exp FROM player_profiles WHERE user_id=42").get().exp,12345);
  assert.equal((await readPayoutStatus(env)).paid,0);
  sql.exec("ALTER TABLE player_upgrade_materials RENAME COLUMN broken_amount TO amount");
  result=await processTrackerPayouts(env,report.instance);assert.equal(result.paid,1);
  assert.equal(sql.prepare("SELECT exp FROM player_profiles WHERE user_id=42").get().exp,32345);
  status=await readPayoutStatus(env);
  assert.equal(status.entries[0].result.rule.category,"solo_ops");assert.equal(status.entries[0].result.rule.difficulty,"Master");
  assert.equal(status.entries[0].result.rewards.Glimmer,10000);
  assert.equal(status.entries[0].result.rewards["Enhancement Core"],40);
  assert.equal((await processTrackerPayouts(env,report.instance)).paid,0);
  const loot=await claimTrackerLoot(env,42);assert.equal(loot.entries[0].name,"K1 Logistics");assert.equal(loot.entries[0].xp,20000);
  // A second eligible, mapped completion has no weapon catalog. Both
  // simulation and real payout must award its full regular package.
  const noPool={...report,instance:"17316924889",period:new Date(Date.now()+1000).toISOString()};
  await ingestTracker(env,[noPool],[]);
  sql.exec("DELETE FROM weapons WHERE source='strike'");
  await readTrackerSimulations(env);
  sql.prepare("INSERT INTO d2_tracker_simulations(membership,instance,period,activity_name,tier,status,reason,processed_at) VALUES(?,?,?,?,?,'skipped','weapon_pool_empty',?)")
   .run(noPool.membership,noPool.instance,noPool.period,noPool.activity_name,noPool.tier,new Date().toISOString());
  await simulateTrackerBatch(env);
  const simulation=(await readTrackerSimulations(env,noPool.instance)).rows[0];
  assert.equal(simulation.status,"simulated");assert.equal(simulation.result.xp,20000);
  assert.equal(simulation.result.weaponPoolEmpty,true);assert.equal(simulation.result.rollAttempts,0);
  assert.deepEqual(simulation.result.drops,[]);
  // Old deferred attempts should retry immediately even before retry_after.
  sql.prepare("INSERT INTO d2_tracker_payout_attempts VALUES(?,?,'weapon_pool_empty',?,?)").run(noPool.membership,noPool.instance,new Date().toISOString(),"2099-01-01T00:00:00.000Z");
  globalThis.fetch=async()=>Response.json({ErrorCode:1,Response:{...actual,period:noPool.period,activityDetails:{...actual.activityDetails,instanceId:noPool.instance}}});
  result=await processTrackerPayouts(env,undefined,1);
  assert.equal(result.paid,1);
  const emptyPayout=(await readPayoutStatus(env)).entries.find(e=>e.instance===noPool.instance).result;
  assert.equal(emptyPayout.weaponPoolEmpty,true);assert.equal(emptyPayout.rollAttempts,0);assert.deepEqual(emptyPayout.drops,[]);
  assert.equal(emptyPayout.xp,20000);assert.equal(emptyPayout.rewards.Glimmer,10000);assert.equal(emptyPayout.rewards["Enhancement Core"],40);
  assert.equal(sql.prepare("SELECT exp FROM player_profiles WHERE user_id=42").get().exp,52345);
  assert.equal((await claimTrackerLoot(env,42)).entries[0].xp,20000);
  assert.equal((await processTrackerPayouts(env,noPool.instance)).paid,0);
 }finally{globalThis.fetch=original;Math.random=random;}
});

test("mapped tiers automatically pay saved difficulties, with verified group identity and no signature registration",async()=>{
 const {env,sql,access}=fixture();
 const a=(await eligibleTrackerAccounts(env)).find(a=>a.membership_type===3);
 await ensureRules(env.DB);
 const labels=["Standard","Advanced","Expert","Master","Grandmaster","Ultimate"];
 const rules=labels.map((difficulty,i)=>parseRule({...base,id:null,difficulty,multiplier:i+1,rolls:0,signatures:[]}));
 assert.ok(rules.every(Boolean));
 await saveGroupedRules(env.DB,rules);
 const period=new Date(Date.now()+1000).toISOString();
 const report={membership:a.membership,version:a.version,character:"55555",period,completed:true,fresh:true,
  reference_hash:"123",director_hash:"456",mode:82,display_mode:82,outcome:null,name_hash:"123",activity_name:"Prophecy: Customize"};
 const mapped=labels.map((_,i)=>({...report,instance:String(92000+i),tier:i+6}));
 const extra=[
  {...report,instance:"92006",tier:9,reference_hash:"789",director_hash:"987",name_hash:"789"}, // spoofed Manifest
  {...report,instance:"92007",tier:9,reference_hash:"654",director_hash:"321",name_hash:"654",fresh:false}, // checkpoint
  {...report,instance:"92008",tier:12}, // unmapped tier
  {...report,instance:"92009",tier:9,reference_hash:"111",director_hash:"222",name_hash:"111",activity_name:"Different activity"}, // no group match
  {...report,instance:"92010",tier:8,reference_hash:"333",director_hash:"444",name_hash:null,activity_name:null}, // pair only
  {...report,instance:"92011",tier:9,reference_hash:"333",director_hash:"444",name_hash:"333",activity_name:"Other Activity"}, // conflicting group
  {...report,instance:"92012",tier:9,reference_hash:"555",director_hash:"666",name_hash:"555",activity_name:"Ambiguous Activity"}, // duplicate groups
  {...report,instance:"92013",tier:9,reference_hash:"777",director_hash:"888",name_hash:"777",activity_name:"Missing Difficulty"}, // only Standard saved
  {...report,instance:"92014",tier:9,reference_hash:"999",director_hash:"111",name_hash:"999"}, // real PGCR different numeric tier
 ];
 const rows=[...mapped,...extra];
 assert.equal((await ingestTracker(env,rows,[])).accepted.length,rows.length);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_grouped_reward_signatures").get().n,0);
 // A saved rule with a signature for one tier identifies a different tier's
 // activity group; the selected reward still comes from the mapped label.
 sql.prepare("INSERT INTO d2_grouped_reward_signatures VALUES('333','444',82,6,?)").run(rules[0].id);
 const insert=sql.prepare("INSERT INTO d2_grouped_reward_rules VALUES(?,?,?,?,?,?,?,?,?)");
 insert.run("other","Other Activity","Master","dungeon","proph",9,0,1,"today");
 insert.run("amb1","Ambiguous Activity","Master","dungeon","proph",9,0,1,"today");
 insert.run("amb2","Ambiguous Activity","Master","raid",null,9,0,1,"today");
 insert.run("missing","Missing Difficulty","Standard","dungeon","proph",1,0,1,"today");
 const realFetch=globalThis.fetch;
 let manifestCalls=0,pgcrCalls=0;
 globalThis.fetch=async url=>{
  if(url.includes("Manifest/")){
   manifestCalls++;
   const hash=Number(url.match(/DestinyActivityDefinition\/(\d+)\//)[1]);
   return Response.json({ErrorCode:1,Response:{hash,displayProperties:{name:hash===789?"Not Prophecy":"Prophecy: Customize"}}});
  }
  pgcrCalls++;
  const id=url.match(/CarnageReport\/(\d+)\//)[1],row=rows.find(r=>r.instance===id);
  return Response.json({ErrorCode:1,Response:{period:row.period,activityDetails:{instanceId:id,referenceId:Number(row.reference_hash),directorActivityHash:Number(row.director_hash),mode:row.mode},
   activityDifficultyTier:id==="92014"?8:row.tier,activityWasStartedFromBeginning:row.fresh,
   entries:[{characterId:row.character,player:{destinyUserInfo:{membershipId:a.membership_id,membershipType:a.membership_type}},values:{completed:{basic:{value:1}}}}]}});
 };
 try{
  for(const [i,row] of mapped.entries()){
   assert.equal((await simulateTrackerBatch(env,row.instance)).errors,0);
   const sim=(await readTrackerSimulations(env,row.instance)).rows[0].result;
   assert.equal(sim.matchBasis,"mapped_tier_manifest");assert.equal(sim.rule.difficulty,labels[i]);assert.equal(sim.policyVersion,3);
   assert.equal((await processTrackerPayouts(env,row.instance)).paid,1);
   const payout=(await readPayoutStatus(env)).entries.find(e=>e.instance===row.instance).result;
   assert.equal(payout.rule.id,rules[i].id);assert.equal(payout.rule.difficulty,labels[i]);assert.equal(payout.rule.multiplier,i+1);
   assert.equal(payout.xp,30000*(i+1));assert.equal(payout.matchBasis,"mapped_tier_manifest");assert.equal(payout.policyVersion,3);
   assert.equal((await processTrackerPayouts(env,row.instance)).paid,0);
  }
  assert.equal(manifestCalls,6);assert.equal(pgcrCalls,6);
  assert.equal((await processTrackerPayouts(env,"92010")).paid,1);
  assert.equal(manifestCalls,6); // verified exact hash pair + mode is sufficient
  assert.equal((await readPayoutStatus(env)).entries.find(e=>e.instance==="92010").result.matchBasis,"mapped_tier_pair");
  for(const [id,reason] of [["92006","bungie_evidence_mismatch"],["92007","checkpoint"],["92008","unverified_signature"],["92009","unverified_signature"],
    ["92011","unverified_signature"],["92012","unverified_signature"],["92013","unverified_signature"],["92014","bungie_evidence_mismatch"]]){
   const result=await processTrackerPayouts(env,id);
   assert.equal(result.paid,0,id);assert.equal(result.checks[0].reason,reason,id);
  }
  assert.equal((await readPayoutStatus(env)).paid,7);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_grouped_reward_signatures").get().n,1);
  const firstLoot=await claimTrackerLoot(env,42);
  assert.equal(firstLoot.entries.length,5);
  await acknowledgeTrackerLoot(env,42,firstLoot.lease);
  const remainingLoot=await claimTrackerLoot(env,42);
  assert.equal(remainingLoot.entries.length,2);
  assert.equal(new Set([...firstLoot.entries,...remainingLoot.entries].map(e=>e.instance)).size,7);
 }finally{globalThis.fetch=realFetch;sql.close();access.close();}
});

test("pending payout migration indexes only unpaid completed post-cutoff evidence and updates retry availability atomically",async()=>{
 const {env,sql,access}=fixture();
 const a=(await eligibleTrackerAccounts(env))[0];
 await readPayoutStatus(env);
 // Recreate the state of a database deployed before the pending queue.
 for(const row of sql.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'd2_pending_payout_%'").all())sql.exec("DROP TRIGGER "+row.name);
 sql.exec("DROP TABLE d2_tracker_pending_payouts; DELETE FROM d2_tracker_payout_rollouts WHERE id='pending_queue_v1'");
 const base={membership:a.membership,version:a.version,character:"55555",period:PAYOUT_CUTOFF,completed:true,fresh:true,
   reference_hash:"123",director_hash:"456",mode:82,tier:9,display_mode:82,outcome:null,name_hash:"123",activity_name:"Prophecy"};
 const reports=[{...base,instance:"11111"},{...base,instance:"11112"},{...base,instance:"11113"},{...base,instance:"11114",completed:false},
   {...base,instance:"11115",period:"2026-12-17T22:59:59.999Z"},{...base,instance:"11116"}];
 await ingestTracker(env,reports,[]);
 sql.prepare("INSERT INTO d2_tracker_payouts VALUES(?,?,?,?,?,?,?,?)").run(a.membership,"11111",42,PAYOUT_CUTOFF,"dungeon","{}",PAYOUT_CUTOFF,"paid");
 sql.prepare("INSERT INTO d2_tracker_payout_attempts VALUES(?,?,?,?,?)").run(a.membership,"11112","no_matching_rule",PAYOUT_CUTOFF,"2099-01-01T00:00:00.000Z");
 sql.prepare("INSERT INTO d2_tracker_payout_attempts VALUES(?,?,?,?,?)").run(a.membership,"11113","weapon_pool_empty",PAYOUT_CUTOFF,"2099-01-01T00:00:00.000Z");
 const migrated={...env,DB:adapter(sql)};
 await readPayoutStatus(migrated);
 const pending=()=>sql.prepare("SELECT instance,available_at FROM d2_tracker_pending_payouts ORDER BY instance").all().map(x=>({...x}));
 assert.deepEqual(pending(),[{instance:"11112",available_at:"2099-01-01T00:00:00.000Z"},{instance:"11113",available_at:""},{instance:"11116",available_at:""}]);
 assert.deepEqual(sql.prepare("SELECT instance FROM d2_tracker_pending_payouts INDEXED BY d2_tracker_pending_due WHERE available_at<=? ORDER BY instance").all(PAYOUT_CUTOFF).map(x=>x.instance),["11113","11116"]);
 sql.prepare("DELETE FROM d2_tracker_payout_attempts WHERE membership=? AND instance='11112'").run(a.membership);
 assert.equal(pending()[0].available_at,"");
 await ingestTracker(migrated,[{...base,instance:"11117"}],[]);
 assert.equal(pending().at(-1).instance,"11117");
 sql.prepare("INSERT INTO d2_tracker_payouts VALUES(?,?,?,?,?,?,?,?)").run(a.membership,"11116",42,PAYOUT_CUTOFF,"dungeon","{}",PAYOUT_CUTOFF,"new-paid");
 assert.equal(pending().some(x=>x.instance==="11116"),false);
 const wrapper=adapter(sql),prepare=wrapper.prepare;let queueMigrations=0;
 wrapper.prepare=query=>{if(query.includes("CREATE TABLE IF NOT EXISTS d2_tracker_pending_payouts"))queueMigrations++;return prepare(query);};
 await readPayoutStatus({...migrated,DB:wrapper});
 assert.equal(queueMigrations,0);
 sql.close();access.close();
});

test("automatic payout query limits the due index before joins and rotates blocked reports without losing them",async()=>{
 const {env,sql,access}=fixture();
 const a=(await eligibleTrackerAccounts(env)).find(a=>a.membership_type===3);
 await ensureRules(env.DB);
 await readPayoutStatus(env);
 const report={membership:a.membership,version:a.version,character:"55555",period:PAYOUT_CUTOFF,completed:true,fresh:true,
   reference_hash:"123",director_hash:"456",mode:82,tier:9,display_mode:82,outcome:null,name_hash:"123",activity_name:"Prophecy"};
 await ingestTracker(env,[{...report,instance:"11111"},{...report,instance:"11112"}],[]);
 await saveGroupedRules(env.DB,[parseRule({...base,id:null,signatures:[{reference_hash:"123",director_hash:"456",mode:82,tier:9}]})]);
 await updatePayoutSettings(env,{action:"category",category:"dungeon",enabled:false});
 const prepare=env.DB.prepare;let select=null,params=null;
 env.DB.prepare=query=>{const s=prepare(query);if(query.includes("WITH due AS MATERIALIZED")){select=query;const bind=s.bind;s.bind=function(...v){params=v;return bind.apply(this,v);};}return s;};
 const original=globalThis.fetch;globalThis.fetch=()=>assert.fail("disabled category must not contact Bungie");
 try{
   const first=await processTrackerPayouts(env,undefined,1);
   assert.equal(first.paid,0);assert.equal(first.processed,0);
   assert.deepEqual(sql.prepare("SELECT instance,reason FROM d2_tracker_payout_attempts").all().map(r=>({...r})),[{instance:"11111",reason:"category_disabled"}]);
   const second=await processTrackerPayouts(env,undefined,1);
   assert.equal(second.processed,0);
   assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_tracker_pending_payouts WHERE available_at=''").get().n,0);
   const plan=sql.prepare("EXPLAIN QUERY PLAN "+select).all(...params).map(r=>r.detail).join("\n");
   assert.match(plan,/MATERIALIZE due/);
   assert.match(plan,/SEARCH d2_tracker_pending_payouts USING COVERING INDEX d2_tracker_pending_due \(available_at<\?\)/);
   assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_tracker_pending_payouts").get().n,2,"blocked reports remain available for retry");
 }finally{globalThis.fetch=original;sql.close();access.close();}
});
