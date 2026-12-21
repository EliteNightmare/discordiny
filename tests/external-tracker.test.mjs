import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {registerHooks} from "node:module";
const hooks=registerHooks({resolve(specifier,context,next){
  if(["./activities","./destiny-links","./destiny-rules","../bungie-detections"].includes(specifier)&&context.parentURL?.includes("/worker/game/"))return next(specifier+".ts",context);
  return next(specifier,context);
}});
const {trackerAuthorized,eligibleTrackerAccounts,parseEvidence,parseSync,ingestTracker,trackerStatus,recordTrackerContact,readTrackerContact,trackerHeartbeat}=await import("../src/worker/game/external-tracker.ts");
const {ensureRules,readRuleCatalogue}=await import("../src/worker/game/destiny-rules.ts");
hooks.deregister();
function adapter(sql){
  return {prepare(query){return {args:[],bind(...args){this.args=args;return this;},
    async run(){return sql.prepare(query).run(...this.args);},async all(){return {results:sql.prepare(query).all(...this.args).map(r=>({...r}))};},
    async first(){return (await this.all()).results[0]??null;},async execute(){return query.startsWith("SELECT")?this.all():this.run();}};},
    async batch(statements){sql.exec("BEGIN");try{const results=[];for(const statement of statements)results.push(await statement.execute());sql.exec("COMMIT");return results;}catch(e){sql.exec("ROLLBACK");throw e;}}};
}
function fixture(){
 const sql=new DatabaseSync(":memory:"),access=new DatabaseSync(":memory:");
 sql.exec("CREATE TABLE users(discord_id TEXT); INSERT INTO users VALUES('owner'),('invited'),('not-invited');");
 access.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,discord_id TEXT); INSERT INTO users VALUES(1,'owner'),(2,'invited'),(3,'not-invited'),(4,'no-beta-user');
 CREATE TABLE beta_settings(id INTEGER PRIMARY KEY,enabled INTEGER); INSERT INTO beta_settings VALUES(1,1);
 CREATE TABLE beta_invites(redeemed_by_discord_id TEXT,redeemed_at TEXT); INSERT INTO beta_invites VALUES('invited','2026-01-01'),('no-beta-user','2026-01-01');
 CREATE TABLE bungie_accounts(user_id INTEGER,membership_id TEXT,membership_type INTEGER,updated_at TEXT,access_token TEXT);
 INSERT INTO bungie_accounts VALUES(1,'1234567890123456789',3,'2026-01-01','PRIVATE_TOKEN'),(2,'234',2,'2026-01-01','PRIVATE_TOKEN'),(3,'345',3,'2026-01-01','PRIVATE_TOKEN'),(4,'456',3,'2026-01-01','PRIVATE_TOKEN');`);
 const env={DISCORDINY_ENV:"beta",DESTINY_TRACKER_TOKEN:"x".repeat(64),DB:adapter(sql),ACCESS_DB:adapter(access)};
 return {sql,access,env};
}
test("service secret is separate, fails closed, and roster only includes eligible linked Beta users",async()=>{
 const {env,sql,access}=fixture();
 assert.equal(await trackerAuthorized({...env,DISCORDINY_ENV:"production"},"Bearer "+env.DESTINY_TRACKER_TOKEN),false);
 assert.equal(await trackerAuthorized(env,"Bearer wrong"),false);
 assert.equal(await trackerAuthorized(env,"Bearer "+env.DESTINY_TRACKER_TOKEN),true);
 assert.equal(await trackerAuthorized({...env,DESTINY_TRACKER_TOKEN:undefined},"Bearer x"),false);
 const a=await eligibleTrackerAccounts(env);
 assert.equal(a.length,2);
 assert.equal(JSON.stringify(a).includes("PRIVATE_TOKEN"),false);
 assert.equal(JSON.stringify(a).includes("discord_id"),false);
 assert.deepEqual(await eligibleTrackerAccounts(env),a);
 access.exec("UPDATE beta_settings SET enabled=0");
 assert.equal(await eligibleTrackerAccounts(env),null);
 assert.equal(access.prepare("SELECT COUNT(*) AS n FROM bungie_accounts").get().n,4);
 sql.close();access.close();
});

test("idempotent PGCR ingestion, strict difficulty/fresh preview, stale relink and revoked membership",async()=>{
 const {env,sql,access}=fixture();
 const a=(await eligibleTrackerAccounts(env)).find(a=>a.membership_type===3);
 await ensureRules(env.DB);
 sql.exec(`INSERT INTO d2_grouped_reward_rules VALUES('rule','Garden','Master','raid','garden',2,2,1,'today');
 INSERT INTO d2_grouped_reward_signatures VALUES('123','456',4,3,'rule')`);
 const evidence={membership:a.membership,version:a.version,instance:"11111",character:"55555",period:new Date(Date.now()+1000).toISOString(),
 completed:true,fresh:true,reference_hash:"123",director_hash:"456",mode:4,tier:3,display_mode:4,outcome:null,name_hash:"123",activity_name:"Garden"};
 assert.ok(parseEvidence(evidence));
 assert.equal(parseEvidence({...evidence,instance:9007199254740994}),null);
 assert.equal(parseEvidence({...evidence,fresh:1}),null);
 assert.equal(parseEvidence({...evidence,period:"invalid"}),null);
 assert.equal(parseEvidence({...evidence,name_hash:"999"}),null);
 assert.ok(parseSync({membership:a.membership,version:a.version,characters:3,success:true,error:null}));
 const reports=[evidence,{...evidence,instance:"11112",fresh:false},{...evidence,instance:"11113",fresh:null},{...evidence,instance:"11114",tier:null},{...evidence,instance:"11115",director_hash:"999",name_hash:"123"},{...evidence,instance:"11116",period:"2025-01-01T00:00:00.000Z"},{...evidence,instance:"11117",completed:false}];
 const submit=await ingestTracker(env,reports,[{membership:a.membership,version:a.version,characters:3,success:true,error:null}]);
 assert.equal(submit.accepted.length,7);
 assert.equal(submit.payoutsEnabled,false);
 await ingestTracker(env,reports,[]);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_external_tracker_evidence").get().n,7);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_tracker_reports").get().n,7);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_tracker_match_details").get().n,7);
 const preview=await trackerStatus(env);
 assert.deepEqual(new Map(preview.recent.map(r=>[r.instance,r.review])),new Map([
  ["11111","eligible_preview"],["11112","checkpoint"],["11113","fresh_unknown"],["11114","unknown_difficulty"],["11115","unmapped"],["11116","history_only"],["11117","incomplete"]]));
 assert.equal(preview.payoutsEnabled,false);
 access.exec("UPDATE bungie_accounts SET updated_at='2026-02-01' WHERE user_id=1");
 const stale=await ingestTracker(env,[{...evidence,instance:"22222"}],[]);
 assert.deepEqual(stale.rejected,[a.membership+":22222"]);
 const invited=(await eligibleTrackerAccounts(env)).find(a=>a.membership_type===2);
 access.exec("DELETE FROM beta_invites WHERE redeemed_by_discord_id='invited'");
 const revoked=await ingestTracker(env,[{...evidence,membership:invited.membership,version:invited.version,instance:"33333"}],[]);
 assert.equal(revoked.rejected.length,1);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_external_tracker_evidence").get().n,7);
 sql.close();access.close();
});

test("Hono intake rejects unauthorized and malformed requests before database mutation",async()=>{
 const hook=registerHooks({resolve(specifier,context,next){
   if(specifier==="./game/external-tracker"&&context.parentURL?.includes("/worker/tracker.routes"))return next(specifier+".ts",context);
   return next(specifier,context);
 }});
 const {registerTrackerRoutes}=await import("../src/worker/tracker.routes.ts");
 hook.deregister();
 const {Hono}=await import("hono");
 const app=new Hono();registerTrackerRoutes(app);
 const {env,sql,access}=fixture();
 const url="https://beta.discordiny.com/api/tracker/v1/";
 assert.equal((await app.request(url+"accounts",{},env)).status,401);
 assert.equal((await app.request(url+"heartbeat",{method:"POST",body:'{"version":1}'},env)).status,401);
 const headers={Authorization:"Bearer "+env.DESTINY_TRACKER_TOKEN,"Content-Type":"application/json"};
 assert.equal((await app.request(url+"accounts",{headers},{...env,DISCORDINY_ENV:"production"})).status,404);
 assert.equal((await app.request(url+"ingest",{method:"POST",headers,body:JSON.stringify({reports:[{}],statuses:[]})},env)).status,400);
 assert.equal((await app.request(url+"accounts",{headers},env)).status,200);
 assert.ok((await readTrackerContact(env.DB)).lastContact);
 const heartbeat={method:"POST",headers,body:'{"version":1}'};
 assert.equal((await app.request(url+"heartbeat",heartbeat,{...env,DISCORDINY_ENV:"production"})).status,404);
 assert.equal((await app.request(url+"heartbeat",{...heartbeat,body:'{"version":2}'},env)).status,400);
 assert.equal((await app.request(url+"heartbeat",heartbeat,env)).status,200);
 const over={reports:Array(21).fill({}),statuses:[]};
 assert.equal((await app.request(url+"ingest",{method:"POST",headers,body:JSON.stringify(over)},env)).status,400);
 access.exec("UPDATE beta_settings SET enabled=0");
 assert.equal((await app.request(url+"accounts",{headers},env)).status,403);
 assert.equal((await app.request(url+"heartbeat",heartbeat,env)).status,403);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_external_tracker_evidence").get().n,0);
 sql.close();access.close();
});

test("historical reward preview and PGCR lookup never turn unknown tier into eligibility",async()=>{
 const {env,sql,access}=fixture();
 const a=(await eligibleTrackerAccounts(env)).find(a=>a.membership_type===3);
 await ensureRules(env.DB);
 sql.exec(`INSERT INTO d2_grouped_reward_rules VALUES
 ('normal','Prophecy','Normal','dungeon','proph',1,1,1,'today'),
 ('master','Prophecy','Master','dungeon','proph',2,3,1,'today'),
 ('shared','Dungeon','Normal','dungeon',NULL,0.5,0,0,'today');
 INSERT INTO d2_grouped_reward_signatures VALUES
 ('123','456',82,0,'normal'),('123','456',82,1,'normal'),
 ('333','444',82,0,'normal'),('333','444',82,3,'master'),
 ('123','888',82,0,'shared'),('123','456',4,3,'master'),
 ('0','987',82,1,'shared');`);
 const evidence={membership:a.membership,version:a.version,instance:"20000",character:"55555",period:"2025-01-01T00:00:00.000Z",
 completed:true,fresh:true,reference_hash:"123",director_hash:"456",mode:82,tier:null,display_mode:82,outcome:null,name_hash:"123",activity_name:"Prophecy"};
 const reports=[
  evidence,{...evidence,instance:"20001",tier:1},
  {...evidence,instance:"20002",reference_hash:"333",director_hash:"444",name_hash:"333",period:new Date(Date.now()+2000).toISOString()},
  {...evidence,instance:"20003",director_hash:"999"},
  {...evidence,instance:"20004",reference_hash:"0",director_hash:"987",name_hash:null,activity_name:null},
  {...evidence,instance:"20005",reference_hash:"555",director_hash:"666",name_hash:"555"},
  {...evidence,instance:"20006",tier:9},
  {...evidence,instance:"20007",reference_hash:"0",director_hash:"0",name_hash:null,activity_name:null},
  {...evidence,instance:"20008",director_hash:"888",tier:0,period:new Date(Date.now()+1000).toISOString()},
 ];
 assert.ok(reports.every(parseEvidence));
 assert.equal((await ingestTracker(env,reports,[])).accepted.length,reports.length);
 const preview=await trackerStatus(env);
 assert.equal(preview.recent[0].instance,"20002");
 assert.equal(preview.recent[1].instance,"20008");
 const byId=new Map(preview.recent.map(r=>[r.instance,r]));
 const historical=byId.get("20001");
 assert.equal(historical.review,"history_only");
 assert.equal(historical.historical,1);
 assert.equal(historical.match_status,"exact");
 assert.equal(historical.rule_id,"normal");
 assert.equal(historical.multiplier,1);
 assert.equal(historical.rolls,1);
 assert.equal(historical.requires_fresh,1);
 assert.equal(historical.target_name,"Prophecy");
 const possible=byId.get("20000");
 assert.equal(possible.review,"history_only");
 assert.equal(possible.match_status,"lowest_difficulty");
 assert.equal(possible.rule_id,null);
 assert.equal(possible.automatic_preview.rule_id,"normal");
 assert.equal(possible.automatic_preview.target_name,"Prophecy");
 const ambiguous=byId.get("20002");
 assert.equal(ambiguous.review,"unknown_difficulty");
 assert.equal(ambiguous.match_status,"lowest_difficulty");
 assert.equal(ambiguous.automatic_preview.rule_id,"normal");
 assert.equal(byId.get("20003").match_status,"lowest_difficulty");
 assert.equal(byId.get("20003").automatic_preview.rule_id,"normal");
 assert.equal(byId.get("20004").match_status,"possible");
 assert.equal(byId.get("20004").candidates[0].target_name,null);
 assert.equal(byId.get("20005").match_status,"lowest_difficulty");
 assert.equal(byId.get("20005").automatic_preview.rule_id,"normal");
 assert.equal(byId.get("20007").match_status,"unmapped");
 assert.deepEqual(byId.get("20007").candidates,[]);
 assert.equal(byId.get("20006").match_status,"mapped_tier");
 assert.equal(byId.get("20006").review,"history_only");
 assert.equal(byId.get("20006").rule_id,null);
 assert.equal(byId.get("20006").automatic_preview.rule_id,"master");
 assert.equal(byId.get("20008").review,"eligible_preview");
 assert.equal(preview.payoutsEnabled,false);
 const newer=Array.from({length:31},(_,i)=>({...evidence,instance:String(30000+i),period:new Date(Date.now()+10000+i).toISOString(),tier:0}));
 for(let i=0;i<newer.length;i+=20)await ingestTracker(env,newer.slice(i,i+20),[]);
 assert.ok(!(await trackerStatus(env)).recent.some(r=>r.instance==="20000"));
 const lookup=await trackerStatus(env,"20000");
 assert.equal(lookup.recent.length,1);
 assert.equal(lookup.recent[0].match_status,"lowest_difficulty");
 assert.equal(lookup.recent[0].review,"history_only");
 assert.deepEqual((await trackerStatus(env,"99999")).recent,[]);
 sql.close();access.close();
});

test("saved rewards for a draft or new activity signature appear without claiming eligibility",async()=>{
 const {env,sql,access}=fixture();
 const a=(await eligibleTrackerAccounts(env)).find(a=>a.membership_type===3);
 await ensureRules(env.DB);
 sql.exec(`INSERT INTO d2_grouped_reward_rules VALUES
 ('draft','Prophecy','Standard','dungeon','proph',1.5,2,1,'today'),
 ('other','Prophecy','Master','dungeon','proph',3,4,1,'today'),
 ('target','Different activity','Contest','dungeon','proph',4,5,0,'today'),
 ('generic','Dungeon','Standard','dungeon',NULL,2,2,1,'today'),
 ('unrelated','Pit of Heresy','Standard','dungeon',NULL,2,1,1,'today');
 INSERT INTO d2_grouped_reward_signatures VALUES ('123','456',82,3,'other');`);
 const evidence={membership:a.membership,version:a.version,instance:"40000",character:"55555",period:new Date(Date.now()+1000).toISOString(),
 completed:true,fresh:true,reference_hash:"987",director_hash:"654",mode:82,tier:null,display_mode:82,outcome:null,name_hash:"987",activity_name:"  Prophecy  "};
 const reports=[evidence,{...evidence,instance:"40001",tier:1},{...evidence,instance:"40002",activity_name:"Dungeon"},
 {...evidence,instance:"40003",activity_name:"Unconnected dungeon"}, {...evidence,instance:"40004",reference_hash:"123",director_hash:"456",name_hash:"123",activity_name:"Prophecy",tier:3}];
 assert.ok(reports.every(parseEvidence));
 assert.equal((await ingestTracker(env,reports,[])).accepted.length,5);
 const preview=await trackerStatus(env);
 const byId=new Map(preview.recent.map(r=>[r.instance,r]));
 const fallback=byId.get("40000");
 assert.equal(fallback.rule_id,null);
 assert.equal(fallback.match_status,"lowest_difficulty");
 assert.equal(fallback.review,"unknown_difficulty");
 assert.deepEqual(fallback.candidates,[]);
 const draft=fallback.automatic_preview;
 assert.equal(draft.rule_id,"draft");
 assert.equal(draft.signature_count,0);
 assert.equal(draft.multiplier,1.5);
 assert.equal(draft.rolls,2);
 assert.equal(draft.requires_fresh,1);
 const unmapped=byId.get("40001");
 assert.equal(unmapped.match_status,"group_tier_unmapped");
 assert.equal(unmapped.review,"unmapped");
 assert.equal(unmapped.automatic_preview,null);
 assert.deepEqual(byId.get("40002").saved_settings,[]);
 assert.deepEqual(byId.get("40003").saved_settings,[]);
 assert.equal(byId.get("40004").match_status,"exact");
 assert.equal(byId.get("40004").review,"eligible_preview");
 assert.deepEqual(byId.get("40004").saved_settings,[]);
 assert.equal(preview.payoutsEnabled,false);
 const lookup=await trackerStatus(env,"40000");
 assert.equal(lookup.recent[0].automatic_preview.multiplier,1.5);
 sql.close();access.close();
});

test("owner-only missing-tier PGCR preview link uses exact identifiers and never becomes eligibility",async()=>{
 const hook=registerHooks({resolve(specifier,context,next){
  if(specifier==="./game/external-tracker"&&context.parentURL?.includes("/worker/tracker.routes"))return next(specifier+".ts",context);
  return next(specifier,context);
 }});
 const {registerTrackerOwnerRoutes}=await import("../src/worker/tracker.routes.ts");
 hook.deregister();
 const {Hono}=await import("hono");
 const {env,sql,access}=fixture();
 const a=(await eligibleTrackerAccounts(env)).find(a=>a.membership_type===3);
 await ensureRules(env.DB);
 const rule="a1234567-0000-4000-8000-000000000001",other="a1234567-0000-4000-8000-000000000002";
 sql.prepare("INSERT INTO d2_grouped_reward_rules VALUES(?,?,?,?,?,?,?,?,?)").run(rule,"Prophecy","Standard","dungeon","proph",1.5,2,1,"today");
 sql.prepare("INSERT INTO d2_grouped_reward_rules VALUES(?,?,?,?,?,?,?,?,?)").run(other,"Prophecy","Master","dungeon","proph",2,3,1,"today");
 const e={membership:a.membership,version:a.version,instance:"17316495550",character:"55555",period:"2025-01-01T00:00:00.000Z",
 completed:true,fresh:true,reference_hash:"1077850348",director_hash:"1077850348",mode:82,tier:null,display_mode:82,outcome:null,name_hash:"1077850348",activity_name:"Unrecognized launch definition"};
 const reports=[e,{...e,instance:"17316467352",period:new Date(Date.now()+1000).toISOString()},
  {...e,instance:"17316453256",tier:2},{...e,instance:"17316495551",mode:4},
  {...e,instance:"17316495552",director_hash:"123"},{...e,instance:"17316495553",reference_hash:"0",director_hash:"0",name_hash:null,activity_name:null}];
 assert.ok(reports.every(parseEvidence));
 assert.equal((await ingestTracker(env,reports,[])).accepted.length,reports.length);
 const app=new Hono();registerTrackerOwnerRoutes(app,r=>r.headers.get("X-Test-Owner")==="yes");
 const url="https://beta.discordiny.com/api/dev/destiny-tracker/";
 const body={action:"link",membership:e.membership,instance:e.instance,ruleId:rule};
 const request=(data,bindings=env,owner=true)=>app.request(url+"preview-link",{method:"POST",headers:{"Content-Type":"application/json",...(owner?{"X-Test-Owner":"yes"}:{Authorization:"Bearer "+env.DESTINY_TRACKER_TOKEN})},body:JSON.stringify(data)},bindings);
 assert.equal((await request(body,env,false)).status,403);
 assert.equal((await request(body,{...env,DISCORDINY_ENV:"production"})).status,403);
 assert.equal((await request({...body,instance:"99999"})).status,404);
 assert.equal((await request({...body,instance:"17316495553"})).status,409);
 assert.equal((await request({...body,instance:"17316453256"})).status,409);
 assert.equal((await request({...body,ruleId:"00000000-0000-4000-8000-000000000000"})).status,409);
 assert.equal((await request(body)).status,200);
 assert.equal((await request(body)).status,200);
 assert.equal((await request({...body,ruleId:other})).status,409);
 assert.equal((await request({...body,action:"unlink",ruleId:other})).status,409);
 assert.equal((await app.request(url+"status",{},env)).status,403);
 assert.equal((await app.request(url+"status?instance=invalid",{headers:{"X-Test-Owner":"yes"}},env)).status,400);
 const response=await app.request(url+"status",{headers:{"X-Test-Owner":"yes"}},env);
 assert.equal(response.status,200);
 assert.equal(response.headers.get("Cache-Control"),"no-store");
 const preview=await response.json();
 assert.equal(preview.previewLinksEnabled,true);
 assert.equal(preview.previewRules.length,2);
 const byId=new Map(preview.recent.map(r=>[r.instance,r]));
 assert.equal(byId.get(e.instance).manual_preview.rule_id,rule);
 assert.equal(byId.get(e.instance).manual_preview.rolls,2);
 assert.equal(byId.get(e.instance).review,"history_only");
 const recent=byId.get("17316467352");
 assert.equal(recent.manual_preview.rule_id,rule);
 assert.equal(recent.review,"unknown_difficulty");
 assert.equal(recent.rule_id,null);
 for(const id of ["17316453256","17316495551","17316495552","17316495553"])assert.equal(byId.get(id).manual_preview,null);
 assert.equal(preview.payoutsEnabled,false);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_grouped_reward_signatures").get().n,0);
 assert.equal((await request({...body,action:"unlink"})).status,200);
 assert.equal((await trackerStatus(env,e.instance)).recent[0].manual_preview,null);
 assert.equal((await request(body)).status,200);
 sql.prepare("UPDATE d2_grouped_reward_rules SET multiplier=? WHERE id=?").run(4,rule);
 assert.equal((await trackerStatus(env,e.instance)).recent[0].manual_preview.multiplier,4);
 sql.prepare("DELETE FROM d2_grouped_reward_rules WHERE id=?").run(rule);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_external_tracker_preview_links").get().n,0);
 assert.equal((await trackerStatus(env,e.instance)).recent[0].manual_preview,null);
 sql.close();access.close();
});

test("an explicit Manifest difficulty selects only the corresponding saved reward rule without a PGCR tier",async()=>{
 const {env,sql,access}=fixture();
 const a=(await eligibleTrackerAccounts(env)).find(a=>a.membership_type===3);
 await ensureRules(env.DB);
 const std="a1234567-0000-4000-8000-000000000003",master="a1234567-0000-4000-8000-000000000004";
 sql.prepare("INSERT INTO d2_grouped_reward_rules VALUES(?,?,?,?,?,?,?,?,?)").run(std,"Grasp of Avarice","Standard","dungeon","grasp",1,2,1,"today");
 sql.prepare("INSERT INTO d2_grouped_reward_rules VALUES(?,?,?,?,?,?,?,?,?)").run(master,"Grasp of Avarice","Master","dungeon","grasp",3,5,1,"today");
 sql.exec(`INSERT INTO d2_grouped_reward_signatures VALUES('111','222',82,2,'${std}'),('111','222',82,3,'${master}')`);
 const evidence={membership:a.membership,version:a.version,instance:"17314574028",character:"55555",period:"2025-01-01T00:00:00.000Z",
 completed:true,fresh:true,reference_hash:"111",director_hash:"222",mode:82,tier:null,display_mode:82,outcome:null,name_hash:"111",activity_name:"Grasp of Avarice: Standard"};
 const reports=[evidence,
  {...evidence,instance:"50001",activity_name:"Grasp of Avarice: Master",period:new Date(Date.now()+1000).toISOString()},
  {...evidence,instance:"50002",activity_name:"Grasp of Avarice"},
  {...evidence,instance:"50003",activity_name:"Grasp of Avarice (Normal)"},
  {...evidence,instance:"50004",activity_name:"Grasp of Avarice: Expert"},
  {...evidence,instance:"50005",reference_hash:"999",director_hash:"888",name_hash:"999"},
  {...evidence,instance:"50006",activity_name:"Grasp of Avarice: Master",tier:2,period:new Date(Date.now()+1000).toISOString()},
  {...evidence,instance:"50007",activity_name:"Grasp of Avarice: Standard",tier:2},
  {...evidence,instance:"50008",activity_name:"Grasp of Avarice: Master",tier:99}
 ];
 assert.ok(reports.every(parseEvidence));
 assert.equal((await ingestTracker(env,reports,[])).accepted.length,reports.length);
 const {updateTrackerPreviewLink}=await import("../src/worker/game/external-tracker.ts");
 const manual={action:"link",membership:evidence.membership,instance:"50002",ruleId:master};
 assert.equal((await updateTrackerPreviewLink(env,manual)).status,200);
 assert.equal((await updateTrackerPreviewLink(env,{...manual,instance:evidence.instance})).status,409);
 const {recent,payoutsEnabled}=await trackerStatus(env);
 const byId=new Map(recent.map(r=>[r.instance,r]));
 const standard=byId.get(evidence.instance);
 assert.equal(standard.detected_difficulty,"Standard");
 assert.equal(standard.match_status,"named_difficulty");
 assert.equal(standard.automatic_preview.rule_id,std);
 assert.equal(standard.automatic_preview.rolls,2);
 assert.equal(standard.review,"history_only");
 assert.equal(standard.manual_preview,null);
 assert.equal(standard.ignored_manual_preview.rule_id,master);
 assert.deepEqual(standard.candidates,[]);
 assert.deepEqual(standard.saved_settings,[]);
 const hard=byId.get("50001");
 assert.equal(hard.automatic_preview.rule_id,master);
 assert.equal(hard.automatic_preview.multiplier,3);
 assert.equal(hard.review,"unknown_difficulty");
 assert.equal(hard.rule_id,null);
 assert.equal(byId.get("50002").manual_preview,null);
 assert.equal(byId.get("50002").automatic_preview.rule_id,std);
 assert.equal(byId.get("50002").match_status,"lowest_difficulty");
 assert.equal(byId.get("50002").detected_difficulty,null);
 assert.equal(byId.get("50003").automatic_preview.rule_id,std);
 assert.equal(byId.get("50004").match_status,"difficulty_unmapped");
 assert.equal(byId.get("50004").automatic_preview,null);
 assert.equal(byId.get("50004").manual_preview,null);
 assert.equal(byId.get("50005").automatic_preview.rule_id,std);
 assert.equal(byId.get("50006").match_status,"difficulty_conflict");
 assert.equal(byId.get("50006").review,"difficulty_conflict");
 assert.equal(byId.get("50007").match_status,"exact");
 assert.equal(byId.get("50007").rule_id,std);
 assert.equal(byId.get("50008").automatic_preview.rule_id,master);
 assert.equal(byId.get("50008").rule_id,null);
 assert.equal(payoutsEnabled,false);
 // Two configured rules for the same discovered difficulty require review,
 // rather than choosing an arbitrary one.
 sql.exec("INSERT INTO d2_grouped_reward_rules VALUES('duplicate','Grasp of Avarice','Standard','dungeon',NULL,2,2,1,'today')");
 const ambiguous=(await trackerStatus(env,evidence.instance)).recent[0];
 assert.equal(ambiguous.match_status,"difficulty_ambiguous");
 assert.equal(ambiguous.automatic_preview,null);
 assert.equal(ambiguous.difficulty_options.length,2);
 assert.equal((await updateTrackerPreviewLink(env,{...manual,action:"unlink",instance:evidence.instance})).status,200);
 sql.close();access.close();
});

test("plain activity names use lowest configured label, Customize requires real difficulty evidence",async()=>{
 const {env,sql,access}=fixture();
 const a=(await eligibleTrackerAccounts(env)).find(a=>a.membership_type===3);
 await ensureRules(env.DB);
 const low="a1234567-0000-4000-8000-000000000005",high="a1234567-0000-4000-8000-000000000006";
 const advanced="a1234567-0000-4000-8000-000000000007",expert="a1234567-0000-4000-8000-000000000008";
 // An owner's low difficulty need not have the lowest reward multiplier.
 sql.prepare("INSERT INTO d2_grouped_reward_rules VALUES(?,?,?,?,?,?,?,?,?)").run(low,"Simulation: Safeguard","Normal","showdown",null,6,3,1,"today");
 sql.prepare("INSERT INTO d2_grouped_reward_rules VALUES(?,?,?,?,?,?,?,?,?)").run(high,"Simulation: Safeguard","Master","showdown",null,1,1,0,"today");
 sql.prepare("INSERT INTO d2_grouped_reward_rules VALUES(?,?,?,?,?,?,?,?,?)").run(advanced,"Encore","Advanced","crawl",null,2,1,0,"today");
 sql.prepare("INSERT INTO d2_grouped_reward_rules VALUES(?,?,?,?,?,?,?,?,?)").run(expert,"Encore","Expert","crawl",null,4,2,1,"today");
 sql.exec(`INSERT INTO d2_grouped_reward_signatures VALUES
 ('123','456',82,2,'${low}'),('123','456',82,3,'${high}'),
 ('321','654',3,7,'${advanced}'),('321','654',3,8,'${expert}')`);
 const e={membership:a.membership,version:a.version,instance:"60000",character:"55555",period:new Date(Date.now()+1000).toISOString(),
 completed:true,fresh:true,reference_hash:"987",director_hash:"654",mode:82,tier:null,display_mode:82,outcome:null,name_hash:"987",activity_name:"Simulation: Safeguard"};
 const portal={...e,mode:3,display_mode:3,reference_hash:"111",director_hash:"222",name_hash:"111",activity_name:"Encore: Customize"};
 const reports=[e,{...e,instance:"60001",tier:3},{...e,instance:"60002",activity_name:"Simulation: Safeguard: Master"},
  {...portal,instance:"60003"}, {...portal,instance:"60004",tier:8}, {...portal,instance:"60005",tier:7},
  {...portal,instance:"60006",tier:99}, {...portal,instance:"60007",activity_name:"Encore"},
  {...portal,instance:"60008",reference_hash:"321",director_hash:"654",name_hash:"321",tier:8},
  {...portal,instance:"60009",activity_name:"Encore: Expert"}];
 assert.ok(reports.every(parseEvidence));
 assert.equal((await ingestTracker(env,reports,[])).accepted.length,reports.length);
 const {updateTrackerPreviewLink}=await import("../src/worker/game/external-tracker.ts");
 assert.equal((await updateTrackerPreviewLink(env,{action:"link",membership:e.membership,instance:"60003",ruleId:advanced})).status,409);
 // A pre-existing manual association must not override Customize/default policy.
 sql.prepare("INSERT INTO d2_external_tracker_preview_links VALUES(?,?,?,?,?,?)").run(e.reference_hash,e.director_hash,e.mode,high,e.instance,"today");
 sql.prepare("INSERT INTO d2_external_tracker_preview_links VALUES(?,?,?,?,?,?)").run(portal.reference_hash,portal.director_hash,portal.mode,advanced,"60003","today");
 const preview=await trackerStatus(env);
 const byId=new Map(preview.recent.map(r=>[r.instance,r]));
 assert.equal(byId.get("60000").match_status,"lowest_difficulty");
 assert.equal(byId.get("60000").automatic_preview.rule_id,low);
 assert.equal(byId.get("60000").automatic_preview.multiplier,6);
 assert.equal(byId.get("60000").ignored_manual_preview.rule_id,high);
 assert.equal(byId.get("60000").manual_preview,null);
 assert.equal(byId.get("60001").match_status,"group_tier");
 assert.equal(byId.get("60001").automatic_preview.rule_id,high);
 assert.equal(byId.get("60002").automatic_preview.rule_id,high);
 assert.equal(byId.get("60003").match_status,"customize_unknown");
 assert.equal(byId.get("60003").automatic_preview,null);
 assert.equal(byId.get("60003").manual_preview,null);
 assert.equal(byId.get("60003").ignored_manual_preview.rule_id,advanced);
 assert.equal(byId.get("60004").automatic_preview.rule_id,expert);
 assert.equal(byId.get("60004").match_status,"mapped_tier");
 assert.equal(byId.get("60004").review,"eligible_preview");
 assert.equal(byId.get("60005").automatic_preview.rule_id,advanced);
 assert.equal(byId.get("60006").match_status,"group_tier_unmapped");
 assert.equal(byId.get("60006").automatic_preview,null);
 assert.equal(byId.get("60007").automatic_preview.rule_id,advanced);
 assert.equal(byId.get("60008").match_status,"exact");
 assert.equal(byId.get("60008").rule_id,expert);
 assert.equal(byId.get("60009").automatic_preview.rule_id,expert);
 assert.equal(preview.payoutsEnabled,false);
 // Distinct groups, or custom/duplicate lowest labels, must not be resolved arbitrarily.
 sql.exec("INSERT INTO d2_grouped_reward_rules VALUES('duplicate','Simulation: Safeguard','Normal','showdown',NULL,2,1,1,'today')");
 assert.equal((await trackerStatus(env,e.instance)).recent[0].match_status,"default_ambiguous");
 sql.exec("DELETE FROM d2_grouped_reward_rules WHERE id='duplicate'");
 sql.exec("INSERT INTO d2_grouped_reward_rules VALUES('othergroup','Simulation: Safeguard','Normal','raid','garden',2,1,1,'today')");
 assert.equal((await trackerStatus(env,e.instance)).recent[0].match_status,"default_ambiguous");
 sql.close();access.close();
});

test("owner can calibrate The Warrior Customize tier 9 to Master from actual tracker evidence",async()=>{
 const hook=registerHooks({resolve(specifier,context,next){
  if(specifier==="./game/external-tracker"&&context.parentURL?.includes("/worker/tracker.routes"))return next(specifier+".ts",context);
  return next(specifier,context);
 }});
 const {registerTrackerOwnerRoutes}=await import("../src/worker/tracker.routes.ts");
 hook.deregister();
 const {Hono}=await import("hono");
 const {readGroupedRules,saveGroupedRules,parseRule}=await import("../src/worker/game/destiny-rules.ts");
 const {env,sql,access}=fixture();
 const a=(await eligibleTrackerAccounts(env)).find(a=>a.membership_type===3);
 await ensureRules(env.DB);
 const master="a1234567-0000-4000-8000-000000000009",expert="a1234567-0000-4000-8000-000000000010",other="a1234567-0000-4000-8000-000000000011";
 for(const [id,name,difficulty,multiplier,rolls] of [[master,"The Warrior","Master",3,2],[expert,"The Warrior","Expert",2,1],[other,"Other Activity","Master",5,5]]){
  sql.prepare("INSERT INTO d2_grouped_reward_rules VALUES(?,?,?,?,?,?,?,?,?)").run(id,name,difficulty,"crawl",null,multiplier,rolls,1,"today");
 }
 const e={membership:a.membership,version:a.version,instance:"70000",character:"55555",period:new Date(Date.now()+1000).toISOString(),
 completed:true,fresh:true,reference_hash:"47604735",director_hash:"47604735",mode:3,tier:9,display_mode:3,outcome:null,name_hash:"47604735",activity_name:"The Warrior: Customize"};
 const reports=[e,
  {...e,instance:"70001"},{...e,instance:"70002",tier:8},{...e,instance:"70003",tier:null},
  {...e,instance:"70004",reference_hash:"777",director_hash:"777",name_hash:"777",activity_name:"Other Activity: Customize"},
  {...e,instance:"70005",reference_hash:"999",director_hash:"999",name_hash:"999"},
  {...e,instance:"70006",reference_hash:"888",director_hash:"888",name_hash:"888",activity_name:"New Activity: Customize"},
  {...e,instance:"70007",reference_hash:"444",director_hash:"444",name_hash:"444",tier:8,activity_name:"The Warrior: Expert"},
  {...e,instance:"70008",completed:false},
  {...e,instance:"70009",fresh:false}];
 assert.ok(reports.every(parseEvidence));
 assert.equal((await ingestTracker(env,reports,[])).accepted.length,reports.length);
 const app=new Hono();registerTrackerOwnerRoutes(app,r=>r.headers.get("X-Test-Owner")==="yes");
 const url="https://beta.discordiny.com/api/dev/destiny-tracker/";
 const body={membership:e.membership,instance:e.instance,ruleId:master};
 const request=(data,bindings=env,owner=true)=>app.request(url+"assign-signature",{method:"POST",headers:{"Content-Type":"application/json",...(owner?{"X-Test-Owner":"yes"}:{Authorization:"Bearer "+env.DESTINY_TRACKER_TOKEN})},body:JSON.stringify(data)},bindings);
 const initial=(await trackerStatus(env,e.instance)).recent[0];
 assert.equal(initial.match_status,"mapped_tier");
 assert.equal(initial.can_assign,true);
 assert.equal(initial.automatic_preview.rule_id,master);
 assert.equal(initial.detected_difficulty,"Master");
 assert.equal(initial.difficulty_source,"tier");
 assert.equal(initial.activity_group_name,"The Warrior");
 assert.deepEqual(new Set(initial.assignment_options.map(r=>r.rule_id)),new Set([master]));
 assert.equal((await request(body,env,false)).status,403);
 assert.equal((await request(body,{...env,DISCORDINY_ENV:"production"})).status,403);
 assert.equal((await request({...body,instance:"99999"})).status,404);
 assert.equal((await request({...body,instance:"70003"})).status,409);
 assert.equal((await request({...body,ruleId:other})).status,409);
 assert.equal((await request({...body,instance:"70007"})).status,409);
 assert.equal((await request(body)).status,200);
 assert.equal((await request(body)).status,200);
 assert.equal((await request({...body,ruleId:expert})).status,409);
 const {recent,payoutsEnabled}=await trackerStatus(env);
 const byId=new Map(recent.map(r=>[r.instance,r]));
 assert.equal(byId.get("70000").match_status,"exact");
 assert.equal(byId.get("70000").owner_observed,1);
 assert.equal(byId.get("70000").rule_id,master);
 assert.equal(byId.get("70000").difficulty,"Master");
 assert.equal(byId.get("70000").review,"eligible_preview");
 assert.equal(byId.get("70001").rule_id,master);
 assert.equal(byId.get("70002").match_status,"mapped_tier");
 assert.equal(byId.get("70002").automatic_preview.rule_id,expert);
 assert.equal(byId.get("70004").automatic_preview.rule_id,other);
 assert.equal(byId.get("70006").match_status,"difficulty_unmapped");
 assert.equal(byId.get("70006").detected_difficulty,"Master");
 assert.equal(byId.get("70003").match_status,"customize_unknown");
 assert.equal(byId.get("70004").match_status,"mapped_tier");
 assert.equal(byId.get("70005").match_status,"mapped_tier");
 assert.equal(byId.get("70005").automatic_preview.rule_id,master);
 assert.equal(byId.get("70008").review,"incomplete");
 assert.equal(byId.get("70009").review,"checkpoint");
 assert.equal(payoutsEnabled,false);
 const observation=sql.prepare("SELECT * FROM d2_grouped_reward_tracker_observations").get();
 assert.equal(observation.source_instance,"70000");
 assert.equal(observation.tier,9);
 assert.equal(observation.reference_hash,"47604735");
 const config=await readGroupedRules(env.DB);
 const rule=config.rules.find(r=>r.id===master);
 assert.deepEqual(rule.signatures,[{reference_hash:"47604735",director_hash:"47604735",mode:3,tier:9}]);
 // Editing saved reward settings retains the owner-observed signature even
 // when the global scanner never detected it.
 await saveGroupedRules(env.DB,[{...rule,multiplier:4}]);
 assert.equal((await trackerStatus(env,e.instance)).recent[0].multiplier,4);
 // The tracking panel can also seed a brand-new activity with actual
 // evidence. Inventing an unobserved tier is rejected.
 const seeded=parseRule({id:null,name:"New Activity",difficulty:"Master",category:"crawl",activityId:null,multiplier:2,rolls:2,fresh:true,signatures:[{reference_hash:"888",director_hash:"888",mode:3,tier:9}]});
 assert.ok(seeded);
 await saveGroupedRules(env.DB,[seeded]);
 const created=(await trackerStatus(env,"70006")).recent[0];
 assert.equal(created.rule_id,seeded.id);
 assert.equal(created.owner_observed,1);
 await assert.rejects(saveGroupedRules(env.DB,[{...seeded,signatures:[{...seeded.signatures[0],tier:10}]}]),/Unverified/);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_grouped_reward_tracker_observations").get().n,2);
 sql.close();access.close();
});

test("all six mapped tiers select only the correct group's saved rewards without assigning signatures",async()=>{
 const {env,sql,access}=fixture();
 const a=(await eligibleTrackerAccounts(env)).find(a=>a.membership_type===3);
 await ensureRules(env.DB);
 const labels=["Standard","Advanced","Expert","Master","Grandmaster","Ultimate"];
 const insert=sql.prepare("INSERT INTO d2_grouped_reward_rules VALUES(?,?,?,?,?,?,?,?,?)");
 for(const [i,label] of labels.entries()){
  insert.run("mapped"+i,"The Warrior",label,"crawl",null,i+1,i+1,1,"today");
  insert.run("other"+i,"Another Activity",label,"crawl",null,10,10,1,"today");
 }
 insert.run("legacy-normal","The Warrior","Normal","crawl",null,7,7,1,"today");
 insert.run("only-normal","Simulation: Safeguard","Normal","showdown",null,2,2,1,"today");
 const base={membership:a.membership,version:a.version,character:"55555",period:new Date(Date.now()+1000).toISOString(),
  completed:true,fresh:true,reference_hash:"47604735",director_hash:"47604735",mode:3,display_mode:3,outcome:null,name_hash:"47604735",activity_name:"The Warrior: Customize"};
 const reports=labels.map((_,i)=>({...base,instance:String(80000+i),tier:i+6,
  activity_name:i===0?"The Warrior":i===3?"The Warrior: Expert":base.activity_name}));
 reports.push({...base,instance:"80006",tier:6,activity_name:"Simulation: Safeguard",reference_hash:"999",director_hash:"999",name_hash:"999"});
 reports.push({...base,instance:"80007",tier:11,activity_name:"Unconfigured Activity",reference_hash:"888",director_hash:"888",name_hash:"888"});
 reports.push({...base,instance:"80008",tier:9,reference_hash:"777",director_hash:"777",name_hash:"777",activity_name:"The Warrior: Customize"});
 assert.ok(reports.every(parseEvidence));
 assert.equal((await ingestTracker(env,reports,[])).accepted.length,reports.length);
 const {recent,payoutsEnabled}=await trackerStatus(env);
 const byId=new Map(recent.map(r=>[r.instance,r]));
 for(const [i,label] of labels.entries()){
  const row=byId.get(String(80000+i));
  assert.equal(row.match_status,"mapped_tier");
  assert.equal(row.detected_difficulty,label);
  assert.equal(row.difficulty_source,"tier");
  assert.equal(row.automatic_preview.rule_id,"mapped"+i);
  assert.equal(row.automatic_preview.multiplier,i+1);
  assert.equal(row.rule_id,null);
  assert.equal(row.review,"eligible_preview");
  assert.equal(row.mapped_basis,"mapped_tier_manifest");
  assert.deepEqual(row.assignment_options.map(r=>r.rule_id),["mapped"+i]);
 }
 assert.equal(byId.get("80006").automatic_preview.rule_id,"only-normal");
 assert.equal(byId.get("80006").detected_difficulty,"Standard");
 assert.equal(byId.get("80007").match_status,"difficulty_unmapped");
 assert.equal(byId.get("80007").automatic_preview,null);
 assert.equal(payoutsEnabled,false);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_grouped_reward_signatures").get().n,0);
 // A previously saved incorrect assignment does not become an eligible preview.
 sql.exec("INSERT INTO d2_grouped_reward_signatures VALUES('777','777',3,9,'mapped2')");
 const conflict=(await trackerStatus(env,"80008")).recent[0];
 assert.equal(conflict.match_status,"difficulty_conflict");
 assert.equal(conflict.detected_difficulty,"Master");
 assert.equal(conflict.review,"difficulty_conflict");
 assert.equal(conflict.automatic_preview,null);
 const {readGroupedRules,saveGroupedRules}=await import("../src/worker/game/destiny-rules.ts");
 const wrong=(await readGroupedRules(env.DB)).rules.find(r=>r.id==="mapped2");
 await assert.rejects(saveGroupedRules(env.DB,[wrong]),/tier 9 is Master/);
 assert.equal(sql.prepare("SELECT rule_id FROM d2_grouped_reward_signatures").get().rule_id,"mapped2");
 sql.close();access.close();
});

test("Solo, Fireteam and Arena Ops can save and preview difficulty rewards from stored PGCRs",async()=>{
 const {env,sql,access}=fixture();
 const a=(await eligibleTrackerAccounts(env)).find(a=>a.membership_type===3);
 const {parseRule,saveGroupedRules,readGroupedRules}=await import("../src/worker/game/destiny-rules.ts");
 const examples=[
  {category:"solo_ops",activityId:"solo_ops_k1_logistics",name:"K1 Logistics",tier:6,difficulty:"Standard",mode:3,multiplier:2,rolls:1},
  {category:"fireteam_ops",activityId:"fireteam_ops_the_lightblade",name:"The Lightblade",tier:9,difficulty:"Master",mode:3,multiplier:3,rolls:2},
  {category:"arena_ops",activityId:"arena_ops_ketchcrash",name:"Ketchcrash",tier:11,difficulty:"Ultimate",mode:0,multiplier:4,rolls:3},
 ];
 const samples=examples.flatMap((e,i)=>{
  const hash=String(1000+i);
  const base={membership:a.membership,version:a.version,character:"55555",period:new Date(Date.now()+1000).toISOString(),
    completed:true,fresh:true,reference_hash:hash,director_hash:hash,name_hash:hash,activity_name:e.name+": Customize",mode:e.mode,display_mode:e.mode,tier:e.tier,outcome:null};
  return [{...base,instance:String(81000+i)},{...base,instance:String(81010+i),reference_hash:String(2000+i),director_hash:String(2000+i),name_hash:String(2000+i)}];
 });
 assert.ok(samples.every(parseEvidence));
 assert.equal((await ingestTracker(env,samples,[])).accepted.length,samples.length);
 for(const [i,e] of examples.entries()){
  const {tier,mode,...rule}=e,hash=String(1000+i);
  const signature={reference_hash:hash,director_hash:hash,mode,tier};
  const parsed=parseRule({...rule,id:null,fresh:false,signatures:[signature]});
  assert.ok(parsed);
  assert.ok(parseRule({...rule,id:null,activityId:null,fresh:false,signatures:[]}));
  assert.equal(parseRule({...rule,id:null,category:"raid",fresh:false,signatures:[signature]}),null);
  await saveGroupedRules(env.DB,[parsed]);
 }
 const config=await readGroupedRules(env.DB);
 assert.equal(config.rules.length,3);
 assert.equal(config.payoutsEnabled,false);
 const {recent,payoutsEnabled}=await trackerStatus(env);
 assert.equal(payoutsEnabled,false);
 for(const [i,e] of examples.entries()){
  const exact=recent.find(r=>r.instance===String(81000+i));
  const other=recent.find(r=>r.instance===String(81010+i));
  assert.equal(exact.match_status,"exact");
  assert.equal(exact.review,"eligible_preview");
  assert.equal(exact.category,e.category);
  assert.equal(exact.target_name,e.name);
  assert.equal(exact.detected_difficulty,e.difficulty);
  assert.equal(exact.multiplier,e.multiplier);
  assert.equal(exact.rolls,e.rolls);
  assert.equal(other.match_status,"mapped_tier");
  assert.equal(other.automatic_preview.category,e.category);
  assert.equal(other.automatic_preview.target_name,e.name);
  assert.equal(other.automatic_preview.multiplier,e.multiplier);
  assert.equal(other.review,"eligible_preview");
 }
 sql.close();access.close();
});

test("tracker connectivity uses aggregate server timestamps and cannot change payout or account state",async()=>{
 const {env,sql,access}=fixture();
 assert.deepEqual(await readTrackerContact(env.DB),{lastContact:null});
 await recordTrackerContact(env.DB,1000);
 await recordTrackerContact(env.DB,500);
 assert.deepEqual(await readTrackerContact(env.DB),{lastContact:1000});
 assert.equal(await trackerHeartbeat({...env,DISCORDINY_ENV:"production"}),false);
 assert.equal(await trackerHeartbeat(env),true);
 assert.ok((await readTrackerContact(env.DB)).lastContact>=1000);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='d2_external_tracker_evidence'").get().n,0);
 access.exec("UPDATE beta_settings SET enabled=0");
 const previous=await readTrackerContact(env.DB);
 assert.equal(await trackerHeartbeat(env),false);
 assert.deepEqual(await readTrackerContact(env.DB),previous);
 sql.close();access.close();
});

test("catalogue reads once per database revision, including different binding wrappers and owner edits",async()=>{
 const {env,sql,access}=fixture();
 await ensureRules(env.DB);
 sql.exec("INSERT INTO d2_grouped_reward_rules VALUES('rule','Garden','Master','raid','garden',2,2,1,'today')");
 sql.exec("INSERT INTO d2_grouped_reward_signatures VALUES('123','456',4,9,'rule')");
 const first=await readRuleCatalogue(env.DB);
 assert.equal(first.rules[0].signature_count,1);
 let fullReads=0;
 const wrapper=adapter(sql),prepare=wrapper.prepare;
 wrapper.prepare=function(query){if(query.includes("FROM d2_grouped_reward_rules ORDER BY")||query==="SELECT reference_hash,director_hash,mode,tier,rule_id FROM d2_grouped_reward_signatures")fullReads++;return prepare.call(this,query);};
 for(let i=0;i<20;i++)assert.equal(await readRuleCatalogue(wrapper),first);
 assert.equal(fullReads,0);
 sql.exec("UPDATE d2_grouped_reward_rules SET multiplier=7 WHERE id='rule'");
 const second=await readRuleCatalogue(wrapper);
 assert.equal(second.rules[0].multiplier,7);
 assert.notEqual(second,first);assert.equal(fullReads,2);
 sql.exec("DELETE FROM d2_grouped_reward_signatures WHERE rule_id='rule'");
 const third=await readRuleCatalogue(wrapper);
 assert.equal(third.rules[0].signature_count,0);
 assert.equal(third.byReference.size,0);
 assert.equal(fullReads,4);
 const other=fixture();await ensureRules(other.env.DB);
 assert.equal((await readRuleCatalogue(other.env.DB)).rules.length,0);
 sql.close();access.close();other.sql.close();other.access.close();
});
