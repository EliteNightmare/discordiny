import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {TOKEN_STORE_OFFERS,EXCHANGE_STORE_OFFERS,EXCHANGE_QUANTITY_PRESETS} from "../src/shared/weapon-tokens.ts";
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
test("Exchange Store organizes material tiles, shows total costs and supports bulk/custom quantities",()=>{
  const source=read("src/react-app/components/TokenStore.tsx"),css=read("src/react-app/components/TokenStore.css");
  const header=source.slice(source.indexOf('<header className="token-store-header">'),source.indexOf('</header>'));
  assert.ok(header.indexOf("token-store-balance")>=0&&header.indexOf("token-store-balance")<header.indexOf("token-store-close"));
  assert.deepEqual(EXCHANGE_QUANTITY_PRESETS,[1,10,25,50,100]);
  assert.equal(EXCHANGE_STORE_OFFERS.length,9);
  assert.deepEqual(EXCHANGE_STORE_OFFERS.filter(offer=>offer.group==="materials").map(offer=>offer.inputs.map(input=>input.amount)),[[10,5000],[7,10000],[14,15000],[2,10000],[2,10000]]);
  assert.match(source,/getMaterialIcon\(offer.material\)/);
  assert.match(source,/onClick=\{\(\)=>select\(offer\)\}/);
  assert.match(source,/EXCHANGE_QUANTITY_PRESETS.map/);
  assert.match(source,/preset==="custom"/);
  assert.match(source,/quantity\*input.amount/);
  assert.match(source,/quantity\*selected.amount/);
  assert.match(source,/disabled=\{busy\|\|loadingWallet\|\|!affordable\}/);
  assert.match(source,/body:JSON.stringify\(\{offerId:selected.id,quantity\}\)/);
  assert.match(css,/\.exchange-offer-grid\{display:grid/);
  assert.match(css,/\.exchange-store-layout\{grid-template-columns:minmax\(0,1fr\)/);
  assert.match(css,/body:has\(\.token-store-dialog\[open\]\) #discordiny-loot-hud-root \.activity-loot-batch-rail\{top:auto;bottom:/);
  assert.match(css,/prefers-reduced-motion:reduce/);
});
