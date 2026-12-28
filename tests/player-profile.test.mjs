import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {Hono} from "hono";
import {registerPlayerProfileRoutes} from "../src/worker/player-profile.routes.ts";
import {totalXpForLevel} from "../src/worker/game/level.ts";
import {calculateArmorPower,calculateArtifactPower,calculateLevelPower} from "../src/worker/game/power.ts";

function fixture(){
  const local=new DatabaseSync(":memory:"), registry=new DatabaseSync(":memory:");
  local.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT,global_name TEXT,discord_id TEXT,avatar TEXT,secret TEXT);
    INSERT INTO users VALUES
      (1,'requester','Guardian','101',NULL,'requester secret'),
      (2,'alpha-user','Alpha Player','102','avatar','target secret'),
      (3,'alpha-revoked','Alpha Revoked','103',NULL,'revoked secret'),
      (4,'alpha-owner','Alpha Owner','104',NULL,'owner secret'),
      (5,'alpha-uninitialized','Alpha Uninitialized','105',NULL,'uninitialized secret'),
      (6,'ab%literal','Percent','106',NULL,'literal secret'),
      (7,'ab_lit','Underscore','107',NULL,'underscore secret');
    CREATE TABLE player_profiles(user_id INTEGER PRIMARY KEY,exp INTEGER);
    INSERT INTO player_profiles VALUES(1,0),(2,${totalXpForLevel(100)+120}),(3,0),(4,0),(6,0),(7,0);
    CREATE TABLE player_weapon_summary(user_id INTEGER PRIMARY KEY,owned INTEGER,power INTEGER,masterworked INTEGER);
    INSERT INTO player_weapon_summary VALUES(1,1,100,0),(2,4,750,2);
    CREATE TABLE player_armor(user_id INTEGER PRIMARY KEY,helmet TEXT,arms TEXT,chest TEXT,legs TEXT);
    INSERT INTO player_armor VALUES(2,'cosmodrome','placeholder','placeholder','placeholder');
    CREATE TABLE player_artifacts(user_id INTEGER,artifact_name TEXT,level INTEGER);
    INSERT INTO player_artifacts VALUES(2,'Test',3);
    CREATE TABLE player_activity_daily_stats(user_id INTEGER,day TEXT,runs INTEGER,activity_seconds INTEGER,PRIMARY KEY(user_id,day));
    INSERT INTO player_activity_daily_stats VALUES(1,'2026-12-22',2,60),(2,'2026-12-22',5,180),(2,'2026-12-23',3,90),(2,'2026-12-24',0,0);
    CREATE TABLE orbit_exploration_v1(user_id INTEGER PRIMARY KEY,state TEXT);
    INSERT INTO orbit_exploration_v1 VALUES(2,'{"completed":["cosmodrome","edz","moon","nessus"]}');
    CREATE TABLE player_currencies(user_id INTEGER,currency_name TEXT,amount INTEGER);
    INSERT INTO player_currencies VALUES(2,'Weapon Token',99999);
  `);
  registry.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,discord_id TEXT);
    INSERT INTO users VALUES(1,'104');
    CREATE TABLE beta_invites(redeemed_by_discord_id TEXT);
    INSERT INTO beta_invites VALUES('101'),('102'),('105'),('106'),('107');
    CREATE INDEX idx_invites_redeemed ON beta_invites(redeemed_by_discord_id);
  `);
  const reads=[],writes=[];
  const adapter=(db,tag)=>({
    prepare(query){let args=[];return{
      bind(...v){args=v;return this;},
      async first(){reads.push({tag,query,args});return db.prepare(query).get(...args)??null;},
      async all(){reads.push({tag,query,args});return {results:db.prepare(query).all(...args)};},
      run(){writes.push({tag,query});return db.prepare(query).run(...args);}
    };},
    async batch(statements){return statements.map(s=>s.run());},
  });
  const app=new Hono(),env={DB:adapter(local,"local"),ACCESS_DB:adapter(registry,"registry"),DISCORDINY_ENV:"beta"};
  registerPlayerProfileRoutes(app,r=>r.headers.get("X-Test-Beta")==="yes",77,(id,a)=>"https://avatar.test/"+id+"/"+(a??"default"),async()=>100);
  const req=(path,auth=true,envOverrides={})=>app.request("https://beta.discordiny.com/api/game/players"+path,{headers:auth?{"X-Test-Beta":"yes"}:{}},{...env,...envOverrides});
  return {local,registry,req,reads,writes};
}
test("player lookup is Beta authenticated, does not expose private fields, and reads only the selected account's progress",async()=>{
  const {req,reads,writes,local,registry}=fixture();
  assert.equal((await req("/2",false)).status,403);
  assert.equal((await req("/2",true,{DISCORDINY_ENV:"production"})).status,404);
  assert.equal((await req("/2",true,{ACCESS_DB:undefined})).status,503);
  for(const id of ["3","5","999"])assert.equal((await req("/"+id)).status,404);
  for(const id of ["0","-1","1.1","9007199254740993","abc"])assert.equal((await req("/"+id)).status,400);
  const result=await req("/2");assert.equal(result.status,200);assert.match(result.headers.get("cache-control"),/private, no-store/);
  const data=await result.json();
  assert.deepEqual(Object.keys(data).sort(),["activityStats","level","orbitProgress","player","power","weapons"]);
  assert.deepEqual(Object.keys(data.player).sort(),["avatarUrl","id","name","username"]);
  assert.equal(data.player.name,"Alpha Player");assert.equal(data.player.id,2);
  assert.deepEqual(data.weapons,{owned:4,total:100,masterworked:2});
  assert.equal(data.level.current,100);assert.equal(data.level.currentXp,120);
  const breakdown={weapons:750,armor:calculateArmorPower({helmet:"cosmodrome",arms:"placeholder",chest:"placeholder",legs:"placeholder"}),artifacts:calculateArtifactPower([{artifact_name:"Test",level:3}]),level:calculateLevelPower(100)};
  assert.deepEqual(data.power,{total:Object.values(breakdown).reduce((a,b)=>a+b,0),breakdown});
  assert.equal(data.orbitProgress.currentOrbit,"central");assert.equal(data.orbitProgress.unlocked,4);
  assert.deepEqual(data.activityStats,{runs:8,activeDays:2,activitySeconds:270});
  assert.equal(writes.length,0);assert.ok(reads.every(r=>!/player_currencies|player_upgrade_materials|sessions|secret/.test(r.query)));
  local.close();registry.close();
});
test("player search uses bounded indexed name and username prefixes, safely escapes wildcard characters and filters revoked/uninitialized accounts",async()=>{
  const {req,local,registry,reads,writes}=fixture();
  assert.equal((await req("/search?q=a",false)).status,403);
  assert.equal((await req("/search?q=a")).status,400);
  assert.equal(reads.length,0);assert.equal(writes.length,0);
  const search=async q=>{const r=await req("/search?q="+encodeURIComponent(q));assert.equal(r.status,200);return (await r.json()).players;};
  assert.deepEqual((await search("ALPHA")).map(p=>p.id),[4,2]);
  assert.deepEqual((await search("alpha-user")).map(p=>p.id),[2]);
  assert.deepEqual((await search("alpha p")).map(p=>p.id),[2]);
  assert.deepEqual(await search("player"),[]);
  assert.deepEqual((await search("ab%")).map(p=>p.id),[6]);
  assert.deepEqual((await search("ab_")).map(p=>p.id),[7]);
  assert.equal(writes.length,2);
  registry.prepare("DELETE FROM beta_invites WHERE redeemed_by_discord_id='102'").run();
  assert.deepEqual((await search("alpha")).map(p=>p.id),[4]);
  const query=reads.find(r=>r.query.includes("WITH matches"));
  assert.ok(query);
  const plan=local.prepare("EXPLAIN QUERY PLAN "+query.query).all("alpha%","alpha%");
  assert.ok(plan.some(r=>r.detail.includes("SEARCH u USING INDEX idx_player_directory_username_v1")),JSON.stringify(plan));
  assert.ok(plan.some(r=>r.detail.includes("SEARCH u USING INDEX idx_player_directory_display_v1")),JSON.stringify(plan));
  assert.equal(writes.length,2,"subsequent searches do not create indexes again");
  local.close();registry.close();
});
