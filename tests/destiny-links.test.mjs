// Node 24+: node --test tests/destiny-links.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { registerHooks } from "node:module";
const hooks=registerHooks({resolve(specifier,context,next){
  if(specifier==="./activities"&&context.parentURL?.endsWith("/destiny-links.ts")) return next("./activities.ts",context);
  return next(specifier,context);
}});
const {validHash,isLinkCategory,validTarget,validPolicy,defaultPolicy,LINK_TARGETS,readDestinyLinks,saveDestinyMapping,removeDestinyMapping,saveDestinyPolicy}=await import("../src/worker/game/destiny-links.ts");
hooks.deregister();
function adapter(sql){
  return {
    prepare(query){
      return {args:[],bind(...args){this.args=args;return this;},
        async run(){return sql.prepare(query).run(...this.args);},
        async all(){return {results:sql.prepare(query).all(...this.args).map(r=>({...r}))};},
        async execute(){return query.startsWith("SELECT")?this.all():this.run();}
      };
    },
    async batch(statements){
      sql.exec("BEGIN");try{const results=[];for(const statement of statements)results.push(await statement.execute());sql.exec("COMMIT");return results;}
      catch(e){sql.exec("ROLLBACK");throw e;}
    }
  };
}
test("exact valid hashes and category-specific targets",()=>{
  for(const hash of ["1","4294967295"]) assert.equal(validHash(hash),true);
  for(const hash of ["0","01","4294967296","abc",1,null]) assert.equal(validHash(hash),false);
  for(const category of ["strike","nightfall","gm","vanguard"]) assert.equal(isLinkCategory(category),false);
  assert.equal(validTarget("raid","garden"),true);
  assert.equal(validTarget("dungeon","garden"),false);
  assert.equal(validTarget("raid",null),true);
  assert.equal(validTarget("daily_showdown","cos"),true);
  assert.equal(validTarget("showdown","cos"),false);
  assert.equal(LINK_TARGETS.raid.find(a=>a.id==="garden").source,"gos");
  assert.equal(validTarget("exploration","moon"),true);
});
test("policy validation, defaults, and persistence",async()=>{
  assert.deepEqual(defaultPolicy("raid"),{category:"raid",multiplier:2,rolls:2,fresh:true});
  assert.equal(defaultPolicy("dungeon").fresh,true);
  assert.equal(validPolicy({category:"raid",multiplier:2,rolls:2,fresh:true}),true);
  for(const override of [{multiplier:-1},{multiplier:Infinity},{rolls:2.5},{rolls:21},{fresh:1},{category:"strike"}])
    assert.equal(validPolicy({...defaultPolicy("raid"),...override}),false);
  const sql=new DatabaseSync(":memory:");let db=adapter(sql);
  const initial=await readDestinyLinks(db);assert.equal(initial.payoutsEnabled,false);assert.equal(initial.policies.length,7);
  const mapping={hash:"123",name:"Garden of Salvation",bungieCategory:"Raids",category:"raid",activityId:"garden"};
  await saveDestinyMapping(db,mapping);
  await saveDestinyPolicy(db,{category:"raid",multiplier:3,rolls:4,fresh:false});
  db=adapter(sql);const saved=await readDestinyLinks(db);
  assert.equal(saved.mappings[0].activity_id,"garden");assert.equal(saved.mappings[0].hash,"123");
  assert.deepEqual(saved.policies.find(p=>p.category==="raid"),{category:"raid",multiplier:3,rolls:4,fresh:false});
  await saveDestinyMapping(db,{...mapping,activityId:null});
  const edited=await readDestinyLinks(db);assert.equal(edited.mappings.length,1);assert.equal(edited.mappings[0].activity_id,null);assert.equal(edited.payoutsEnabled,false);
  await removeDestinyMapping(db,"123");assert.equal((await readDestinyLinks(db)).mappings.length,0);
  sql.close();
});
