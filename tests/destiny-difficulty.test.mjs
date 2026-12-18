import test from "node:test";
import assert from "node:assert/strict";
import {identifyDifficulty,difficultyOptions} from "../src/react-app/lib/destinyDifficulty.ts";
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
 assert.deepEqual(difficultyOptions("Dungeons").slice(0,2),["Standard","Master"]);
});
