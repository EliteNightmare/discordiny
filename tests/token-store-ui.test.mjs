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
test("Exchange Store groups tiles by received material and source, with only 1, 10, 100 and custom quantities",()=>{
  const source=read("src/react-app/components/TokenStore.tsx"),css=read("src/react-app/components/TokenStore.css");
  const header=source.slice(source.indexOf('<header className="token-store-header">'),source.indexOf('</header>'));
  assert.ok(header.indexOf("token-store-balance")>=0&&header.indexOf("token-store-balance")<header.indexOf("token-store-close"));
  assert.deepEqual(EXCHANGE_QUANTITY_PRESETS,[1,10,100]);
  assert.equal(EXCHANGE_STORE_OFFERS.length,9);
  assert.deepEqual(EXCHANGE_STORE_OFFERS.filter(offer=>offer.group==="materials").map(offer=>offer.inputs.map(input=>input.amount)),[[10,5000],[7,10000],[14,15000],[2,10000],[2,10000]]);
  assert.match(source,/const quantities=\[\.\.\.EXCHANGE_QUANTITY_PRESETS,"custom"\]/);
  assert.match(source,/materialSections.map\(material=>/);
  assert.match(source,/EXCHANGE_STORE_OFFERS.filter\(offer=>offer.material===material\).map/);
  assert.match(source,/quantities.map\(quantity=>/);
  assert.match(source,/exchange-vendor-source-label/);
  assert.doesNotMatch(source,/exchange-tile-source/);
  assert.match(source,/getMaterialIcon\(offer.material\)/);
  assert.match(source,/format\(offer.amount\*quantity\)/);
  assert.match(source,/quantity\*input.amount/);
  assert.match(source,/onPointerEnter=\{e=>\{if\(e.pointerType!=="touch"\)inspect/);
  assert.match(source,/role="tooltip"/);
  assert.match(source,/onClick=\{e=>clickTile\(e,offer,quantity\)\}/);
  assert.match(source,/void exchange\(offer,quantity,key\)/);
  assert.match(source,/if\(touch&&touchArmed.current!==key\)/);
  assert.match(source,/onScrollCapture=\{\(\)=>\{if\(!customOffer\)dismissTooltip/);
  assert.doesNotMatch(source,/createExchangeHold|beginHold|holdingStyle/);
  assert.match(source,/body:JSON.stringify\(\{offerId:offer.id,quantity\}\)/);
  assert.match(source,/value=\{custom\} disabled=\{busy\}/);
  assert.match(source,/onClick=\{\(\)=>void exchange\(customOffer,customQuantity,CUSTOM_PURCHASE\)\}/);
  assert.match(css,/\.exchange-offer-grid\{display:grid/);
  assert.match(css,/\.exchange-vendor-tooltip\{position:fixed;[^}]*pointer-events:none/);
  assert.match(css,/exchange-purchase-flash/);
  assert.match(css,/\.exchange-vendor-groups\{grid-template-columns:minmax\(0,1fr\)/);
  assert.match(css,/body:has\(\.token-store-dialog\[open\]\) #discordiny-loot-hud-root \.activity-loot-batch-rail\{top:auto;bottom:/);
  assert.match(css,/prefers-reduced-motion:reduce/);
});
test("A confirmed click flashes its own tile (including repeated purchases) and failed exchanges do not flash",()=>{
  const source=read("src/react-app/components/TokenStore.tsx"),css=read("src/react-app/components/TokenStore.css");
  const validation=source.indexOf('if(!response.ok||!("success" in result)||!result.success)throw Error');
  const flash=source.indexOf('setPurchaseFlash({key,revision:++flashRevision.current});');
  assert.ok(validation>=0&&flash>validation);
  assert.ok(flash<source.indexOf("}catch(e){setError",validation));
  assert.match(source,/purchaseFlash\?\.key===key\?<span key=\{purchaseFlash.revision\}/);
  assert.match(css,/\.exchange-purchase-flash\{[^}]*pointer-events:none;[^}]*background:#fff;[^}]*animation:exchange-purchase-flash/);
  assert.match(css,/@keyframes exchange-purchase-flash\{0%\{opacity:1\}[^]*100%\{opacity:0\}/);
});

test("unaffordable offers stay visibly dimmed when inspected without dimming a confirmed purchase flash",()=>{
 const source=read("src/react-app/components/TokenStore.tsx"),css=read("src/react-app/components/TokenStore.css");
 assert.match(css,/\.exchange-tile\[data-affordable="false"\] \.exchange-tile-image\{filter:brightness\(\.40\)/);
 assert.doesNotMatch(source,/exchange-vendor-hint|Tap again to exchange|Click to exchange/);
 assert.match(source,/Insufficient resources/);
 assert.match(source,/aria-disabled=\{busy\|\|loadingWallet\|\|\(!isCustom&&!affordable\)\}/);
});
