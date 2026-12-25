// Node 24+: node --test tests/destiny-links.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { registerHooks } from "node:module";
const hooks=registerHooks({resolve(specifier,context,next){
  if(specifier==="./activities"&&context.parentURL?.endsWith("/destiny-links.ts")) return next("./activities.ts",context);
  return next(specifier,context);
}});
const {validHash,isLinkCategory,validTarget,validTier,validRewards,defaultRewards,LINK_TARGETS,readDestinyLinks,saveDestinyMapping,removeDestinyMapping}=await import("../src/worker/game/destiny-links.ts");
hooks.deregister();
function adapter(sql){
  return {
    prepare(query){
      return {args:[],bind(...args){this.args=args;return this;},
        async run(){return sql.prepare(query).run(...this.args);},
        async all(){return {results:sql.prepare(query).all(...this.args).map(r=>({...r}))};},
        async first(){return (await this.all()).results[0]??null;},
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
  for(const category of ["strike","nightfall","gm","vanguard","exploration"]) assert.equal(isLinkCategory(category),false);
  assert.equal(validTarget("raid","garden"),true);
  assert.equal(validTarget("dungeon","garden"),false);
  assert.equal(validTarget("raid",null),true);
  assert.equal(validTarget("daily_showdown","cos"),true);
  assert.equal(validTarget("showdown","cos"),false);
  assert.equal(LINK_TARGETS.raid.find(a=>a.id==="garden").source,"gos");
  for(const tier of [null,0,1,2147483647])assert.equal(validTier(tier),true);
  for(const tier of [-1,1.5,"1",2147483648,undefined])assert.equal(validTier(tier),false);
});
test("individual reward validation, defaults, and independent difficulty rules",async()=>{
  assert.deepEqual(defaultRewards("raid"),{multiplier:2,rolls:2,fresh:true});
  assert.equal(defaultRewards("dungeon").fresh,true);
  assert.equal(validRewards({category:"raid",...defaultRewards("raid")}),true);
  assert.equal(validRewards({category:"dungeon",...defaultRewards("dungeon")}),true);
  for(const override of [{multiplier:-1},{multiplier:Infinity},{rolls:2.5},{rolls:21},{fresh:1},{category:"strike"},{category:"exploration"}])
    assert.equal(validRewards({category:"raid",...defaultRewards("raid"),...override}),false);
  const sql=new DatabaseSync(":memory:");let db=adapter(sql);
  const initial=await readDestinyLinks(db);assert.equal(initial.payoutsEnabled,false);assert.equal(initial.policies,undefined);
  const mapping={hash:"123",tier:null,name:"Garden of Salvation",bungieCategory:"Raids",category:"raid",activityId:"garden",...defaultRewards("raid")};
  await saveDestinyMapping(db,mapping);
  await saveDestinyMapping(db,{...mapping,tier:3,multiplier:3,rolls:4});
  await saveDestinyMapping(db,{...mapping,hash:"321",tier:null,multiplier:1,rolls:1});
  db=adapter(sql);const saved=await readDestinyLinks(db);
  assert.equal(saved.mappings.length,3);
  assert.equal(saved.mappings.find(m=>m.hash==="123"&&m.tier===null).multiplier,2);
  assert.equal(saved.mappings.find(m=>m.hash==="123"&&m.tier===3).multiplier,3);
  assert.equal(saved.mappings.find(m=>m.hash==="123"&&m.tier===3).featured,undefined);
  await saveDestinyMapping(db,{...mapping,tier:3,activityId:null,multiplier:4});
  const edited=await readDestinyLinks(db);assert.equal(edited.mappings.length,3);
  assert.equal(edited.mappings.find(m=>m.hash==="123"&&m.tier===3).activity_id,null);
  await removeDestinyMapping(db,"123",3);assert.equal((await readDestinyLinks(db)).mappings.length,2);
  assert.equal((await readDestinyLinks(db)).payoutsEnabled,false);
  sql.close();
});
test("migration preserves existing mappings and per-category settings once; exploration stays archived",async()=>{
  const sql=new DatabaseSync(":memory:");
  sql.exec(`CREATE TABLE d2_reward_links(hash TEXT PRIMARY KEY,name TEXT,bungie_category TEXT,category TEXT,activity_id TEXT,updated_at TEXT);
    CREATE TABLE d2_reward_policies(category TEXT PRIMARY KEY,multiplier REAL,rolls INTEGER,fresh INTEGER,updated_at TEXT);
    INSERT INTO d2_reward_links VALUES('123','Garden','Raids','raid','garden','old'),('456','Patrol','Patrol','exploration','moon','old'),('789','Dungeon','Dungeons','dungeon',NULL,'old');
    INSERT INTO d2_reward_policies VALUES('raid',3,4,0,'old');`);
  let db=adapter(sql);
  const result=await readDestinyLinks(db);assert.equal(result.mappings.length,2);
  const raid=result.mappings.find(m=>m.hash==="123");
  assert.deepEqual([raid.tier,raid.multiplier,raid.rolls,raid.fresh,raid.featured],[null,3,4,false,undefined]);
  const dungeon=result.mappings.find(m=>m.hash==="789");
  assert.deepEqual([dungeon.multiplier,dungeon.rolls,dungeon.fresh,dungeon.featured],[1,1,true,undefined]);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_reward_links WHERE category='exploration'").get().n,1);
  sql.prepare("UPDATE d2_reward_links_v2 SET featured=1 WHERE hash=?").run("123");
  assert.equal((await readDestinyLinks(db)).mappings.find(m=>m.hash==="123").featured,undefined);
  await saveDestinyMapping(db,{hash:"123",tier:null,name:"Garden",bungieCategory:"Raids",category:"raid",activityId:"garden",multiplier:3,rolls:4,fresh:false});
  assert.equal(sql.prepare("SELECT featured FROM d2_reward_links_v2 WHERE hash=?").get("123").featured,0);
  await removeDestinyMapping(db,"123",null);
  db=adapter(sql);assert.equal((await readDestinyLinks(db)).mappings.length,1);
  sql.close();
});

test("all Ops categories expose their existing activity targets and shared-pool defaults",async()=>{
  const {ACTIVITIES}=await import("../src/worker/game/activities.ts");
  const {DESTINY_LINK_LABELS,opsCategoryForCatalogue}=await import("../src/shared/destiny-link-categories.ts");
  for(const [category,label,source] of [["solo_ops","Solo Ops","strike"],["fireteam_ops","Fireteam Ops","nf"],["arena_ops","Arena Ops","gm"]]){
    assert.equal(isLinkCategory(category),true);
    assert.equal(DESTINY_LINK_LABELS[category],label);
    assert.equal(opsCategoryForCatalogue(label),category);
    assert.deepEqual(LINK_TARGETS[category],Object.entries(ACTIVITIES[category]).map(([id,a])=>({id,name:a.name,source:a.weapon_source})));
    assert.ok(LINK_TARGETS[category].length>0);
    for(const target of LINK_TARGETS[category]){
      assert.equal(target.source,source);
      assert.equal(validTarget(category,target.id),true);
      assert.equal(validTarget("raid",target.id),false);
    }
    assert.equal(validTarget(category,null),true);
    assert.deepEqual(defaultRewards(category),{multiplier:1,rolls:1,fresh:false});
    assert.equal(validRewards({category,...defaultRewards(category)}),true);
  }
  assert.equal(opsCategoryForCatalogue("Misc"),"");
  assert.equal(opsCategoryForCatalogue("Pinnacle Ops"),"");
  assert.equal(validTarget("solo_ops",LINK_TARGETS.fireteam_ops[0].id),false);
  assert.equal(validTarget("arena_ops",LINK_TARGETS.solo_ops[0].id),false);
  assert.equal(isLinkCategory("exploration"),false);
});

test("Quickplay categories use explicit manifest evidence and separate same-name saved groups",async()=>{
  const {quickplayOpsCategory,activityLinkKey,activityLinkTitle,opsCategoryForCatalogue}=await import("../src/shared/destiny-link-categories.ts");
  const distinct=new Set();
  for(const name of ["Solo Ops","Fireteam Ops","Arena Ops"]){
    const category=opsCategoryForCatalogue(name);
    assert.equal(quickplayOpsCategory(["Quickplay",name,"All PvE"]),name);
    assert.equal(quickplayOpsCategory(["Quickplay","Strike"],["Play the "+name+" playlist"]),name);
    assert.equal(activityLinkTitle("Quickplay",category),"Quickplay — "+name);
    assert.equal(activityLinkTitle("Quickplay",name),"Quickplay — "+name);
    assert.equal(activityLinkTitle(name+" Quickplay",category),name+" Quickplay");
    assert.equal(activityLinkKey(name+" Quickplay",name),activityLinkKey("Quickplay",category));
    assert.equal(activityLinkKey("Quick Play: "+name,category),activityLinkKey("Quickplay",name));
    distinct.add(activityLinkKey("Quickplay",category));
  }
  assert.equal(distinct.size,3);
  assert.equal(quickplayOpsCategory(["Quickplay","Strike","All PvE"]),"");
  assert.equal(quickplayOpsCategory(["Quickplay","Solo Ops","Fireteam Ops"]),"");
  assert.equal(quickplayOpsCategory(["Quickplay","Solo Ops"],["Fireteam Ops or Arena Ops"]),"Solo Ops");
  assert.equal(quickplayOpsCategory(["Strike","Solo Ops"]),"");
  assert.equal(activityLinkTitle("Quickplay","Needs review"),"Quickplay — Ops category unverified");
  assert.equal(activityLinkTitle("Quickplay","Crucible Ops"),"Quickplay");
  assert.equal(activityLinkKey("The Inverted Spire","fireteam_ops"),"the inverted spire");
});
