import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {TOKEN_STORE_OFFERS,EXCHANGE_STORE_OFFERS,EXCHANGE_QUANTITY_PRESETS} from "../src/shared/weapon-tokens.ts";
import {createExchangeHold,EXCHANGE_HOLD_MS} from "../src/react-app/lib/exchangeHold.ts";
import {mergeMaterialNotices,materialNoticePhase,MATERIAL_IDLE_MS} from "../src/react-app/lib/lootMaterialFeed.ts";
const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");

test("material exchanges publish one confirmed receipt to the shared loot HUD, never the wallet total",()=>{
  const source=read("src/react-app/components/TokenStore.tsx");
  const success=source.indexOf('if(!response.ok||!("success" in result)||!result.success)throw Error');
  const notify=source.indexOf('showActivityLoot({weapons:[],materials:{[result.material]:result.amount},xp:0,source:"Exchange Store",origin:"discordiny"},()=>{});');
  assert.ok(success>=0&&notify>success);
  assert.equal((source.match(/showActivityLoot\(/g)||[]).length,1);
  assert.ok(notify<source.indexOf("}catch(e){setError",success));
  assert.match(source,/onWallet\(\{balance:result.balance,currencies:result.currencies,upgradeMaterials:result.upgradeMaterials\}\)/);
  assert.match(source,/if\(pending.current\|\|loadingWallet\|\|!affordable\)return/);
});

test("Exchange Store receipts merge per material and reset the existing activity loot timeout",()=>{
  const [core,prism]=TOKEN_STORE_OFFERS;
  let notices=mergeMaterialNotices([],{id:1,materials:{[core.material]:core.amount},source:"Exchange Store",origin:"discordiny"},0);
  notices=mergeMaterialNotices(notices,{id:2,materials:{[core.material]:core.amount},source:"Exchange Store",origin:"discordiny"},MATERIAL_IDLE_MS-10);
  notices=mergeMaterialNotices(notices,{id:3,materials:{[prism.material]:prism.amount},source:"Exchange Store",origin:"discordiny"},MATERIAL_IDLE_MS);
  assert.equal(notices.length,2);
  assert.equal(notices[0].amount,1000);
  assert.equal(notices[1].amount,350);
  assert.equal(notices[0].goldRevision,null);
  assert.equal(notices[0].latestSource,"Exchange Store");
  assert.equal(materialNoticePhase(notices[0],MATERIAL_IDLE_MS),"visible");
});
test("Exchange Store gives every offer a tile in each bulk section and a custom quantity dialog",()=>{
  const source=read("src/react-app/components/TokenStore.tsx"),css=read("src/react-app/components/TokenStore.css");
  const header=source.slice(source.indexOf('<header className="token-store-header">'),source.indexOf('</header>'));
  assert.ok(header.indexOf("token-store-balance")>=0&&header.indexOf("token-store-balance")<header.indexOf("token-store-close"));
  assert.deepEqual(EXCHANGE_QUANTITY_PRESETS,[1,10,25,50,100]);
  assert.equal(EXCHANGE_STORE_OFFERS.length,9);
  assert.deepEqual(EXCHANGE_STORE_OFFERS.filter(offer=>offer.group==="materials").map(offer=>offer.inputs.map(input=>input.amount)),[[10,5000],[7,10000],[14,15000],[2,10000],[2,10000]]);
  assert.match(source,/const quantities=\[\.\.\.EXCHANGE_QUANTITY_PRESETS,"custom"\]/);
  assert.match(source,/quantities.map\(quantity=>/);
  assert.match(source,/getMaterialIcon\(offer.material\)/);
  assert.match(source,/format\(offer.amount\*quantity\)/);
  assert.match(source,/quantity\*input.amount/);
  assert.match(source,/onPointerEnter=\{e=>\{if\(e.pointerType!=="touch"\)inspect/);
  assert.match(source,/role="tooltip"/);
  assert.match(source,/onPointerDown=\{e=>\{inspect\(offer,quantity,e.currentTarget\);if\(!isCustom\)pointerDown/);
  assert.match(source,/onClick=\{e=>\{if\(isCustom\)chooseCustom\(offer,e.currentTarget\);else inspect/);
  assert.match(source,/hold.current\?\.begin\(key,\(\)=>void exchange\(offer,quantity\)\)/);
  assert.match(source,/onPointerCancel=\{e=>pointerEnd/);
  assert.match(source,/onLostPointerCapture=\{e=>pointerEnd/);
  assert.match(source,/onScrollCapture=\{\(\)=>\{if\(!customOffer\)\{cancelHold/);
  assert.match(source,/event.repeat/);
  assert.match(source,/onKeyUp=\{e=>keyUp/);
  assert.match(source,/body:JSON.stringify\(\{offerId:offer.id,quantity\}\)/);
  assert.match(source,/value=\{custom\} disabled=\{busy\}/);
  assert.match(source,/pointerDown\(e,customOffer,customQuantity,CUSTOM_HOLD\)/);
  assert.match(css,/\.exchange-offer-grid\{display:grid/);
  assert.match(css,/\.exchange-vendor-tooltip\{position:fixed;[^}]*pointer-events:none/);
  assert.match(css,/exchange-hold-fill/);
  assert.match(css,/\.exchange-vendor-groups\{grid-template-columns:minmax\(0,1fr\)/);
  assert.match(css,/body:has\(\.token-store-dialog\[open\]\) #discordiny-loot-hud-root \.activity-loot-batch-rail\{top:auto;bottom:/);
  assert.match(css,/prefers-reduced-motion:reduce/);
});
test("A hold submits exactly once, releasing early or moving away cancels it, and stale callbacks cannot buy",()=>{
  const scheduled=[],states=[],purchases=[];
  let token=0;
  const clock={schedule(callback,delay){assert.equal(delay,EXCHANGE_HOLD_MS);const run={id:++token,callback,canceled:false};scheduled.push(run);return run.id;},clear:id=>{scheduled.find(run=>run.id===id).canceled=true;}};
  const hold=createExchangeHold(key=>states.push(key),clock);
  assert.equal(hold.begin("prism:10",()=>purchases.push("prism:10")),true);
  assert.equal(hold.begin("alloy:50",()=>purchases.push("alloy:50")),false);
  assert.equal(hold.cancel("alloy:50"),false);
  assert.deepEqual(purchases,[]);
  assert.equal(hold.cancel("prism:10"),true);
  assert.equal(scheduled[0].canceled,true);
  scheduled[0].callback(); // even a queued canceled timer is harmless
  assert.deepEqual(purchases,[]);
  assert.equal(hold.begin("custom-confirm",()=>purchases.push("custom-confirm")),true);
  scheduled[1].callback();
  scheduled[1].callback();
  assert.deepEqual(purchases,["custom-confirm"]);
  assert.equal(hold.cancel("custom-confirm"),false);
  assert.equal(hold.begin("alloy:50",()=>purchases.push("alloy:50")),true);
  hold.cancel(); // scrolling, blur, closing or lost pointer capture
  scheduled[2].callback();
  assert.deepEqual(purchases,["custom-confirm"]);
  assert.deepEqual(states,["prism:10",null,"custom-confirm",null,"alloy:50",null]);
});
