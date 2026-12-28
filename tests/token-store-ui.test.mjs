import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {TOKEN_STORE_OFFERS} from "../src/shared/weapon-tokens.ts";
import {mergeMaterialNotices,materialNoticePhase,MATERIAL_IDLE_MS} from "../src/react-app/lib/lootMaterialFeed.ts";
const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");

test("material exchanges publish one confirmed receipt to the shared loot HUD, never the wallet total",()=>{
  const source=read("src/react-app/components/TokenStore.tsx");
  const success=source.indexOf('if(!response.ok||!("success" in result)||!result.success)throw Error');
  const notify=source.indexOf('showActivityLoot({weapons:[],materials:{[result.material]:result.amount},xp:0,source:"Token Store",origin:"discordiny"},()=>{});');
  assert.ok(success>=0&&notify>success);
  assert.equal((source.match(/showActivityLoot\(/g)||[]).length,1);
  assert.ok(notify<source.indexOf("}catch(e){setError",success));
  assert.match(source,/onExchange\(result\);/);
  assert.match(source,/if\(typeof result.balance==="number"\)onBalance\(result.balance\)/);
  assert.match(source,/if\(pending.current\|\|balance<offer.cost\)return/);
});

test("Token Store receipts merge per material and reset the existing activity loot timeout",()=>{
  const [core,prism]=TOKEN_STORE_OFFERS;
  let notices=mergeMaterialNotices([],{id:1,materials:{[core.material]:core.amount},source:"Token Store",origin:"discordiny"},0);
  notices=mergeMaterialNotices(notices,{id:2,materials:{[core.material]:core.amount},source:"Token Store",origin:"discordiny"},MATERIAL_IDLE_MS-10);
  notices=mergeMaterialNotices(notices,{id:3,materials:{[prism.material]:prism.amount},source:"Token Store",origin:"discordiny"},MATERIAL_IDLE_MS);
  assert.equal(notices.length,2);
  assert.equal(notices[0].amount,1000);
  assert.equal(notices[1].amount,350);
  assert.equal(notices[0].goldRevision,null);
  assert.equal(notices[0].latestSource,"Token Store");
  assert.equal(materialNoticePhase(notices[0],MATERIAL_IDLE_MS),"visible");
});
test("store header uses a compact unlabeled wallet before close and offers have individual material artwork and token costs",()=>{
  const source=read("src/react-app/components/TokenStore.tsx"),css=read("src/react-app/components/TokenStore.css");
  const header=source.slice(source.indexOf('<header className="token-store-header">'),source.indexOf('</header>'));
  assert.ok(header.indexOf("token-store-balance")>=0&&header.indexOf("token-store-balance")<header.indexOf("token-store-close"));
  assert.match(header,/alt="Weapon Tokens"\/><strong>\{balance.toLocaleString\(\)\}<\/strong>/);
  assert.doesNotMatch(header,/<small>WEAPON TOKENS<\/small>/);
  assert.match(source,/data-material=\{offer.id\}/);
  assert.match(source,/getMaterialIcon\(offer.material\)/);
  assert.match(source,/\+\{offer.amount.toLocaleString\(\)\}/);
  assert.match(source,/token-store-exchange-price.*\{offer.cost\}/);
  const rows=source.slice(source.indexOf("TOKEN_STORE_OFFERS.map"),source.indexOf('className="token-store-feedback"'));
  assert.match(rows,/<button key=\{offer.id\} type="button" className="token-store-offer token-store-exchange"/);
  assert.match(rows,/disabled=\{!!busy\|\|balance<offer.cost\} onClick=\{\(\)=>void exchange\(offer\)\}/);
  assert.ok(rows.indexOf("token-store-exchange-price")<rows.indexOf("token-store-exchange-arrow"));
  assert.ok(rows.indexOf("token-store-exchange-arrow")<rows.indexOf("token-store-ware"));
  assert.match(css,/\.token-store-offers\{display:grid;grid-template-columns:minmax\(0,1fr\)/);
  for(const offer of TOKEN_STORE_OFFERS)assert.ok(css.includes('data-material="'+offer.id+'"'));
  assert.match(css,/body:has\(\.token-store-dialog\[open\]\) #discordiny-loot-hud-root \.activity-loot-batch-rail\{top:auto;bottom:/);
  assert.match(css,/prefers-reduced-motion:reduce/);
});
