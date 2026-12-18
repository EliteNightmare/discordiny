// Node 24+: node --test tests/destiny-rules.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { registerHooks } from "node:module";
const hooks=registerHooks({resolve(specifier,context,next){
  if(["./activities","./destiny-links","../bungie-detections"].includes(specifier)&&context.parentURL?.includes("/worker/game/"))return next(specifier+".ts",context);
  return next(specifier,context);
}});
const {parseRule,validSignature,readGroupedRules,saveGroupedRule,saveGroupedRules,removeGroupedRule}=await import("../src/worker/game/destiny-rules.ts");
const {globalChecklistTables,commitGlobalScan}=await import("../src/worker/bungie-detections.ts");
const {saveDestinyMapping}=await import("../src/worker/game/destiny-links.ts");
hooks.deregister();
function adapter(sql){
 return {prepare(query){return {args:[],bind(...args){this.args=args;return this;},
 async run(){return sql.prepare(query).run(...this.args);},async all(){return {results:sql.prepare(query).all(...this.args).map(r=>({...r}))};},
 async first(){return (await this.all()).results[0]??null;},async execute(){return query.startsWith("SELECT")?this.all():this.run();}};},
 async batch(statements){sql.exec("BEGIN");try{const results=[];for(const statement of statements)results.push(await statement.execute());sql.exec("COMMIT");return results;}catch(e){sql.exec("ROLLBACK");throw e;}}};
}
const s1={reference_hash:"123",director_hash:"456",mode:10,tier:2};
const s2={...s1,tier:3};
const s3={...s1,director_hash:"789"};
const base={id:null,name:"Example",difficulty:"Normal",category:"crawl",activityId:null,multiplier:1,rolls:1,fresh:false};
test("validation only admits exact known-tier signatures; duplicate selections fail",()=>{
 assert.ok(validSignature(s1));
 assert.equal(validSignature({...s1,tier:null}),false);
 assert.equal(validSignature({...s1,reference_hash:"",director_hash:"0"}),false);
 assert.equal(validSignature({...s1,tier:-1}),false);
 assert.equal(parseRule({...base,signatures:[s1,s1]}),null);
 assert.equal(parseRule({...base,category:"exploration",signatures:[]}),null);
 assert.equal(parseRule({...base,activityId:"garden",signatures:[]}),null);
 assert.ok(parseRule({...base,signatures:[]}));
});
test("independent difficulty rules and shared reference hashes; conflicts roll back atomically",async()=>{
 const sql=new DatabaseSync(":memory:");let db=adapter(sql);
 await globalChecklistTables(db);sql.exec("INSERT INTO d2_global_scan(id,activated,cursor) VALUES(1,'today','100')");
 await commitGlobalScan(db,"100","103",[s1,s2,s3].map((s,i)=>({...s,instance:String(101+i),count:1})),null);
 const first=parseRule({...base,signatures:[s1,s3]});
 const second=parseRule({...base,difficulty:"Expert",multiplier:3,signatures:[s2]});
 await saveGroupedRule(db,first);await saveGroupedRule(db,second);
 await assert.rejects(saveGroupedRule(db,{...second,signatures:[s1]}),/UNIQUE constraint/i);
 await assert.rejects(saveGroupedRule(db,{...second,signatures:[{...s2,tier:99}]}),/Unverified/);
 db=adapter(sql);const saved=await readGroupedRules(db);
 assert.equal(saved.rules.length,2);
 assert.equal(saved.rules.find(r=>r.id===first.id).signatures.length,2);
 assert.deepEqual(saved.rules.find(r=>r.id===second.id).signatures,[s2]);
 assert.equal(saved.rules.find(r=>r.id===second.id).multiplier,3);
 assert.equal(saved.payoutsEnabled,false);
 await saveGroupedRule(db,{...first,signatures:[s1]}); // split off one variant
 const third=parseRule({...base,name:"Separate activity",signatures:[s3]});
 await saveGroupedRule(db,third);
 assert.equal((await readGroupedRules(db)).rules.length,3);
 await removeGroupedRule(db,third.id);
 assert.equal((await readGroupedRules(db)).rules.length,2);
 sql.close();
});
test("old single-hash mappings remain review-only and drafts have no active signature",async()=>{
 const sql=new DatabaseSync(":memory:"),db=adapter(sql);
 await saveDestinyMapping(db,{hash:"123",tier:null,name:"Garden",bungieCategory:"Raids",category:"raid",activityId:"garden",multiplier:2,rolls:2,fresh:true});
 await saveGroupedRule(db,parseRule({...base,signatures:[]}));
 const config=await readGroupedRules(db);
 assert.equal(config.legacyMappings.length,1);
 assert.equal(config.rules.length,1);
 assert.deepEqual(config.rules[0].signatures,[]);
 sql.close();
});

test("saving a parent updates all difficulty rules atomically and allows moving evidence within that parent",async()=>{
 const sql=new DatabaseSync(":memory:"),db=adapter(sql);
 await globalChecklistTables(db);sql.exec("INSERT INTO d2_global_scan(id,activated,cursor) VALUES(1,'today','100')");
 await commitGlobalScan(db,"100","102",[s1,s2].map((s,i)=>({...s,instance:String(101+i),count:1})),null);
 const first=parseRule({...base,signatures:[s1]});
 const second=parseRule({...base,difficulty:"Expert",signatures:[s2]});
 await saveGroupedRules(db,[first,second]);
 await saveGroupedRules(db,[{...first,category:"raid",activityId:"garden",signatures:[s2]},{...second,category:"raid",activityId:"garden",signatures:[s1]}]);
 const result=await readGroupedRules(db);
 assert.ok(result.rules.every(r=>r.activityId==="garden"&&r.category==="raid"));
 assert.deepEqual(result.rules.find(r=>r.id===first.id).signatures,[s2]);
 await assert.rejects(saveGroupedRules(db,[{...first,signatures:[s1]},{...second,signatures:[s1]}]),/Duplicate/);
 assert.deepEqual((await readGroupedRules(db)).rules.find(r=>r.id===first.id).signatures,[s2]);
 sql.close();
});
