import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {MOBILE_ACTIVITY_QUERY,SECRET_PRIORITY_SELECTOR,setLootHudLayer} from "../src/react-app/lib/lootHudLayer.ts";
const read=path=>readFileSync(new URL("../src/react-app/"+path,import.meta.url),"utf8");

function fakeHud({supported=true,open=true}={}){
 const attrs=new Map(open?[["popover","manual"]]:[]),classes=new Set(),calls=[];
 const host={
  classList:{toggle(name,on){if(on)classes.add(name);else classes.delete(name);}},
  matches(selector){assert.equal(selector,":popover-open");return open;},
  setAttribute(name,value){attrs.set(name,value);},
  removeAttribute(name){attrs.delete(name);if(name==="popover")open=false;},
  ...(supported?{
   showPopover(){calls.push("show");open=true;},
   hidePopover(){calls.push("hide");open=false;},
  }:{}),
 };
 return {host,attrs,classes,calls,isOpen:()=>open};
}
test("mobile protected secrets demote an active popover without destroying rewards, then restore it",()=>{
 const hud=fakeHud();
 setLootHudLayer(hud.host,true);
 assert.equal(hud.isOpen(),false);
 assert.equal(hud.attrs.has("popover"),false);
 assert.equal(hud.classes.has("is-behind-secret"),true);
 assert.deepEqual(hud.calls,["hide"]);
 // New rewards cannot put the HUD back over the secret.
 setLootHudLayer(hud.host,true,true);
 assert.deepEqual(hud.calls,["hide"]);
 setLootHudLayer(hud.host,false);
 assert.equal(hud.classes.has("is-behind-secret"),false);
 assert.equal(hud.attrs.get("popover"),"manual");
 assert.equal(hud.isOpen(),true);
 assert.deepEqual(hud.calls,["hide","show"]);
 // Desktop and other dialogs retain normal top-layer behavior.
 setLootHudLayer(hud.host,false);
 assert.deepEqual(hud.calls,["hide","show"]);
 setLootHudLayer(hud.host,false,true);
 assert.deepEqual(hud.calls,["hide","show","hide","show"]);
});
test("a mobile secret opened before loot arrives and a browser without popovers both stay beneath the modal",()=>{
 for(const supported of [true,false]){
  const hud=fakeHud({supported,open:false});
  setLootHudLayer(hud.host,true);
  assert.equal(hud.attrs.has("popover"),false);
  assert.equal(hud.classes.has("is-behind-secret"),true);
  assert.equal(hud.isOpen(),false);
  setLootHudLayer(hud.host,false);
  assert.equal(hud.classes.has("is-behind-secret"),false);
  assert.equal(hud.isOpen(),supported);
 }
});
test("mobile width and secret priority are scoped to full-screen activity modals",()=>{
 const modal=read("components/ActivityRunModal.tsx"),css=read("components/ActivityRunModal.css"),loot=read("components/ActivityLootOverlay.tsx"),lootCss=read("components/ActivityLootOverlay.css");
 assert.equal(MOBILE_ACTIVITY_QUERY,"(max-width: 720px)");
 assert.equal(SECRET_PRIORITY_SELECTOR,'.activity-run-backdrop[data-secret-priority="true"]');
 assert.match(modal,/data-secret-priority=\{!inline&&!!crawlRunId&&\(phase==="encounters"\|\|phase==="secret"\)&&\(result\?\.secret\?\.challenge\?\.type==="nether"\|\|result\?\.secret\?\.challenge\?\.type==="contest"\)/);
 assert.match(css,/@media\(max-width:720px\)\{\s*\.activity-run-backdrop\{padding:12px clamp\(24px,7vw,48px\)\}/);
 assert.match(css,/\.activity-run-backdrop>\.activity-run-modal\{[\s\S]*?max-height:calc\(100dvh - 24px\)/);
 assert.match(css,/\.activity-run-backdrop \.activity-run-nether-eye\{\s*width:44px;height:44px;padding:7px;touch-action:manipulation/);
 assert.match(loot,/setLootHudLayer\(hudHost,secretHasPriority\(\),reorder\)/);
 assert.match(loot,/attributeFilter:\["open","data-secret-priority"\]/);
 assert.match(loot,/mobile.addEventListener\("change",syncLayer\)/);
 assert.match(lootCss,/@media\(max-width:720px\)\{\s*#discordiny-loot-hud-root.is-behind-secret\{\s*position:fixed;inset:0;z-index:4999;pointer-events:none/);
 assert.match(lootCss,/#discordiny-loot-hud-root \*\{pointer-events:none!important\}/);
});

test("mobile result stamps hug their label instead of stretching across the Vanguard grid",()=>{
 const css=read("components/ActivityRunModal.css");
 assert.match(css,/\.activity-run-backdrop \.activity-run-stamp\{[^}]*width:max-content;max-width:100%;[^}]*justify-self:start;align-self:start;white-space:nowrap;[^}]*padding:5px 9px/);
});

test("mobile Guardian stats are content-sized and wrap on narrow screens",()=>{
 const css=read("components/ActivityRunModal.css");
 assert.match(css,/\.activity-run-backdrop \.activity-run-stats\{[^}]*display:flex;flex-wrap:wrap;width:fit-content;max-width:100%/);
 assert.match(css,/\.activity-run-backdrop \.activity-run-stats>div\{[^}]*flex:0 1 auto;min-width:0;max-width:100%;[^}]*overflow-wrap:anywhere/);
});
