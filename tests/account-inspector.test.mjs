import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {Hono} from "hono";
import {registerAccountInspectorRoutes} from "../src/worker/account-inspector.routes.ts";

const OWNER="111111111111111111",MEMBER="222222222222222222",TARGET="333333333333333333";
function database(scope){
  const sql=new DatabaseSync(":memory:"),reads=[];
  sql.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT,global_name TEXT,discord_id TEXT,avatar TEXT,secret TEXT);
    CREATE TABLE player_profiles(user_id INTEGER PRIMARY KEY,exp INTEGER,zone TEXT);
    CREATE TABLE weapons(name TEXT PRIMARY KEY,source TEXT,rarity TEXT);
    CREATE TABLE player_weapons(user_id INTEGER,weapon_name TEXT,masterwork INTEGER,PRIMARY KEY(user_id,weapon_name));
    CREATE TABLE player_armor(user_id INTEGER PRIMARY KEY,helmet TEXT,arms TEXT,chest TEXT,legs TEXT);
    CREATE TABLE player_artifacts(user_id INTEGER,artifact_name TEXT,level INTEGER);
    CREATE TABLE player_currencies(user_id INTEGER,currency_name TEXT,amount INTEGER);
    CREATE TABLE player_upgrade_materials(user_id INTEGER,material_name TEXT,amount INTEGER);
    CREATE TABLE global_activity_feed(id INTEGER PRIMARY KEY,user_id INTEGER,activity_name TEXT,activity_type TEXT,result TEXT,weapon_name TEXT,weapon_adept INTEGER,created_at TEXT);
    CREATE TABLE beta_invites(redeemed_by_discord_id TEXT,code_hash TEXT);
    INSERT INTO player_profiles VALUES(2,325000,'cosmodrome');
    INSERT INTO weapons VALUES('Normal','raid','normal'),('Adept','raid','adept'),('Other','dungeon','normal');
    INSERT INTO player_weapons VALUES(2,'Normal',3),(2,'Adept',77),(1,'Other',7);
    INSERT INTO player_armor VALUES(2,'cosmodrome','placeholder','placeholder','placeholder');
    INSERT INTO player_artifacts VALUES(2,'Artifact',2);
    INSERT INTO player_currencies VALUES(2,'Weapon Token',8),(1,'Weapon Token',99999);
    INSERT INTO player_upgrade_materials VALUES(2,'Enhancement Core',25);
    INSERT INTO global_activity_feed VALUES(1,2,'Raid A','raid','clear','Adept',1,'2026-12-20 18:00:00'),(2,1,'Other Activity','dungeon','clear','Other',0,'2026-12-21 18:00:00');
  `);
  const insert=sql.prepare("INSERT INTO users VALUES(?,?,?,?,?,?)");
  insert.run(1,scope==="main"?"Owner":"Member",null,scope==="main"?OWNER:MEMBER,null,"sensitive-token");
  insert.run(2,scope+"-target",scope+" display",TARGET,null,"sensitive-token");
  insert.run(3,"Unstarted",null,"444444444444444444",null,"sensitive-token");
  insert.run(4,"literal%_name",null,"555555555555555555",null,"sensitive-token");
  if(scope==="beta")insert.run(7,"Owner",null,OWNER,null,"sensitive-token");
  if(scope==="main")sql.prepare("INSERT INTO beta_invites VALUES(?,?)").run(TARGET,"secret-invitation");
  const DB={prepare(query){assert.match(query,/^\s*SELECT\b/i,"Inspector must be read only");reads.push(query);let args=[];return{bind(...values){args=values;return this;},async first(){return sql.prepare(query).get(...args)??null;},async all(){return{results:sql.prepare(query).all(...args)};}};}};
  return {sql,DB,reads};
}
function fixture(t){
  const main=database("main"),beta=database("beta"),app=new Hono();
  t.after(()=>{main.sql.close();beta.sql.close();});
  registerAccountInspectorRoutes(app,async c=>{const role=c.req.header("X-Test-Role");return role==="owner"?{discord_id:OWNER}:role==="member"?{discord_id:MEMBER}:null;},77);
  function request(path="",{role="owner",scope="beta",prefix=scope,registry=true,method="GET"}={}){
    const base=prefix==="beta"?"/api/beta/admin":"/api/admin";
    return app.request("https://discordiny.test"+base+"/account-inspector/accounts"+path,{method,headers:{"X-Test-Role":role}},{DB:scope==="beta"?beta.DB:main.DB,...(registry?{ACCESS_DB:main.DB}:{}),DISCORDINY_ENV:scope==="beta"?"beta":"production"});
  }
  return{main,beta,request};
}
test("every inspector endpoint enforces production-owner identity, including on Beta",async t=>{
  const {request,beta}=fixture(t);
  for(const path of ["","/2","/2/weapons","/2/activity"]){
    assert.equal((await request(path,{role:"none"})).status,401);
    assert.equal((await request(path,{role:"member"})).status,403);
    assert.equal((await request(path,{registry:false})).status,503);
    assert.equal((await request(path,{scope:"main",prefix:"beta"})).status,404);
    assert.equal((await request(path,{prefix:"main"})).status,404);
  }
  assert.equal(beta.reads.length,0);
  assert.equal((await request("",{method:"POST"})).status,404);
  assert.equal((await request("?environment=beta",{scope:"main"})).status,400);
  assert.equal((await request("?environment=other")).status,400);
  const response=await request();
  assert.equal(response.status,200);
  assert.equal(response.headers.get("cache-control"),"private, no-store");
  assert.equal(response.headers.get("vary"),"Cookie");
});
test("inspects saved progression, balances, armor and artifacts from the selected database only",async t=>{
  const {request,main,beta}=fixture(t);
  const response=await request("/2");
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(result.environment,"beta");assert.equal(result.user.username,"beta-target");
  assert.equal(result.betaAccess,"invited");assert.equal(result.level.level,25);
  assert.equal(result.power.total,6650);assert.deepEqual(result.weapons,{owned:2,total:3,masterworked:1,maxMasterwork:77});
  assert.deepEqual(result.currencies,[{currency_name:"Weapon Token",amount:8}]);
  assert.deepEqual(result.materials,[{material_name:"Enhancement Core",amount:25}]);
  assert.equal(result.armor.helmet,"cosmodrome");assert.equal(result.artifacts[0].level,2);
  assert.doesNotMatch(JSON.stringify(result),/sensitive-token|secret-invitation|code_hash/);
  const snapshot=await (await request("/2?environment=main")).json();
  assert.equal(snapshot.environment,"main");assert.equal(snapshot.user.username,"main-target");
  assert.equal((await (await request("/1?environment=main")).json()).betaAccess,"owner");
  const unstarted=await (await request("/3")).json();assert.equal(unstarted.profile,null);
  assert.equal(beta.sql.prepare("SELECT COUNT(*) AS n FROM player_profiles").get().n,1);
  assert.equal(main.sql.prepare("SELECT COUNT(*) AS n FROM player_profiles").get().n,1);
  assert.equal((await request("/99999")).status,404);assert.equal((await request("/abc")).status,400);
});
test("account list supports escaped name search, exact IDs and bounded pagination",async t=>{
  const {request,beta}=fixture(t);
  const insert=beta.sql.prepare("INSERT INTO users(id,username,discord_id) VALUES(?,?,?)");
  for(let id=10;id<40;id++)insert.run(id,"User "+id,String(1000+id));
  const result=await (await request()).json();assert.equal(result.accounts.length,25);
  const next=await (await request("?before="+result.nextBefore)).json();
  assert.equal(next.accounts.length,10);assert.ok(next.accounts.every(user=>user.id<result.nextBefore));
  for(const q of ["2",TARGET,"beta display","%_"]){
    const items=(await (await request("?q="+encodeURIComponent(q))).json()).accounts;
    assert.equal(items.length,1);assert.equal(items[0].id,q==="%_"?4:2);
  }
  assert.equal((await request("?before=invalid")).status,400);
  assert.doesNotMatch(JSON.stringify(result),/secret|sensitive-token/);
});
test("vault and recent activity are bounded to the requested account, with stable weapon pages",async t=>{
  const {request,beta}=fixture(t);
  const insert=beta.sql.prepare("INSERT INTO player_weapons VALUES(2,?,0)");
  for(let i=0;i<38;i++)insert.run("Weapon "+String(i).padStart(2,"0"));
  const first=await (await request("/2/weapons")).json();assert.equal(first.weapons.length,36);
  const second=await (await request("/2/weapons?after="+encodeURIComponent(first.nextAfter))).json();
  assert.equal(second.weapons.length,4);assert.equal(second.nextAfter,null);
  assert.equal(new Set([...first.weapons,...second.weapons].map(w=>w.weapon_name)).size,40);
  assert.ok([...first.weapons,...second.weapons].every(w=>w.weapon_name!=="Other"));
  const filtered=await (await request("/2/weapons?q=raid")).json();assert.equal(filtered.weapons.length,2);
  const history=await (await request("/2/activity")).json();assert.equal(history.activities.length,1);assert.equal(history.activities[0].activity_name,"Raid A");
  assert.equal((await request("/99/activity")).status,404);
  assert.equal((await request("/99/weapons")).status,404);
});
