import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { startBetaHandoff, issueBetaHandoff, finishBetaHandoff } from "../src/worker/beta-handoff.ts";

const MAIN = "https://discordiny.com", BETA = "https://beta.discordiny.com";
const STATE = "__Host-discordiny_beta_handoff", SESSION = "__Host-__Host-discordiny_session";
const member = "123456789012345678", owner = "987654321098765432";
function fixture(t) {
  function database() {
    const sql = new DatabaseSync(":memory:");
    t.after(() => sql.close());
    sql.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY, discord_id TEXT UNIQUE, username TEXT, global_name TEXT, avatar TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE sessions(id TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id), expires_at TEXT);`);
    return {sql, DB:{prepare(query){let args=[];return{
      bind(...values){args=values;return this;},
      async run(){return {meta:{changes:Number(sql.prepare(query).run(...args).changes)}}},
      async first(){return sql.prepare(query).get(...args)??null;}
    }}}};
  }
  const main=database(), beta=database();
  main.sql.exec(`CREATE TABLE beta_settings(id INTEGER PRIMARY KEY,enabled INTEGER);
    INSERT INTO beta_settings VALUES(1,1);
    CREATE TABLE beta_invites(code_hash TEXT PRIMARY KEY, redeemed_by_discord_id TEXT);
    INSERT INTO users(id,discord_id,username) VALUES(1,'${owner}','Owner'),(7,'${member}','Main member');
    INSERT INTO beta_invites VALUES('invite','${member}');`);
  beta.sql.exec(`INSERT INTO users(id,discord_id,username) VALUES(1,'${member}','Beta member'),(9,'${owner}','Beta owner');`);
  const session=crypto.randomUUID();
  main.sql.prepare("INSERT INTO sessions VALUES(?,?,?)").run(session,7,new Date(Date.now()+3600000).toISOString());
  const start=()=>startBetaHandoff(new Request(BETA+"/api/auth/main-login"));
  const value=(res,key)=>res.headers.getSetCookie().find(v=>v.startsWith(key+"="))?.split(";")[0];
  const issue=(res,sessionId=session)=>issueBetaHandoff(new Request(res.headers.get("location"),{headers:sessionId?{cookie:SESSION+"="+sessionId}:{}}),main.DB);
  const finish=(res,state)=>finishBetaHandoff(new Request(res.headers.get("location"),{headers:state?{cookie:state}:{}}),main.DB,beta.DB);
  return {main,beta,session,start,value,issue,finish};
}
test("invited main account signs into the matching Beta account and lands on the homepage",async t=>{
  const f=fixture(t),start=f.start(),state=f.value(start,STATE);
  assert.match(start.headers.get("set-cookie"),/Secure; HttpOnly; SameSite=Lax/);
  assert.doesNotMatch(start.headers.get("set-cookie"),/Domain=/i);
  assert.match(start.headers.get("location"),/^https:\/\/discordiny\.com\/api\/beta\/handoff\?state=[a-f0-9]{64}$/);
  const grant=await f.issue(start);
  assert.match(grant.headers.get("location"),/^https:\/\/beta\.discordiny\.com\/api\/auth\/main-callback\?ticket=[a-f0-9]{64}$/);
  assert.doesNotMatch(grant.headers.get("location"),new RegExp(f.session));
  assert.equal(grant.headers.get("cache-control"),"no-store, max-age=0");
  const row=f.main.sql.prepare("SELECT * FROM beta_login_handoffs_v1").get();
  assert.notEqual(row.token_hash,new URL(grant.headers.get("location")).searchParams.get("ticket"));
  const result=await f.finish(grant,state);
  assert.equal(result.headers.get("location"),"/");
  assert.match(result.headers.get("set-cookie"),/Max-Age=0/);
  const id=f.value(result,SESSION).split("=")[1];
  assert.notEqual(id,f.session);
  assert.equal(f.beta.sql.prepare("SELECT user_id FROM sessions WHERE id=?").get(id).user_id,1);
  assert.equal(f.beta.sql.prepare("SELECT username FROM users WHERE id=1").get().username,"Main member");
  assert.equal(f.main.sql.prepare("SELECT COUNT(*) AS n FROM beta_login_handoffs_v1").get().n,0);
  assert.match((await f.finish(grant,state)).headers.get("location"),/beta_error=expired$/);
});
test("no session, expired session, uninvited account and closed Beta never issue a grant",async t=>{
  const f=fixture(t),start=f.start();
  assert.match((await f.issue(start,null)).headers.get("location"),/beta_error=sign_in$/);
  f.main.sql.exec("UPDATE sessions SET expires_at='2000-01-01'");
  assert.match((await f.issue(start)).headers.get("location"),/beta_error=access$/);
  f.main.sql.prepare("UPDATE sessions SET expires_at=?").run(new Date(Date.now()+3600000).toISOString());
  f.main.sql.exec("DELETE FROM beta_invites");
  assert.match((await f.issue(start)).headers.get("location"),/beta_error=access$/);
  f.main.sql.exec(`INSERT INTO beta_invites VALUES('invite','${member}');UPDATE beta_settings SET enabled=0;`);
  assert.match((await f.issue(start)).headers.get("location"),/beta_error=access$/);
  assert.equal(f.beta.sql.prepare("SELECT COUNT(*) AS n FROM sessions").get().n,0);
});
test("wrong browser, expired ticket, and concurrent replay do not create extra sessions",async t=>{
  const f=fixture(t), start=f.start(), good=f.value(start,STATE), bad=f.value(f.start(),STATE);
  const grant=await f.issue(start);
  assert.match((await f.finish(grant,bad)).headers.get("location"),/beta_error=expired$/);
  assert.match((await f.finish(grant,null)).headers.get("location"),/beta_error=expired$/);
  const results=await Promise.all([f.finish(grant,good),f.finish(grant,good)]);
  assert.equal(results.filter(r=>r.headers.get("location")==="/").length,1);
  const expired=await f.issue(start);
  f.main.sql.exec("UPDATE beta_login_handoffs_v1 SET expires_at=0");
  assert.match((await f.finish(expired,good)).headers.get("location"),/beta_error=expired$/);
  assert.equal(f.beta.sql.prepare("SELECT COUNT(*) AS n FROM sessions").get().n,1);
});
for (const [label,sql] of [["logout","DELETE FROM sessions"],["invite revoked","DELETE FROM beta_invites"],["Beta closed","UPDATE beta_settings SET enabled=0"]]) {
  test(label+" after issuance prevents Beta login",async t=>{
    const f=fixture(t),start=f.start(),grant=await f.issue(start);
    f.main.sql.exec(sql);
    assert.match((await f.finish(grant,f.value(start,STATE))).headers.get("location"),/beta_error=access$/);
    assert.equal(f.beta.sql.prepare("SELECT COUNT(*) AS n FROM sessions").get().n,0);
  });
}
test("production owner identity works without an invitation; new Beta accounts are created by Discord ID",async t=>{
  const f=fixture(t);
  f.main.sql.exec("UPDATE sessions SET user_id=1; DELETE FROM beta_invites;");
  f.beta.sql.exec("DELETE FROM users WHERE id=9");
  const start=f.start(), grant=await f.issue(start), result=await f.finish(grant,f.value(start,STATE));
  assert.equal(result.headers.get("location"),"/");
  const user=f.beta.sql.prepare("SELECT u.discord_id,u.id FROM users u JOIN sessions s ON s.user_id=u.id").get();
  assert.equal(user.discord_id,owner);
  assert.notEqual(user.id,1);
});
test("handoff endpoints reject alternate origins and methods",async t=>{
  const f=fixture(t);
  assert.equal(startBetaHandoff(new Request(MAIN+"/api/auth/main-login")).status,404);
  assert.equal((await issueBetaHandoff(new Request(BETA+"/api/beta/handoff"),f.main.DB)).status,404);
  assert.equal((await finishBetaHandoff(new Request(MAIN+"/api/auth/main-callback"),f.main.DB,f.beta.DB)).status,404);
  assert.equal(startBetaHandoff(new Request(BETA+"/api/auth/main-login",{method:"POST"})).status,404);
});
