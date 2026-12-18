import test from "node:test";
import assert from "node:assert/strict";
import { activityFeedRows } from "../src/worker/game/activity-feed.ts";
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
