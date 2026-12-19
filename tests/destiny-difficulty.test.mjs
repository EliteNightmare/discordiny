import test from "node:test";
import assert from "node:assert/strict";
import {identifyDifficulty,difficultyOptions,isEndgameCategory,activityVerificationStatus} from "../src/react-app/lib/destinyDifficulty.ts";
test("selection screen difficulty names are preferred over shared reference names",()=>{
 assert.equal(identifyDifficulty({selectionScreenDisplayProperties:{name:"Master"}},{displayProperties:{name:"Dungeon: Normal"}},"Dungeons"),"Master");
 assert.equal(identifyDifficulty({selectionScreenDisplayProperties:{name:"Standard"}},undefined,"Dungeons"),"Standard");
 assert.equal(identifyDifficulty({displayProperties:{name:"Warlord's Ruin (Master)"}},undefined,"Dungeons"),"Master");
 assert.equal(identifyDifficulty({originalDisplayProperties:{name:"Garden of Salvation: Normal"}},undefined,"Raids"),"Standard");
 assert.equal(identifyDifficulty({displayProperties:{name:"The Coil: Expert"}},undefined,"Pinnacle Ops"),"Expert");
});
test("generic launch modes and uncertain difficulty evidence are never guessed",()=>{
 assert.equal(identifyDifficulty({displayProperties:{name:"The Coil: Customize"}},undefined,"Pinnacle Ops"),null);
 assert.equal(identifyDifficulty({displayProperties:{name:"The Coil: Matchmade"}},undefined,"Pinnacle Ops"),null);
 assert.equal(identifyDifficulty({displayProperties:{name:"Dungeon: Master"}},{displayProperties:{name:"Dungeon: Normal"}},"Dungeons"),null);
 assert.deepEqual(difficultyOptions("Dungeons").slice(0,2),["Standard","Advanced"]);
});

test("endgame catalogue inclusion is not dependent on rotation or detection",()=>{
 assert.equal(isEndgameCategory("Raids"),true);
 assert.equal(isEndgameCategory("Dungeons"),true);
 assert.equal(isEndgameCategory("Fireteam Ops"),false);
});
test("verification statuses distinguish missing identity, catalogue evidence, and difficulty",()=>{
 assert.equal(activityVerificationStatus("Raids",0,0,0,1),"Not yet detected");
 assert.equal(activityVerificationStatus("Raids",2,0,1,1),"Difficulty not confirmed");
 assert.equal(activityVerificationStatus("Dungeons",3,1,0,0),"Difficulty confirmed");
 assert.equal(activityVerificationStatus("Raids",3,1,0,1),"Some difficulties pending");
 assert.equal(activityVerificationStatus("Needs review",3,1,0,0),"Activity identity unresolved");
});

test("owner-confirmed PGCR tiers override ambiguous or misleading Manifest names",()=>{
 const labels=["Standard","Advanced","Expert","Master","Grandmaster","Ultimate"];
 for(const [index,label] of labels.entries()){
  assert.equal(identifyDifficulty(undefined,undefined,"Fireteam Ops",index+6),label);
  assert.equal(identifyDifficulty({displayProperties:{name:"The Warrior: Customize"}},undefined,"Pinnacle Ops",index+6),label);
  assert.equal(identifyDifficulty({selectionScreenDisplayProperties:{name:"Master"}},undefined,"Dungeons",index+6),label);
 }
 for(const tier of [null,undefined,5,12,6.5,"9"]){
  assert.equal(identifyDifficulty({displayProperties:{name:"The Warrior: Customize"}},undefined,"Fireteam Ops",tier),null);
 }
 assert.deepEqual(difficultyOptions("Dungeons").slice(0,6),labels);
 assert.deepEqual(difficultyOptions("Fireteam Ops").slice(0,6),labels);
});
