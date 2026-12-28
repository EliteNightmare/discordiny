import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { activityFeedRows,describeFeedOrigin,explorationFeedType } from "../src/worker/game/activity-feed.ts";
import { groupFeedEvents } from "../src/react-app/lib/groupFeedEvents.ts";

test("multiple weapon drops are published and grouped without adding completions", () => {
  const rows=activityFeedRows([
    {dropped:true,name:"First",adept:false},
    {dropped:true,name:"Second (Adept)",adept:true},
    {dropped:false,name:null,adept:false},
  ]);
  assert.deepEqual(rows,[{result:"CLEAR",name:"First",adept:0},{result:"DROP",name:"Second (Adept)",adept:1}]);
  assert.equal(rows.filter(row=>["CLEAR","WIPE"].includes(row.result)).length,1);
  const events=rows.map((row,index)=>({id:index+1,player:"Player",activity:"Empire Hunt",activityType:"infiltration",createdAt:"2026-12-18 00:00:00",result:row.result,weapon:{name:row.name,adept:!!row.adept}})).reverse();
  const grouped=groupFeedEvents(events);
  assert.equal(grouped.length,1);
  assert.deepEqual(grouped[0].drops.map(weapon=>weapon.name),["Second (Adept)","First"]);
});
test("no drops still gives one completion and single drops keep their result",()=>{
  assert.deepEqual(activityFeedRows([]),[{result:"CLEAR",name:null,adept:0}]);
  assert.deepEqual(activityFeedRows([{dropped:true,name:"Weapon",adept:false}],"WIPE"),[{result:"WIPE",name:"Weapon",adept:0}]);
});

test("tracked weapon drops keep their category but cannot merge into a website drop",async()=>{
  const {destinyFeedType,describeFeedOrigin}=await import("../src/worker/game/activity-feed.ts");
  const row={user_id:1,activity_type:"showdown",activity_name:"Crown of Sorrow",result:"DROP",weapon_name:"Rifle",created_at:"2026-12-21 10:00:00"};
  const website=describeFeedOrigin(row);
  const destiny=describeFeedOrigin({...row,activity_type:destinyFeedType("daily_showdown")});
  assert.deepEqual(website,{activityType:"showdown",origin:"discordiny"});
  assert.deepEqual(destiny,{activityType:"showdown",origin:"destiny2"});
  const base={player:"Guardian",activity:row.activity_name,createdAt:row.created_at,weapon:{name:"Rifle",adept:false}};
  assert.equal(groupFeedEvents([{...base,id:1,...website},{...base,id:2,...destiny},{...base,id:3,...destiny,weapon:{name:"Other",adept:false}}]).length,2);
});
test("older in-game drops are identified only by the matching confirmed paid receipt",async()=>{
  const {describeFeedOrigin}=await import("../src/worker/game/activity-feed.ts");
  const row={user_id:1,activity_type:"raid",activity_name:"Raid",result:"DROP",weapon_name:"Rifle",created_at:"2026-12-21 10:00:00"};
  const paid={user_id:1,category:"raid",name:"Raid",weapon:"Rifle",paid_at:"2026-12-21T10:00:01.100Z"};
  assert.equal(describeFeedOrigin(row,[paid]).origin,"destiny2");
  for(const changed of [{user_id:2},{weapon:"Other"},{category:"dungeon"},{name:"Other"},{paid_at:"2026-12-21T11:00:00Z"}])assert.equal(describeFeedOrigin(row,[{...paid,...changed}]).origin,"discordiny");
  assert.equal(describeFeedOrigin({...row,result:"CLEAR"},[paid]).origin,"discordiny");
});

test("Vault purchases are grouped only with other purchases and labelled separately on both feeds",()=>{
  const row={user_id:1,activity_type:"weapon_purchase",activity_name:"Vault · Weapon Tokens",result:"PURCHASE",weapon_name:"Rifle",created_at:"2026-12-22 12:00:00"};
  const purchase=describeFeedOrigin(row);
  assert.deepEqual(purchase,{activityType:"weapon_purchase",origin:"discordiny"});
  const base={player:"Guardian",activity:row.activity_name,createdAt:row.created_at,weapon:{name:"Rifle",adept:false}};
  const events=[{...base,id:1,...purchase},{...base,id:2,...purchase,weapon:{name:"Other (Adept)",adept:true}},{...base,id:3,activityType:"raid",origin:"discordiny"}];
  assert.deepEqual(groupFeedEvents(events).map(e=>[e.activityType,e.drops.length]),[["weapon_purchase",2],["raid",1]]);
  for(const page of ["Activities","Profile"]){
    const src=readFileSync(new URL("../src/react-app/pages/"+page+".tsx",import.meta.url),"utf8");
    assert.match(src,/event.activityType==="weapon_purchase"\?.*WEAPON PURCHASES.*WEAPON PURCHASE/);
  }
});

test("exploration announcements bundle every weapon of one genuine claim across destinations, not other claims",()=>{
  const base={player:"Guardian",avatarUrl:"avatar",createdAt:"2026-12-23 09:00:00",result:"DROP"};
  const event=(id,bundle,activity,name,player="Guardian")=>({...base,id,player,activity,weapon:{name,adept:false},...describeFeedOrigin({user_id:1,activity_type:explorationFeedType(bundle),activity_name:activity,result:"DROP",weapon_name:name,created_at:base.createdAt})});
  const events=[event(8,"claim-a","Exploration: EDZ","A"),event(7,"claim-b","Exploration: Nessus","B"),event(6,"claim-a","Exploration: Moon","C"),{...base,id:5,activity:"Vault",activityType:"weapon_purchase",weapon:{name:"D",adept:false}},event(4,"claim-c","Exploration: EDZ","E","Other"),event(3,"claim-a","Exploration: Europa","F")];
  const grouped=groupFeedEvents(events);
  assert.deepEqual(grouped.map(row=>[row.activity,row.drops.map(w=>w.name)]),[["Exploration",["A","C","F"]],["Exploration",["B"]],["Vault",["D"]],["Exploration",["E"]]]);
  assert.ok(grouped.filter(row=>row.activity==="Exploration").every(row=>row.activityType==="exploration"&&row.origin==="discordiny"));
  const old=events.slice(0,2).map(({bundleId,...row})=>row);
  assert.equal(groupFeedEvents(old).length,1,"legacy adjacent destination drops bundle together");
  for(const name of ["Activities","Profile"]){
    const src=readFileSync(new URL("../src/react-app/pages/"+name+".tsx",import.meta.url),"utf8");
    assert.ok(src.includes("DESTINATION DROPS"));
  }
});

test("identical announcement names never merge drops from different player IDs, including exploration bundles",()=>{
  const base={player:"Guardian",avatarUrl:"same",createdAt:"2026-12-23 09:00:00",activity:"Exploration",activityType:"exploration",weapon:{name:"A",adept:false}};
  for(const bundleId of [undefined,"same-claim"]){
    const events=[{...base,id:1,playerId:20,bundleId},{...base,id:2,playerId:21,bundleId},{...base,id:3,playerId:21,bundleId,player:"Renamed",weapon:{name:"B",adept:false}}];
    assert.deepEqual(groupFeedEvents(events).map(e=>[e.playerId,e.drops.length]),[[20,1],[21,2]]);
  }
  for(const page of ["Activities","Profile"]){
    const source=readFileSync(new URL("../src/react-app/pages/"+page+".tsx",import.meta.url),"utf8");
    assert.equal((source.match(/<FeedPlayerLink playerId=\{event.playerId\}/g)||[]).length,2);
    assert.ok(source.includes("<PlayerProfileViewer initialPlayerId={profileViewer.playerId}"));
  }
  const worker=readFileSync(new URL("../src/worker/index.ts",import.meta.url),"utf8");
  assert.ok(worker.includes("playerId: event.user_id"));
  assert.ok(worker.includes("global_weapon_feed_v10"));
});
