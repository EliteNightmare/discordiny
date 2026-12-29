import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {Hono} from "hono";
import {readLiveOrbit,mutateLiveOrbit,readOrbitProfileProgress} from "../src/worker/game/orbit-exploration.ts";
import {registerOrbitExplorationRoutes} from "../src/worker/orbit-exploration.routes.ts";
import {totalXpForLevel} from "../src/worker/game/level.ts";
import {crateTotal,emptyOrbitStock,orbitUnlocks,stockTotal} from "../src/shared/orbit-concept.ts";

const user=7,now=200000;
function fixture(){
  const sql=new DatabaseSync(":memory:");
  sql.exec(`
    CREATE TABLE player_profiles(user_id INTEGER PRIMARY KEY,level INTEGER,exp INTEGER,power INTEGER,zone TEXT,updated_at TEXT);
    CREATE TABLE player_cooldowns(user_id INTEGER,activity TEXT,timestamp INTEGER,PRIMARY KEY(user_id,activity));
    CREATE TABLE player_currencies(user_id INTEGER,currency_name TEXT,amount INTEGER,PRIMARY KEY(user_id,currency_name));
    CREATE TABLE player_upgrade_materials(user_id INTEGER,material_name TEXT,amount INTEGER,PRIMARY KEY(user_id,material_name));
    CREATE TABLE player_weapons(user_id INTEGER,weapon_name TEXT,masterwork INTEGER,PRIMARY KEY(user_id,weapon_name));
    CREATE TABLE weapons(name TEXT PRIMARY KEY,source TEXT,rarity TEXT);
    CREATE TABLE global_activity_feed(user_id INTEGER,activity_name TEXT,activity_type TEXT,result TEXT,weapon_name TEXT,weapon_adept INTEGER);
    CREATE TABLE d2_patrol_credit_totals(user_id INTEGER,destination TEXT,seconds INTEGER,cycles INTEGER,reports INTEGER,PRIMARY KEY(user_id,destination));
    INSERT INTO player_profiles VALUES(7,0,${totalXpForLevel(100)},0,'Cosmodrome',NULL),(8,0,${totalXpForLevel(2)},0,'EDZ',NULL);
    INSERT INTO player_currencies VALUES(7,'Weapon Token',100),(8,'Weapon Token',1);
    INSERT INTO player_cooldowns VALUES(7,'explore',${now-43200});
    INSERT INTO weapons VALUES('Inner Test','cosmodrome','legendary'),('Other Inner','edz','legendary'),('Central Test','nessus','legendary'),('Forbidden Event','plaguelands','legendary');
  `);
  const db={
    prepare(query){let args=[];return{
      bind(...v){args=v;return this;},
      async first(){return sql.prepare(query).get(...args)??null;},
      async all(){return {results:sql.prepare(query).all(...args)};},
      run(){if(query.trimStart().startsWith("SELECT"))return {results:sql.prepare(query).all(...args),meta:{changes:0}};return {meta:{changes:Number(sql.prepare(query).run(...args).changes)}};},
    };},
    async batch(writes){sql.exec("BEGIN");try{const results=writes.map(w=>w.run());sql.exec("COMMIT");return results;}catch(e){sql.exec("ROLLBACK");throw e;}},
  };
  const balance=(name="Weapon Token",id=user)=>sql.prepare("SELECT amount FROM player_currencies WHERE user_id=? AND currency_name=?").get(id,name)?.amount??0;
  const stored=()=>sql.prepare("SELECT * FROM orbit_exploration_v1 WHERE user_id=?").get(user);
  const patrol=(source="cosmodrome",seconds=600,cycles=5,id=user)=>sql.prepare("INSERT INTO d2_patrol_credit_totals VALUES(?,?,?,?,1) ON CONFLICT(user_id,destination) DO UPDATE SET seconds=excluded.seconds,cycles=excluded.cycles").run(id,source,seconds,cycles);
  const act=(action,version,params={},time=now,id=user)=>mutateLiveOrbit(db,id,action,{version,...params},time);
  return {db,sql,balance,stored,patrol,act};
}
test("live API requires an eligible Beta account, ignores supplied user IDs and removes the owner prototype",async()=>{
  const {db,sql}=fixture(),app=new Hono();
  registerOrbitExplorationRoutes(app,req=>req.headers.get("X-Test-Beta")?user:null);
  const request=(path,env="beta",auth=true,method="GET",body)=>app.request("https://beta.discordiny.com"+path,{method,headers:auth?{"X-Test-Beta":"1","Content-Type":"application/json"}:{},...(body?{body:JSON.stringify(body)}:{})},{DB:db,DISCORDINY_ENV:env});
  assert.equal((await request("/api/game/orbits","production")).status,404);
  assert.equal((await request("/api/game/orbits","beta",false)).status,401);
  assert.equal((await request("/api/game/orbits/claim","beta",false,"POST",{version:0})).status,401);
  assert.equal((await request("/api/dev/orbit-concept")).status,404);
  const response=await request("/api/game/orbits");assert.equal(response.status,200);assert.match(response.headers.get("cache-control"),/no-store/);
  const snapshot=await response.json();assert.equal(snapshot.data.level,100);assert.equal(snapshot.state.seed,0);
  assert.equal(snapshot.data.weapons.length,0);assert.equal(snapshot.version,0);
  assert.equal((await request("/api/game/orbits/unlock","beta",true,"POST",{version:0,user:8,source:"cosmodrome",simulatedPatrolSeconds:{cosmodrome:600}})).status,409);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM orbit_exploration_v1 WHERE user_id=8").get().n,0);
  sql.close();
});
test("profile orbit progress is read-only, scoped to the player, and follows persisted sequential destination unlocks",async()=>{
  const {db,sql,patrol,act,stored}=fixture();
  const empty=await readOrbitProfileProgress(db,user,100);
  assert.deepEqual(empty,{currentOrbit:null,unlocked:0,total:9,orbits:[
    {id:"inner",name:"Inner Orbit",unlocked:0,total:3},
    {id:"central",name:"Central Orbit",unlocked:0,total:3},
    {id:"outer",name:"Outer Orbit",unlocked:0,total:3},
  ],nextDestination:"Cosmodrome"});
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='orbit_exploration_v1'").get().n,0);
  await readLiveOrbit(db,user,now);patrol();await act("unlock",0,{source:"cosmodrome"});
  const before=stored();
  const partial=await readOrbitProfileProgress(db,user,100);
  assert.equal(partial.currentOrbit,"inner");assert.equal(partial.unlocked,1);
  assert.equal(partial.orbits[0].unlocked,1);assert.equal(partial.nextDestination,"European Dead Zone");
  assert.deepEqual(stored(),before);
  assert.deepEqual(await readOrbitProfileProgress(db,8,2),empty);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM orbit_exploration_v1 WHERE user_id=8").get().n,0);
  const state=JSON.parse(before.state);state.completed=["cosmodrome","edz","moon","nessus"];
  sql.prepare("UPDATE orbit_exploration_v1 SET state=? WHERE user_id=?").run(JSON.stringify(state),user);
  const central=await readOrbitProfileProgress(db,user,100);
  assert.equal(central.currentOrbit,"central");assert.equal(central.unlocked,4);
  assert.deepEqual(central.orbits.map(orbit=>orbit.unlocked),[3,1,0]);
  state.completed.push("dreaming city","europa","neomuna","throne world","pale heart");
  sql.prepare("UPDATE orbit_exploration_v1 SET state=? WHERE user_id=?").run(JSON.stringify(state),user);
  const complete=await readOrbitProfileProgress(db,user,100);
  assert.equal(complete.currentOrbit,"outer");assert.equal(complete.unlocked,9);
  assert.equal(complete.nextDestination,null);
  assert.deepEqual(complete.orbits.map(orbit=>orbit.unlocked),[3,3,3]);
  sql.close();
});
test("migration preserves old cargo once, freezes it at cutoff, and new accounts accrue nothing before first unlock",async()=>{
  const {db,sql,balance,act}=fixture();
  const first=await readLiveOrbit(db,user,now);
  assert.equal(first.legacySeconds,43200);
  assert.equal(first.legacyZone,"Cosmodrome");
  const later=await readLiveOrbit(db,user,now+86400);
  assert.equal(later.legacySeconds,43200);assert.equal(later.state.elapsedSeconds,0);
  assert.equal(stockTotal(later.state.stock),0);
  assert.equal((await readLiveOrbit(db,8,now+86400)).legacySeconds,0);
  sql.exec("INSERT INTO player_cooldowns VALUES(9,'explore',"+(now+100)+")");
  assert.equal((await readLiveOrbit(db,9,now+1000)).legacySeconds,0);
  const both=await Promise.all([act("legacy-claim",0,{legacyConfirmed:true},now+86400),act("legacy-claim",0,{legacyConfirmed:true},now+86400)]);
  const success=both.find(r=>r.receipt);assert.ok(success);assert.equal(both.filter(r=>r.receipt).length,1);
  assert.equal(success.receipt.rewards.Glimmer,125000);assert.equal(success.receipt.rewards.XP,75000);assert.equal(balance(),103);
  assert.equal(success.snapshot.legacySeconds,0);
  assert.equal(balance("Glimmer"),125000);
  assert.equal((await act("legacy-claim",success.snapshot.version,{legacyConfirmed:true},now+86400)).status,409);
  sql.close();
});
test("EDZ cargo and pending old Dreaming City rewards stay separate, including stale clients",async()=>{
  const {db,sql,act,patrol,stored}=fixture();
  sql.exec("UPDATE player_profiles SET zone='Dreaming City' WHERE user_id=7; INSERT INTO weapons VALUES('Dreaming Test','dreaming city','legendary'),('Outer Test','neomuna','legendary')");
  const initial=await readLiveOrbit(db,user,now);
  assert.equal(initial.legacyZone,"Dreaming City");
  patrol("cosmodrome",600,5);patrol("edz",600,5);
  await act("unlock",0,{source:"cosmodrome"});
  const unlocked=await act("unlock",1,{source:"edz"});
  assert.deepEqual(unlocked.snapshot.state.completed,["cosmodrome","edz"]);
  const row=stored(),state=JSON.parse(row.state);
  state.seed=123456789;state.stock.engrams.inner=20;
  // Even erroneous future-tier cargo cannot drop gear before the tier unlocks.
  state.stock.engrams.central=2;state.stock.engrams.outer=1;
  sql.prepare("UPDATE orbit_exploration_v1 SET state=? WHERE user_id=?").run(JSON.stringify(state),user);
  const oldClient=await act("legacy-claim",2);
  assert.equal(oldClient.status,409);
  assert.match(oldClient.error,/claimed separately/);
  assert.equal(stored().version,2);
  const claim=await act("claim",2);
  assert.ok(claim.receipt.weapons.length>0);
  assert.ok(claim.receipt.weapons.every(w=>w.orbit==="inner"&&["edz","cosmodrome","moon"].includes(w.source)));
  assert.equal(claim.snapshot.legacySeconds,43200);
  assert.deepEqual(claim.receipt.unopened,{inner:0,central:2,outer:1});
  assert.deepEqual(claim.snapshot.state.stock.engrams,{inner:0,central:2,outer:1});
  assert.ok(sql.prepare("SELECT weapon_name FROM player_weapons WHERE user_id=?").all(user).every(w=>!w.weapon_name.includes("Dreaming")&&!w.weapon_name.includes("Central")&&!w.weapon_name.includes("Outer")));
  assert.ok(sql.prepare("SELECT activity_name FROM global_activity_feed").all().every(row=>row.activity_name==="Exploration"));
  // Claiming the migration balance is a separate, explicitly labelled action.
  const legacy=await act("legacy-claim",claim.snapshot.version,{legacyConfirmed:true});
  assert.equal(legacy.snapshot.legacySeconds,0);
  assert.equal(legacy.receipt.weapons.length,1);
  assert.equal(legacy.receipt.weapons[0].source,"dreaming city");
  assert.deepEqual(legacy.snapshot.state.stock.engrams,{inner:0,central:2,outer:1});
  assert.equal(sql.prepare("SELECT activity_name FROM global_activity_feed WHERE weapon_name LIKE 'Dreaming Test%'").get().activity_name,"Legacy Exploration: Dreaming City");
  sql.close();
});
test("live unlock, passive cargo, patrol credits and claim are revision-guarded and atomic",async()=>{
  const {db,sql,balance,stored,patrol,act}=fixture();
  let snapshot=await readLiveOrbit(db,user,now);
  assert.equal((await act("unlock",0,{source:"cosmodrome",level:999,weaponTokens:999,simulatedAnyPatrolSeconds:10000})).status,409);
  patrol("",600,0);assert.equal((await act("unlock",0,{source:"cosmodrome"})).status,409);
  patrol("cosmodrome",600,5);
  assert.equal((await act("unlock",0,{source:"edz"})).status,409);
  const concurrent=await Promise.all([act("unlock",0,{source:"cosmodrome"}),act("unlock",0,{source:"cosmodrome"})]);
  const unlocked=concurrent.find(r=>r.snapshot);assert.equal(concurrent.filter(r=>r.snapshot).length,1);
  assert.equal(balance(),99);assert.deepEqual(unlocked.snapshot.state.completed,["cosmodrome"]);
  assert.equal(unlocked.snapshot.state.elapsedSeconds,0);
  assert.equal(crateTotal(unlocked.snapshot.state.stock),5);
  assert.equal(unlocked.snapshot.state.patrolApplied.cosmodrome,5);
  // A passive-only read projects real time without persisting it or rerolling contents.
  snapshot=await readLiveOrbit(db,user,now+600);
  assert.equal(crateTotal(snapshot.state.stock),10);assert.equal(stored().updated_at,now);
  assert.deepEqual((await readLiveOrbit(db,user,now+600)).state,snapshot.state);
  // Four more verified cycles arrive. Concurrent polling imports them once.
  patrol("cosmodrome",1080,9);
  const refreshed=await Promise.all([readLiveOrbit(db,user,now+600),readLiveOrbit(db,user,now+600)]);
  assert.equal(refreshed[0].version,snapshot.version+1);
  assert.deepEqual(refreshed[0],refreshed[1]);
  assert.equal(crateTotal(refreshed[0].state.stock),14);
  assert.equal(JSON.parse(stored().state).patrolApplied.cosmodrome,9);
  assert.equal(stored().updated_at,now+600);assert.equal(balance(),99);
  const persisted=stored();
  assert.deepEqual(await readLiveOrbit(db,user,now+600),refreshed[0]);
  assert.deepEqual(stored(),persisted,"no writes when no new credits");
  assert.equal((await act("boost",refreshed[0].version,{},now+600)).status,409);
  const before=await readLiveOrbit(db,user,now+90000);
  assert.equal(before.state.elapsedSeconds,86400);assert.equal(before.state.stock.tokens,6);assert.ok(before.state.stock.engrams.inner>=3);
  // A full ship keeps newly tracked credits pending until the next claim.
  patrol("cosmodrome",1320,11);
  const full=await readLiveOrbit(db,user,now+90000);
  assert.deepEqual(full.state,before.state);assert.equal(full.version,before.version);
  assert.equal((await act("boost",before.version,{},now+90000)).status,409);
  const claims=await Promise.all([act("claim",before.version,{},now+90000),act("claim",before.version,{},now+90000)]);
  const paid=claims.find(r=>r.receipt);assert.equal(claims.filter(r=>r.receipt).length,1);
  assert.equal(paid.receipt.rewards.XP,150000);
  assert.equal(balance(),99+paid.receipt.rewards["Weapon Token"]);
  assert.equal(paid.snapshot.state.elapsedSeconds,0);
  assert.equal(paid.snapshot.state.patrolApplied.cosmodrome,11);
  assert.equal(crateTotal(paid.snapshot.state.stock),2,"queued post-cap patrols load the newly emptied cargo");
  assert.equal(crateTotal(paid.receipt.stock),729,"only the prior cargo was opened");
  assert.deepEqual((await readLiveOrbit(db,user,now+90000)).state,paid.snapshot.state);
  assert.equal(paid.snapshot.legacySeconds,43200,"new cargo cannot consume legacy receipt");
  assert.equal(sql.prepare("SELECT exp FROM player_profiles WHERE user_id=7").get().exp,totalXpForLevel(100)+150000);
  assert.deepEqual(paid.snapshot.state.completed,["cosmodrome"]);
  assert.ok(paid.receipt.weapons.every(w=>w.orbit==="inner"&&w.source!=="plaguelands"));
  const drops=sql.prepare("SELECT activity_type,weapon_name FROM global_activity_feed").all();
  assert.equal(drops.length,paid.receipt.weapons.length);
  assert.ok(drops.every(w=>w.activity_type===drops[0].activity_type&&w.activity_type.startsWith("exploration_claim:")));
  sql.close();
});
test("claim rollback preserves cargo, XP, balances and version if a grant fails",async()=>{
  const {db,sql,patrol,act,balance,stored}=fixture();
  await readLiveOrbit(db,user,now);patrol();
  const unlocked=await act("unlock",0,{source:"cosmodrome"});
  const before=await readLiveOrbit(db,user,now+14400);
  const persisted=stored(),wallet=balance();
  // Ensure the test always has a material write even if the RNG changes.
  const seeded=JSON.parse(persisted.state);seeded.stock.crates.uncommon.weapon=1000;
  sql.prepare("UPDATE orbit_exploration_v1 SET state=? WHERE user_id=?").run(JSON.stringify(seeded),user);
  sql.exec("DROP TABLE player_upgrade_materials");
  await assert.rejects(act("claim",unlocked.snapshot.version,{},now+14400));
  assert.equal(stored().version,persisted.version);assert.equal(stored().updated_at,persisted.updated_at);
  assert.equal(balance(),wallet);
  assert.equal(sql.prepare("SELECT exp FROM player_profiles WHERE user_id=7").get().exp,totalXpForLevel(100));
  const retained=await readLiveOrbit(db,user,now+14400);assert.equal(retained.state.stock.tokens,before.state.stock.tokens);assert.ok(crateTotal(retained.state.stock)>=1000);
  sql.close();
});
test("an engram triple-token roll credits all three tokens exactly once",async()=>{
  const {db,sql,patrol,act,stored,balance}=fixture();
  await readLiveOrbit(db,user,now);patrol();await act("unlock",0,{source:"cosmodrome"});
  // The deterministic opening stream for this seed rolls tokens, then three tokens.
  const state=JSON.parse(stored().state);state.seed=513;state.stock=emptyOrbitStock();state.stock.engrams.inner=1;
  sql.prepare("UPDATE orbit_exploration_v1 SET state=? WHERE user_id=?").run(JSON.stringify(state),user);
  const paid=await act("claim",1);
  assert.equal(paid.receipt.weapons.length,0);assert.equal(paid.receipt.engramTokens,3);
  assert.equal(paid.receipt.rewards["Weapon Token"],3);assert.equal(balance(),102);
  assert.equal(paid.snapshot.state.stock.engrams.inner,0);
  assert.equal((await act("claim",1)).status,409);assert.equal(balance(),102);
  sql.close();
});
test("all missing weapon pools retain engrams; a complete catalog pays tokens instead",async()=>{
  const {db,sql,patrol,act}=fixture();
  await readLiveOrbit(db,user,now);patrol();await act("unlock",0,{source:"cosmodrome"});
  sql.exec("DELETE FROM weapons WHERE source IN ('cosmodrome','edz')");
  const paid=await act("claim",1,{},now+28800);
  assert.equal(paid.receipt.unopened.inner,paid.receipt.stock.engrams.inner);
  assert.equal(paid.snapshot.state.stock.engrams.inner,paid.receipt.unopened.inner);
  sql.exec("INSERT INTO weapons VALUES('Replacement','cosmodrome','legendary'); INSERT INTO player_weapons VALUES(7,'Replacement',0),(7,'Replacement (Adept)',0)");
  const second=await act("claim",paid.snapshot.version,{},now+28800);
  assert.equal(second.receipt.weapons.length,0);assert.equal(second.receipt.engramTokens,paid.receipt.unopened.inner);
  assert.equal(second.snapshot.state.stock.engrams.inner,0);sql.close();
});
test("an intervening Vault purchase defeats an otherwise eligible destination unlock without changing cargo",async()=>{
  const {db,sql,patrol,act,stored,balance}=fixture();
  await readLiveOrbit(db,user,now);patrol();
  // Simulate another request committing a wallet spend immediately before
  // the guarded orbit transaction. The state must not unlock for free.
  const batch=db.batch.bind(db);
  db.batch=async writes=>{sql.exec("UPDATE player_currencies SET amount=0 WHERE user_id=7 AND currency_name='Weapon Token'");db.batch=batch;return batch(writes);};
  const result=await act("unlock",0,{source:"cosmodrome"});
  assert.equal(result.status,409);assert.equal(balance(),0);assert.equal(stored().version,0);
  assert.deepEqual((await readLiveOrbit(db,user,now)).state.completed,[]);
  sql.close();
});
test("a concurrent weapon acquisition cannot duplicate engram ownership or an announcement",async()=>{
  const {db,sql,patrol,act,stored,balance}=fixture();
  await readLiveOrbit(db,user,now);patrol();await act("unlock",0,{source:"cosmodrome"});
  const seeded=JSON.parse(stored().state);seeded.stock=emptyOrbitStock();seeded.stock.engrams.inner=100;
  sql.prepare("UPDATE orbit_exploration_v1 SET state=? WHERE user_id=7").run(JSON.stringify(seeded));
  const batch=db.batch.bind(db);
  db.batch=async writes=>{
    sql.exec("INSERT INTO player_weapons VALUES(7,'Inner Test',0),(7,'Inner Test (Adept)',0),(7,'Other Inner',0),(7,'Other Inner (Adept)',0)");
    db.batch=batch;return batch(writes);
  };
  const failed=await act("claim",1);
  assert.equal(failed.status,409);assert.equal(stored().version,1);assert.equal(balance(),99);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM global_activity_feed").get().n,0);
  const retry=await act("claim",1);
  assert.equal(retry.receipt.engramTokens,100);assert.equal(retry.receipt.weapons.length,0);assert.equal(balance(),199);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM global_activity_feed").get().n,0);
  sql.close();
});

test("a claim automatically includes patrols verified after the last refresh, without a separate boost",async()=>{
 const {db,sql,patrol,act,stored}=fixture();
 await readLiveOrbit(db,user,now);patrol();patrol("edz",600,5);patrol("",1200,0);
 // Credits at locked destinations wait; unlinked time only counts for objectives.
 const unlocked=await act("unlock",0,{source:"cosmodrome"});
 assert.equal(crateTotal(unlocked.snapshot.state.stock),5);
 assert.deepEqual(unlocked.snapshot.state.patrolApplied,{cosmodrome:5});
 patrol("cosmodrome",840,7);
 const paid=await act("claim",unlocked.snapshot.version,{},now);
 assert.equal(crateTotal(paid.receipt.stock),7);
 assert.deepEqual(paid.snapshot.state.patrolApplied,{cosmodrome:7});
 assert.equal(crateTotal(paid.snapshot.state.stock),0);
 assert.equal((await act("claim",unlocked.snapshot.version,{},now)).status,409);
 const next=await act("unlock",paid.snapshot.version,{source:"edz"},now);
 assert.equal(crateTotal(next.snapshot.state.stock),5,"old locked credits become eligible on unlock");
 assert.deepEqual(JSON.parse(stored().state).patrolApplied,{cosmodrome:7,edz:5});
 assert.deepEqual((await readLiveOrbit(db,user,now)).state,next.snapshot.state);
 sql.close();
});

test("large patrol backfills automatically drain in bounded batches without losing credits",async()=>{
 const {db,sql,patrol,act,stored}=fixture();
 await readLiveOrbit(db,user,now);
 patrol("cosmodrome",725*120,725);
 const unlocked=await act("unlock",0,{source:"cosmodrome"});
 assert.equal(crateTotal(unlocked.snapshot.state.stock),720);
 assert.equal(unlocked.snapshot.state.patrolApplied.cosmodrome,720);
 const refreshed=await readLiveOrbit(db,user,now);
 assert.equal(crateTotal(refreshed.state.stock),725);
 assert.equal(refreshed.state.patrolApplied.cosmodrome,725);
 const persisted=stored();
 assert.deepEqual(await readLiveOrbit(db,user,now),refreshed);
 assert.deepEqual(stored(),persisted);
 sql.close();
});
