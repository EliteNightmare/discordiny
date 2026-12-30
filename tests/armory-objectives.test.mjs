import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {Hono} from "hono";
import {ARMORY_SETS} from "../src/shared/armory-sets.ts";
import {registerArmoryObjectiveRoutes} from "../src/worker/armory-objectives.routes.ts";
const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const fixture=()=>{
 const sql=new DatabaseSync(":memory:");sql.exec("CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT,global_name TEXT); INSERT INTO users VALUES (1,'member','Member'),(2,'owner','Owner'),(3,'other','Other')");
 const DB={async batch(statements){sql.exec("BEGIN");try{const results=[];for(const statement of statements)results.push(await statement.run());sql.exec("COMMIT");return results;}catch(error){sql.exec("ROLLBACK");throw error;}},prepare(query){let args=[];return{bind(...values){args=values;return this;},async run(){return sql.prepare(query).run(...args);},async all(){return {results:sql.prepare(query).all(...args)};},async first(){return sql.prepare(query).get(...args)??null;}};}};
 const app=new Hono();const uids=new WeakMap(),admins=new WeakSet();
 app.use("*",async(c,next)=>{const uid=Number(c.req.header("X-Test-User"));if(uid>0)uids.set(c.req.raw,uid);if(uid===2)admins.add(c.req.raw);await next();});
 registerArmoryObjectiveRoutes(app,request=>uids.get(request)??null,request=>admins.has(request));
 const request=(path="",uid=1,method="GET",data,env="beta",origin="https://beta.discordiny.com")=>app.request("https://beta.discordiny.com/api/game/armory/objectives"+path,{method,headers:{"X-Test-User":String(uid),Origin:origin,"Content-Type":"application/json"},...(data===undefined?{}:{body:JSON.stringify(data)})},{DB,DISCORDINY_ENV:env});
 return {sql,request};
};
test("shared catalog contains all 50 contiguous ranks with Sieve before Desert Perpetual and no Great Hunt",()=>{
 assert.equal(ARMORY_SETS.length,50);assert.equal(new Set(ARMORY_SETS.map(r=>r.id)).size,50);
 assert.deepEqual(ARMORY_SETS.map(r=>r.rank),Array.from({length:50},(_,i)=>i+1));
 assert.equal(ARMORY_SETS.some(s=>s.id==="greathunt"),false);
 assert.deepEqual(ARMORY_SETS.slice(46,50).map(s=>s.id),["sieve","desertperpetual1","desertperpetual2","prismatic"]);
 assert.equal(ARMORY_SETS[46].set,"AION Renewal");
});
test("official objectives start undetermined; only production-verified owner may change or clear them",async()=>{
 const {sql,request}=fixture();
 assert.equal((await request("",0)).status,403);
 assert.equal((await request("",2,"GET",undefined,"main")).status,404);
 const initial=await (await request()).json();assert.equal(initial.canEdit,false);assert.equal(Object.keys(initial.objectives).length,50);assert.ok(Object.values(initial.objectives).every(v=>v==="UNDETERMINED"));
 assert.equal((await request("/sieve",1,"PUT",{objective:"not owner"})).status,403);
 assert.equal((await request("/sieve",2,"PUT",{objective:"invalid origin"},"beta","https://example.com")).status,403);
 assert.equal((await request("/greathunt",2,"PUT",{objective:"old"})).status,404);
 assert.equal((await request("/sieve",2,"PUT",{objective:"a".repeat(1501)})).status,400);
 assert.deepEqual(await (await request("/sieve",2,"PUT",{objective:"  Complete The Sieve  "})).json(),{objective:"Complete The Sieve"});
 const updated=await (await request("",2)).json();assert.equal(updated.canEdit,true);assert.equal(updated.objectives.sieve,"Complete The Sieve");assert.equal(updated.objectives.prismatic,"UNDETERMINED");
 assert.deepEqual(await (await request("/sieve",2,"PUT",{objective:""})).json(),{objective:"UNDETERMINED"});
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM armory_planned_objectives_v1").get().n,0);sql.close();
});
test("player messages are separate per set, index-paginated, and use server-authorized authors and moderation",async()=>{
 const {sql,request}=fixture();const path="/sieve/suggestions";
 assert.equal((await request(path,0,"POST",{message:"Unauthorized"})).status,403);
 assert.equal((await request(path,1,"POST",{message:" "})).status,400);
 assert.equal((await request(path,1,"POST",{message:"a".repeat(1501)})).status,400);
 assert.equal((await request(path,1,"POST",{message:"Cross origin"},"beta","https://evil.test")).status,403);
 const result=await request(path,1,"POST",{message:"  Clear 3 rounds\nThen <test>  ",author:"Owner",user_id:2});assert.equal(result.status,201);
 const msg=(await result.json()).message;assert.equal(msg.author,"Member");assert.equal(msg.message,"Clear 3 rounds\nThen <test>");assert.equal(msg.canDelete,true);assert.equal("user_id" in msg,false);
 assert.equal((await (await request("/cosmodrome/suggestions")).json()).messages.length,0);
 assert.equal((await request(path+"/"+msg.id,3,"DELETE")).status,404);
 assert.equal((await (await request(path,3)).json()).messages[0].canDelete,false);
 assert.equal((await (await request(path,2)).json()).messages[0].canDelete,true);
 assert.equal((await request(path+"/"+msg.id,2,"DELETE")).status,200);
 const insert=sql.prepare("INSERT INTO armory_objective_suggestions_v1(set_id,user_id,message,created_at) VALUES(?,?,?,?)");
 for(let i=0;i<45;i++){insert.run("sieve",1,"Suggestion "+i,new Date().toISOString());insert.run("cosmodrome",3,"Other "+i,new Date().toISOString());}
 const first=await (await request(path)).json();assert.equal(first.messages.length,20);assert.equal(first.messages[0].message,"Suggestion 44");
 const second=await (await request(path+"?before="+first.nextBefore)).json();assert.equal(second.messages.length,20);assert.equal(second.messages[0].message,"Suggestion 24");
 assert.equal((await request(path+"?before=bad")).status,400);
 const plan=sql.prepare("EXPLAIN QUERY PLAN SELECT id FROM armory_objective_suggestions_v1 WHERE set_id=? AND id<? ORDER BY id DESC LIMIT 21").all("sieve",100);
 assert.ok(plan.some(p=>p.detail.includes("idx_armory_objective_suggestions_set_v1")));
 sql.close();
});
test("planner is separate from preview progression and shows authenticated messages and editable objective",()=>{
 const page=read("src/react-app/pages/Armory.tsx"),planner=read("src/react-app/components/ArmoryObjectivePlanner.tsx");
 assert.match(page,/<ArmorySuggestionsButton onOverview=\{setPlanned\}/);assert.match(page,/planned\?\.objectives\[ARMORY_NAMES\[target-1\]\.id\]/);
 assert.match(planner,/overview\?\.canEdit&&<form/);assert.match(planner,/\{msg.message\}/);assert.doesNotMatch(planner,/dangerouslySetInnerHTML|setInterval/);
 assert.match(read("src/worker/index.ts"),/registerArmoryObjectiveRoutes\(app,request=>betaPlayerRequests.get\(request\)\?\?null,request=>betaOwnerRequests.has\(request\)\)/);
});
test("Vault purchase rail is a keyboard accessible button, with loot emitted only after purchase success",()=>{
 const source=read("src/react-app/pages/WeaponVault.tsx"),css=read("src/react-app/pages/WeaponVault.css");
 assert.match(source,/<button type="button" className=\{"vault-token-cost"/);
 const purchase=source.slice(source.indexOf("async function buyWeapon"),source.indexOf("async function adminSetWeapon"));
 assert.ok(purchase.indexOf("if(!response.ok||!result.success)")<purchase.indexOf("showActivityLoot({"));
 assert.match(purchase,/source:"Vault · Weapon Tokens",origin:"discordiny"/);
 assert.match(css,/\.weapon-vault-image-frame\{border-radius:8px/);
 assert.match(css,/\.weapon-masterwork-modal \.weapon-masterwork-image\{[^}]*border-radius:12px/);
 assert.match(css,/\.vault-token-cost\{grid-column:1!important/);
});

test("suggestion directory counts backfill existing messages once and stay in sync without scanning threads",async()=>{
 const {sql,request}=fixture();
 sql.exec("CREATE TABLE armory_objective_suggestions_v1(id INTEGER PRIMARY KEY AUTOINCREMENT,set_id TEXT NOT NULL,user_id INTEGER NOT NULL,message TEXT NOT NULL,created_at TEXT NOT NULL)");
 const insert=sql.prepare("INSERT INTO armory_objective_suggestions_v1(set_id,user_id,message,created_at) VALUES(?,?,?,?)");
 for(let i=0;i<27;i++)insert.run("sieve",1,"Existing "+i,new Date().toISOString());
 insert.run("cosmodrome",3,"Other",new Date().toISOString());
 const initial=await (await request()).json();assert.equal(Object.keys(initial.suggestionCounts).length,50);assert.equal(initial.suggestionCounts.sieve,27);assert.equal(initial.suggestionCounts.cosmodrome,1);assert.equal(initial.suggestionCounts.prismatic,0);
 assert.deepEqual((await (await request("?counts=0")).json()).suggestionCounts,{});
 const thread=await (await request("/sieve/suggestions")).json();assert.equal(thread.messages.length,20);assert.equal(thread.total,27);
 const posted=await (await request("/sieve/suggestions",1,"POST",{message:"New idea"})).json();assert.equal(posted.total,28);
 assert.equal((await request("/sieve/suggestions/"+posted.message.id,3,"DELETE")).status,404);
 assert.equal((await (await request()).json()).suggestionCounts.sieve,28);
 const removed=await (await request("/sieve/suggestions/"+posted.message.id,2,"DELETE")).json();assert.equal(removed.total,27);
 sql.prepare("UPDATE armory_objective_suggestions_v1 SET set_id='prismatic' WHERE id=?").run(1);
 const final=await (await request()).json();assert.equal(final.suggestionCounts.sieve,26);assert.equal(final.suggestionCounts.prismatic,1);
 assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM armory_suggestion_count_state_v1").get().n,1);
 assert.match(read("src/react-app/components/ArmoryObjectivePlanner.tsx"),/armory-suggestion-count/);
 sql.close();
});

test("temporary Armory Suggestions shortcuts open the same authenticated planner on all four pages",()=>{
 const button=read("src/react-app/components/ArmorySuggestionsButton.tsx");
 assert.match(button,/ARMORY SUGGESTIONS/);
 assert.match(button,/open&&createPortal\(<ArmoryObjectivePlanner/);
 for(const page of ["Activities","Armory","Vault","Profile"]){
   assert.match(read("src/react-app/pages/"+page+".tsx"),/<ArmorySuggestionsButton/);
 }
 assert.match(read("src/react-app/components/ArmoryObjectivePlanner.tsx"),/>Armory Suggestions<\/h2>/);
});
