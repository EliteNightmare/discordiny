import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {Hono} from "hono";
import {readFileSync} from "node:fs";
import {COSMODROME_SIMULATOR_NAMES,COSMODROME_SVG_NAMES,simulatorSvgKey,defaultSimulatorLayout,readSimulatorLayout,clampSimulatorPoint,readSharedSimulatorLayouts,normalizeSimulatorRotation,normalizeSimulatorSize,simulatorWeaponGeometry,simulatorCombinedWeaponGeometry,simulatorFocusTransform,simulatorVariantPane,toggleSimulatorFavorite,simulatorInspectionKey,readSimulatorInspections,simulatorUninspectedWeapons,simulatorUninspectedSourceCounts,simulatorCountUninspectedSources,applySimulatorAction,SIMULATOR_MAX_MASTERWORK,simulatorSvgCandidates,simulatorLayoutKey,simulatorSlotSize,buildSimulatorWeapons,buildSimulatorOverview,simulatorDisplayWeapons,SIMULATOR_SOURCES} from "../src/shared/vault-simulator.ts";
import {removeSimulatorBackdrop,COSMODROME_BACKGROUND_PATH_HASHES} from "../src/worker/game/vault-simulator-art.ts";
import {hitShapeFromAlpha,iconHitShape,weaponOutlineCut,sampleWeaponHitShape} from "../src/react-app/lib/weapon-hit-shape.ts";
import {createSimulatorArtCache} from "../src/react-app/lib/simulator-art-cache.ts";
import {registerVaultSimulatorRoutes} from "../src/worker/vault-simulator.routes.ts";

const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const fixture=()=>{
 const sql=new DatabaseSync(":memory:");sql.exec("CREATE TABLE weapons(name TEXT,source TEXT,rarity TEXT,activity_type TEXT); CREATE TABLE player_weapons(user_id INTEGER,weapon_name TEXT,masterwork INTEGER); CREATE TABLE player_currencies(user_id INTEGER,currency_name TEXT,amount INTEGER); CREATE TABLE player_upgrade_materials(user_id INTEGER,material_name TEXT,amount INTEGER)");
 for(const name of COSMODROME_SIMULATOR_NAMES)sql.prepare("INSERT INTO weapons VALUES(?,?,?,?)").run(name,"cosmodrome","Legendary","destination");
 sql.prepare("INSERT INTO player_weapons VALUES(?,?,?)").run(7,COSMODROME_SVG_NAMES[0],14);
 sql.prepare("INSERT INTO player_weapons VALUES(?,?,?)").run(1,COSMODROME_SVG_NAMES[1],77);
 sql.exec("CREATE TABLE vault_weapon_favorites (user_id INTEGER,weapon_name TEXT,created_at TEXT); CREATE TABLE global_activity_feed (id INTEGER PRIMARY KEY,user_id INTEGER,weapon_name TEXT,result TEXT,activity_type TEXT,created_at TEXT); CREATE INDEX idx_vault_feed_latest_v1 ON global_activity_feed(user_id,lower(trim(weapon_name)),julianday(created_at) DESC,id DESC) WHERE weapon_name IS NOT NULL AND UPPER(result) IN ('CLEAR','WIPE','DROP') AND activity_type NOT IN ('masterwork','legendary_achievement','exotic_achievement','achievement_reset')");
 sql.prepare("INSERT INTO vault_weapon_favorites VALUES(?,?,?)").run(7,COSMODROME_SVG_NAMES[0],"2026-12-28");
 sql.prepare("INSERT INTO global_activity_feed VALUES(1,?,?,?,?,?)").run(7,COSMODROME_SVG_NAMES[0],"DROP","exploration","2026-12-28T17:00:00Z");
 for(const [name,source] of [["Fatebringer","vog"],["Fatebringer (Timelost)","vog"],["Zaouli's Bane (Harrowed)","kf"],["Agape","sieve"],["Patrol Test","strike"],["Fishing Test","fishing"],["Retired Test","elivagar"]])sql.prepare("INSERT INTO weapons VALUES(?,?,?,?)").run(name,source,"Legendary","activity");
 sql.prepare("INSERT INTO player_weapons VALUES(?,?,?)").run(7,"Fatebringer (Timelost)",33);
 const queries=[],objects=[];
 const DB={prepare(query){queries.push(query);let args=[];return{bind(...values){args=values;return this;},async all(){return {results:sql.prepare(query).all(...args)};}};}};
 const ASSETS_BUCKET={async get(key){objects.push(key);if(key.startsWith("weapons/Dreaming City/"))return null;return {async text(){return key==="weapons/sieve/Agape.svg"?'<svg viewBox="0 0 100 100"><rect width="100%" height="100%" fill="#999999"/><path d="M20 20L80 60L30 70Z"/></svg>':"<svg xmlns='http://www.w3.org/2000/svg'/>";}};}};
 const app=new Hono(),ids=new WeakMap(),owners=new WeakSet();
 app.use("*",async(c,next)=>{const uid=Number(c.req.header("X-Test-User"));if(uid>0)ids.set(c.req.raw,uid);if(uid===7)owners.add(c.req.raw);await next();});
 registerVaultSimulatorRoutes(app,r=>ids.get(r)??null,r=>owners.has(r));
 const request=(path,uid=7,env="beta",method="GET")=>app.request("https://beta.discordiny.com/api/game/vault/simulator/"+path,{method,headers:{"X-Test-User":String(uid)}},{DB,ASSETS_BUCKET,DISCORDINY_ENV:env});
 return {sql,queries,objects,request};
};
test("preview route checks authenticated Beta access and exposes all configured collections and canonical variant families without balances",async()=>{
 const {sql,queries,objects,request}=fixture();
 
 assert.equal((await request("preview",0)).status,403);
 assert.equal((await request("preview",7,"production")).status,404);
 assert.equal((await request("weapon?name="+encodeURIComponent(COSMODROME_SVG_NAMES[0]),0)).status,403);
 assert.equal(queries.length,0);assert.equal(objects.length,0);
 const response=await request("preview");assert.equal(response.status,200);assert.match(response.headers.get("cache-control"),/no-store/);
 const data=await response.json();assert.equal(data.canEditLayout,true);assert.equal(data.weapons.length,11);
 assert.equal(data.weapons.filter(w=>w.source==="cosmodrome").length,6);
 assert.equal(data.weapons.find(w=>w.source==="vog").variantSuffix,"Timelost");
 assert.deepEqual(data.weapons.find(w=>w.source==="vog").adept,{owned:true,masterwork:33});
 assert.equal(data.weapons.find(w=>w.source==="kf").variantSuffix,"Harrowed");
 assert.ok(data.weapons.some(w=>w.source==="strike"));assert.ok(data.weapons.some(w=>w.source==="fishing"));assert.ok(!data.weapons.some(w=>w.source==="elivagar"));
 assert.deepEqual(data.favorites,[COSMODROME_SVG_NAMES[0]]);assert.equal(data.playerId,7);assert.equal(data.recent,undefined);
 assert.equal(data.weaponTokens,undefined);assert.equal(data.profile,undefined);
 assert.ok(queries.every(q=>!q.includes("player_currencies")&&!q.includes("player_upgrade_materials")));
 assert.deepEqual(data.weapons[0].normal,{owned:true,masterwork:14});
 assert.deepEqual(data.weapons[0].adept,{owned:false,masterwork:0});
 const playerResponse=await request("preview",1);assert.equal(playerResponse.status,200);
 const player=await playerResponse.json();assert.equal(player.canEditLayout,false);
 assert.deepEqual(player.weapons[0].normal,{owned:false,masterwork:0});
 assert.deepEqual(player.weapons[0].adept,{owned:true,masterwork:77});
 assert.deepEqual(player.favorites,[]);assert.equal(player.playerId,1);assert.equal(player.recent,undefined);
 assert.ok(queries.every(q=>!q.includes("global_activity_feed")));
 assert.ok(queries.every(q=>/^(SELECT|WITH)\b/.test(q.trim())));sql.close();
});
test("SVG paths match every existing Cosmodrome icon basename, are accessible to Beta players and strictly allowlisted",async()=>{
 const {sql,objects,request}=fixture();
 assert.equal(COSMODROME_SVG_NAMES.length,12);
 const manifest=read("src/react-app/lib/weapon-icon-manifest.ts");
 for(const name of COSMODROME_SVG_NAMES){
   assert.ok(manifest.includes("Cosmodrome/"+name+".png"));
   assert.equal(simulatorSvgKey(name),"weapons/cosmodrome/"+name+".svg");
   const result=await request("weapon?name="+encodeURIComponent(name),1);
   assert.equal(result.status,200);assert.equal(result.headers.get("content-type"),"image/svg+xml");assert.match(result.headers.get("content-security-policy"),/sandbox/);
 }
 assert.equal(objects.length,12);
 for(const name of ["../other","Seventh Seraph CQC-12.svg","../../armory/sieve","__proto__"])assert.equal((await request("weapon?name="+encodeURIComponent(name))).status,404);
 assert.equal(objects.length,12);sql.close();
});
test("both responsive layouts have six slots; saved positions validate and dragging clamps to the stage",()=>{
 for(const compact of [false,true]){
   const defaults=defaultSimulatorLayout(compact);assert.equal(Object.keys(defaults).length,6);
   const name=COSMODROME_SIMULATOR_NAMES[0],another=COSMODROME_SIMULATOR_NAMES[1];
   const restored=readSimulatorLayout({[name]:{x:140,y:-2},[another]:{x:Infinity,y:30},unknown:{x:1,y:1}},compact);
   assert.deepEqual(restored[name],{x:100,y:0,rotation:0,mirrored:false,size:100});assert.deepEqual(restored[another],defaults[another]);assert.equal(restored.unknown,undefined);
 }
 assert.deepEqual(clampSimulatorPoint({x:-5,y:200},{width:1000,height:500},{width:300,height:170}),{x:15,y:83});
});
test("simulator isolates the free in-banner detail view from the real gameplay Vault",()=>{
 const route=read("src/react-app/pages/VaultSimulator.tsx"),vault=read("src/react-app/pages/Vault.tsx"),page=read("src/react-app/components/SimulatorCollection.tsx"),live=read("src/react-app/pages/WeaponVault.tsx"),projection=read("src/react-app/components/VaultProjection.tsx"),css=read("src/react-app/components/VaultProjection.css");
 assert.match(route,/<Vault simulator=\{snapshot\}/);
 assert.match(vault,/simulator&&selectedSource\?<SimulatorCollection/);
 assert.match(vault,/if\(simulator\)return;[\s\S]*fetchProfileSnapshot/);
 assert.match(vault,/setSimulatorWeapons\(old=>applySimulatorAction\(old,name,action,source\)\)/);
 assert.match(page,/<VaultProjection[^>]*weapons=\{visible\} selectedName=\{selectedName\} detail=\{detail\}/);
 assert.doesNotMatch(page,/createPortal|\/api\/game\/weapons\/masterwork|\/api\/game\/vault\/weapon-tokens|tokenCost|getMasterworkPreview/);
 assert.match(page,/onAction\(selected.name,"unlock",source\)/);
 assert.match(page,/onAction\(selected.name,amount,source\)/);
 assert.match(page,/onClick=\{\(\)=>upgrade\(remaining\)\}/);
 assert.match(live,/const masterworkModal = selectedWeapon && createPortal/);
 assert.match(live,/tokens<weapon.tokenCost/);
 assert.match(live,/disabled=\{masterworking \|\| !selectedPreview\?\.affordable\}/);
 assert.match(page,/getDestinationBanner\(source\)/);assert.match(projection,/setPointerCapture/);assert.match(projection,/localStorage.setItem\(STORE/);
 assert.match(projection,/onSelect\(weapon\)/);
 assert.match(projection,/inspecting&&<section className="vault-projection-detail"/);
 assert.match(projection,/backButton.current\?\.focus/);assert.match(projection,/event.key==="Escape"/);
 assert.match(projection,/visible.length>0&&visible.every\(weapon=>weapon.owned\)/);
 assert.match(css,/\.vault-projection-stage\.collection-complete\{border-color:#f4ce73/);
 assert.match(css,/\.vault-projection-weapon\.locked img\{[^}]*brightness\(\.26\)/);
 assert.match(css,/filter:url\("#vault-projection-gold"\)/);
 assert.match(css,/\.vault-projection-stage\.inspecting \.vault-projection-weapon\.inspected\{transform:translate\(-50%,-50%\) translate\(var\(--weapon-focus-x\),var\(--weapon-focus-y\)\)/);
 assert.match(css,/\.vault-projection-stage\.inspecting \.vault-projection-weapon:not\(\.inspected\)\{opacity:0/);
 assert.match(css,/\.vault-projection-tooltip.left/);assert.match(css,/@keyframes projectionTipIn/);
 assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
 assert.match(read("src/worker/index.ts"),/registerVaultSimulatorRoutes\(app,request=>betaPlayerRequests.get\(request\)\?\?null,request=>betaOwnerRequests.has\(request\)\)/);
 assert.match(read("src/react-app/App.tsx"),/path === "\/vault\/simulator"/);
});

test("cost-free simulator unlock and rank changes affect only the targeted variant, never balances",()=>{
 const [name,other]=COSMODROME_SIMULATOR_NAMES;
 const make=(name)=>({name,source:"cosmodrome",rarity:"Legendary",activityType:"destination",variantSuffix:"Adept",normal:{owned:true,masterwork:14},adept:{owned:false,masterwork:0}});
 const initial=[make(name),make(other)];
 assert.deepEqual(applySimulatorAction(initial,name+" (Adept)",77),initial);
 const unlocked=applySimulatorAction(initial,name+" (Adept)","unlock");
 assert.deepEqual(unlocked[0].adept,{owned:true,masterwork:0});
 assert.deepEqual(initial[0].adept,{owned:false,masterwork:0});
 const maxed=applySimulatorAction(unlocked,name+" (Adept)",999);
 assert.deepEqual(maxed[0].adept,{owned:true,masterwork:SIMULATOR_MAX_MASTERWORK});
 assert.equal(maxed[0].normal.masterwork,14);assert.equal(maxed[1],initial[1]);
 assert.equal(applySimulatorAction(maxed,name,3)[0].normal.masterwork,17);
 assert.deepEqual(applySimulatorAction(maxed,name,-10),maxed);
 assert.deepEqual(applySimulatorAction(maxed,name,NaN),maxed);
 assert.deepEqual(applySimulatorAction(maxed,name+" (Adept)","unlock"),maxed);
});

test("verified and full-canvas export backdrops are removed, leaving other vector details untouched",async()=>{
 const background="<path fill=\"#000000\" opacity=\"1.000000\" stroke=\"none\" d=\"\nM964.000000,701.000000 \n\tC644.206299,701.000000 324.912628,700.993835 5.618963,701.079163 \n\tC2.090523,701.080139 0.887601,700.635193 0.889756,696.619995 \n\tC1.013435,466.148682 1.011920,235.677292 0.894587,5.205967 \n\tC0.892690,1.480418 1.806002,0.912885 5.293049,0.913617 \n\tC439.739105,1.004891 874.185181,1.003625 1308.631226,0.931907 \n\tC1311.908325,0.931366 1313.122803,1.191309 1313.120483,5.130208 \n\tC1312.985596,235.768158 1312.989380,466.406219 1313.099487,697.044189 \n\tC1313.101196,700.556396 1312.285156,701.091858 1308.956665,701.088806 \n\tC1194.137817,700.982239 1079.318970,701.000000 964.000000,701.000000 \nz\"></path>";
 const root='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1312 700">\n';
 const detail='<path fill="#000000" d="M5 5 L20 20 L50 10 Z"></path></svg>';
 const uploaded=root+background+"\n"+detail;
 assert.equal(await removeSimulatorBackdrop("Seventh Seraph CQC-12",uploaded),root+"\n"+detail);
 assert.equal(await removeSimulatorBackdrop("Another collection weapon",uploaded),root+"\n"+detail);
 const newArtwork=root+detail;
 assert.equal(await removeSimulatorBackdrop("Seventh Seraph CQC-12",newArtwork),newArtwork);
 const nested=root+"<g>"+background+"</g>"+detail;
 assert.equal(await removeSimulatorBackdrop("Seventh Seraph CQC-12",nested),nested);
 assert.deepEqual(Object.keys(COSMODROME_BACKGROUND_PATH_HASHES).sort(),[...COSMODROME_SVG_NAMES].sort());
 const css=read("src/react-app/components/VaultProjection.css"),projection=read("src/react-app/components/VaultProjection.tsx");
 assert.match(projection,/<feMorphology in="SourceAlpha" operator="dilate"/);
 assert.match(css,/filter:url\("#vault-projection-silhouette"\)/);
 assert.match(css,/\.vault-projection-stage\.editing \.vault-projection-weapon\{[^}]*background:none;border:0;box-shadow:none/);
});

test("Normal and Adept share one layout per screen size and legacy Normal positions are retained",()=>{
 const name=COSMODROME_SIMULATOR_NAMES[0];
 const legacy={normal:{[name]:{x:30,y:31}},adept:{[name]:{x:90,y:90}},"normal-mobile":{[name]:{x:22,y:45}}};
 const layout=readSharedSimulatorLayouts(null,legacy);
 assert.deepEqual(Object.keys(layout),["desktop","mobile"]);
 assert.deepEqual(layout.desktop[name],{x:30,y:31,rotation:0,mirrored:false,size:100});
 assert.deepEqual(layout.mobile[name],{x:22,y:45,rotation:0,mirrored:false,size:100});
 const saved={desktop:{...layout.desktop,[name]:{x:40,y:39,rotation:-15,mirrored:true}}};
 assert.deepEqual(readSharedSimulatorLayouts(saved,legacy).desktop[name],{x:40,y:39,rotation:345,mirrored:true,size:100});
 assert.equal(normalizeSimulatorRotation(375),15);assert.equal(normalizeSimulatorRotation(NaN),0);
 const source=read("src/react-app/components/VaultProjection.tsx"),css=read("src/react-app/components/VaultProjection.css");
 assert.match(source,/const key=compact\?"mobile":"desktop"/);assert.match(source,/layout\[weapon.catalogName\]/);
 assert.match(css,/rotate\(var\(--weapon-rotation\)\)/);assert.match(css,/scaleX\(var\(--weapon-mirror\)\)/);
});
test("rotated geometry keeps even a 90 degree weapon within a shallow stage",()=>{
 const p={x:100,y:0,rotation:90,mirrored:true};
 const canvas={width:1400,height:300};const result=simulatorWeaponGeometry(p,canvas,false);
 assert.ok(result.scale<1);assert.ok(result.bounds.height<=300.00001);
 assert.ok(result.center.x<=100-result.halfWidth);assert.ok(result.center.y>=result.halfHeight);
 assert.ok(Math.abs(result.center.y-50)<.00001);
 const normal=simulatorWeaponGeometry({...p,rotation:0},canvas,false);
 assert.equal(normal.scale,1);assert.equal(normal.center.x,85);assert.equal(normal.center.y,17);
});

test("all exact known artwork folders support SVGs, including case fallback and catalog-only pools",async()=>{
 const {sql,request,objects,queries}=fixture();
 assert.equal(new Set(SIMULATOR_SOURCES).size,49);
 assert.equal(simulatorSvgKey("Fatebringer (Timelost)","vog"),"weapons/vog/Fatebringer (Timelost).svg");
 assert.equal(simulatorSvgKey("Zaouli's Bane (Harrowed)","kf"),"weapons/kf/Zaouli's Bane (Harrowed).svg");
 assert.deepEqual(simulatorSvgCandidates("Abide the Return","dreaming city"),["weapons/Dreaming City/Abide the Return.svg","weapons/dreaming city/Abide the Return.svg"]);
 assert.equal((await request("weapon?source=dreaming%20city&name=Abide%20the%20Return")).status,200);
 assert.deepEqual(objects.slice(-2),simulatorSvgCandidates("Abide the Return","dreaming city"));
 for(const [source,name] of [["sieve","Agape"],["vog","Fatebringer (Timelost)"],["kf","Zaouli's Bane (Harrowed)"],["strike","Patrol Test"],["fishing","Fishing Test"]]){
   const response=await request("weapon?source="+source+"&name="+encodeURIComponent(name),1);
   assert.equal(response.status,200);
   if(source==="sieve")assert.equal(await response.text(),'<svg viewBox="0 0 100 100"><path d="M20 20L80 60L30 70Z"/></svg>');
   assert.equal(objects.at(-1),"weapons/"+source+"/"+name+".svg");
 }
 const n=objects.length;
 for(const [source,name] of [["sieve","Fatebringer"],["elivagar","Retired Test"],["../../armory","Agape"],["sieve","../Agape"],["sieve","fake"]]){
   assert.equal((await request("weapon?source="+encodeURIComponent(source)+"&name="+encodeURIComponent(name))).status,404);
 }
 assert.equal(objects.length,n);
 // Catalogue lookup for objects not in the PNG manifest is cached, not
 // one database scan per image.
 assert.equal(queries.filter(q=>q.includes("FROM weapons")).length,1);
 sql.close();
});

test("larger/smaller source layouts are independent and every family fits in both tiers",()=>{
 assert.equal(simulatorLayoutKey("cosmodrome"),"discordiny-vault-simulator-cosmodrome-v2");
 assert.notEqual(simulatorLayoutKey("vog"),simulatorLayoutKey("kf"));
 for(const count of [1,3,6,7,10,13,22]){
  const names=Array.from({length:count},(_,i)=>"Weapon "+i);
  for(const compact of [false,true]){
   const slots=simulatorSlotSize(count,compact),defaultLayout=defaultSimulatorLayout(compact,names);
   assert.equal(Object.keys(defaultLayout).length,count);
   const points=Object.values(defaultLayout);
   assert.equal(new Set(points.map(p=>p.x+":"+p.y)).size,count);
   assert.ok(slots.width*slots.columns<=1);
   assert.ok(slots.height*slots.rows<=1);
   const restored=readSharedSimulatorLayouts({desktop:{[names[0]]:{x:12,y:34,rotation:90,mirrored:true}}},null,names);
   assert.equal(restored.desktop[names[0]].mirrored,true);assert.equal(Object.keys(restored.mobile).length,count);
   const shape=simulatorWeaponGeometry({x:100,y:100,rotation:90,mirrored:false},{width:800,height:450},compact,count);
   assert.ok(shape.center.x+shape.halfWidth<=100.00001);
   assert.ok(shape.center.y+shape.halfHeight<=100.00001);
  }
 }
});

test("collection stats, recent drops and favourites update from only the targeted simulated source",()=>{
 const catalog=[{name:"Fatebringer",source:"vog"},{name:"Fatebringer (Timelost)",source:"vog"},{name:"Fatebringer",source:"strike"},{name:"Zaouli's Bane (Harrowed)",source:"kf"}].map(w=>({...w,rarity:null,activity_type:null}));
 const initial=buildSimulatorWeapons(catalog,[]);
 const unlocked=applySimulatorAction(initial,"Fatebringer (Timelost)","unlock","vog");
 const mastered=applySimulatorAction(unlocked,"Fatebringer (Timelost)",77,"vog");
 const stats=buildSimulatorOverview(mastered,[{name:"Fatebringer (Timelost)",source:"vog",masterwork:0,acquiredAt:"2026-12-28"}],["Fatebringer (Timelost)"]);
 assert.equal(simulatorDisplayWeapons(mastered).length,6);
 assert.deepEqual(stats.sources.vog.adept,{owned:1,total:1,maxed:1});
 assert.deepEqual(stats.sources.strike.adept,{owned:0,total:1,maxed:0});
 assert.equal(stats.favoriteWeapons[0].masterwork,77);assert.equal(stats.recent[0].masterwork,77);
 assert.equal(mastered.find(w=>w.source==="kf").variantSuffix,"Harrowed");
 assert.deepEqual(initial.find(w=>w.source==="vog").adept,{owned:false,masterwork:0});
});

test("weapon sizing preserves aspect ratio, fits the rotated stage, and survives shared layout storage",()=>{
 const name=COSMODROME_SIMULATOR_NAMES[0];
 const desktop=readSimulatorLayout({[name]:{x:25,y:50,rotation:45,mirrored:true,size:175}});
 const mobile=readSimulatorLayout({[name]:{x:25,y:50,rotation:45,mirrored:false,size:45}},true);
 const reloaded=readSharedSimulatorLayouts(JSON.parse(JSON.stringify({desktop,mobile})),null);
 assert.deepEqual(reloaded.desktop[name],{x:25,y:50,rotation:45,mirrored:true,size:175});
 assert.equal(reloaded.mobile[name].size,45);
 assert.equal(normalizeSimulatorSize(undefined),100);
 assert.equal(normalizeSimulatorSize(Infinity),100);
 assert.equal(normalizeSimulatorSize(-10),25);
 assert.equal(normalizeSimulatorSize(1000),300);
 for(const compact of [false,true]){
   const canvas={width:compact?400:1000,height:compact?600:600};
   const point={x:50,y:50,rotation:0,mirrored:false,size:100};
   const standard=simulatorWeaponGeometry(point,canvas,compact);
   const small=simulatorWeaponGeometry({...point,size:50},canvas,compact);
   assert.equal(small.scale,.5);
   assert.equal(small.bounds.width,standard.bounds.width*.5);
   assert.equal(small.bounds.height,standard.bounds.height*.5);
   const large=simulatorWeaponGeometry({...point,size:150},canvas,compact);
   assert.equal(large.scale,1.5);
   assert.ok(Math.abs(large.bounds.width-standard.bounds.width*1.5)<.00001);
   assert.ok(Math.abs(large.bounds.height-standard.bounds.height*1.5)<.00001);
   const rotated=simulatorWeaponGeometry({...point,x:100,y:0,rotation:72,mirrored:true,size:300},canvas,compact);
   assert.ok(rotated.bounds.width<=canvas.width+.00001&&rotated.bounds.height<=canvas.height+.00001);
   assert.ok(rotated.center.x+rotated.halfWidth<=100.00001&&rotated.center.y>=rotated.halfHeight);
 }
 const projection=read("src/react-app/components/VaultProjection.tsx");
 assert.match(projection,/aria-label="Weapon size percentage"/);
 assert.match(projection,/orient\(\{size:SIMULATOR_SIZE_DEFAULT\}\)/);
 assert.match(projection,/next.size=normalizeSimulatorSize\(next.size\)/);
 assert.match(projection,/"--weapon-scale":shape.scale/);
});

test("generic background cleanup is independent of collection, resolution and path style",async()=>{
 const root='<svg viewBox="-20 5 200 100">';
 const detail='<path fill="#313131" d="M0 20L160 65L25 90Z"/></svg>';
 for(const bg of [
  '<rect x="-20" y="5" width="200" height="100" fill="#aaa"/>',
  '<path fill="black" d="M-20 5H180V105H-20Z"/>',
  '<path fill="#555555" d="M-20 5h200v100h-200z"/>',
  '<path fill="#222222" d="M-20 5H180V105H-20Z M10 30L80 45L50 90Z"/>',
  '<path fill="#555555" d="M-20 5H180V50L100 50L100 55L180 55V105H-20Z"/>',
 ])assert.equal(await removeSimulatorBackdrop("Any Weapon",root+bg+detail),root+detail,bg);
 for(const bg of [
  '<rect x="-20" y="5" width="100" height="100" fill="#888"/>',
  '<path fill="#222" d="M-20 5L180 105H-20Z"/>',
  '<path fill="none" d="M-20 5H180V105H-20Z"/>',
  '<path opacity=".2" d="M-20 5H180V105H-20Z"/>',
  '<path transform="scale(.5)" d="M-20 5H180V105H-20Z"/>',
 ])assert.equal(await removeSimulatorBackdrop("Any Weapon",root+bg+detail),root+bg+detail,bg);
 const only=root+'<rect x="-20" y="5" width="200" height="100"/></svg>';
 assert.equal(await removeSimulatorBackdrop("Any Weapon",only),only);
 const metadata=root+'<title>Weapon</title>';
 assert.equal(await removeSimulatorBackdrop("Any Weapon",metadata+'<rect x="-20" y="5" width="200" height="100"/>'+detail),metadata+detail);
});
test("Vault displays the Carbine simulator shortcut beside the token store and gives sizing its own row",()=>{
 const vault=read("src/react-app/pages/Vault.tsx"),projection=read("src/react-app/components/VaultProjection.tsx");
 assert.match(vault,/<div className="vault-collection-actions"><TokenStore[^>]*\/><a className="vault-simulator-launch" href="\/vault\/simulator"><SimulatorMiniArt source="cosmodrome" name="Seventh Seraph Carbine"/);
 assert.match(projection,/Move \/ resize/);
 assert.match(projection,/<span>Weapon size<\/span><input aria-label="Weapon size percentage"/);
 assert.match(projection,/const edited=visible.find\(weapon=>weapon.catalogName===selectedFamily\)\?\?visible\[0\]/);
 const css=read("src/react-app/components/VaultProjection.css");
 assert.match(css,/\.vault-projection-size\{[^}]*flex:1 1 100%;max-width:none;border-top:/);
});

test("Last Foray-style compound export closes the background implicitly at the next moveto",async()=>{
 const root='<svg viewBox="0 0 1847 697">';
 // Match the exact shape of the first contour in the normal weapon export:
 // five cubic edge segments return to M, then a cutout begins without Z.
 const bg='<path fill="#000000" opacity="1.000000" stroke="none" d="M1291,698 C860.666687,698 430.833344,698 1,698 C1,465.666656 1,233.333328 1,1 C616.666687,1 1232.333374,1 1848,1 C1848,233.333328 1848,465.666656 1848,698 C1662.5,698 1477,698 1291,698 M293,490 L1840,260 L1790,515 L293,490z"></path>';
 const detail='<path fill="#131416" d="M293 490 L1790 260 L1700 515 Z"/></svg>';
 assert.equal(await removeSimulatorBackdrop("Last Foray",root+bg+detail),root+detail);
 assert.equal(await removeSimulatorBackdrop("Any other weapon",root+bg+detail),root+detail);
 // A filled rectangle can also omit Z altogether. An open triangular path
 // that cannot cover the full canvas still must not be deleted.
 const implicit='<path fill="#333" d="M0 0 H1847 V697 H0"/>';
 assert.equal(await removeSimulatorBackdrop("Other export",root+implicit+detail),root+detail);
 const partial='<path fill="#333" d="M0 0 L1847 697 H0 M100 200 L150 300 L100 400Z"/>';
 assert.equal(await removeSimulatorBackdrop("Other export",root+partial+detail),root+partial+detail);
});

test("alpha-derived hit regions preserve irregular edges, transparent holes and separate details",()=>{
 // A compact silhouette with a hole, detached sight and antialiased noise.
 const grid=[
   "00100000",
   "01110000",
   "11111100",
   "11001100",
   "11111100",
   "00001100",
   "00001001",
   "00000000",
 ];
 const width=grid[0].length,height=grid.length;
 const pixels=new Uint8ClampedArray(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)pixels[(y*width+x)*4+3]=grid[y][x]==="1"?255:0;
 pixels[(7*width+6)*4+3]=3; // Nearly invisible export noise is not interactive.
 const shape=hitShapeFromAlpha(pixels,width,height);
 assert.equal(shape.width,width);assert.equal(shape.height,height);
 const rectangles=[...shape.path.matchAll(/M(\d+) (\d+)h(\d+)v(\d+)h-(\d+)Z/g)].map(([,left,top,w,h])=>[+left,+top,+w,+h]);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
   const hit=rectangles.some(([left,top,w,h])=>x+.5>=left&&x+.5<left+w&&y+.5>=top&&y+.5<top+h);
   assert.equal(hit,grid[y][x]==="1",`hit at ${x},${y}`);
 }
 assert.equal(hitShapeFromAlpha(new Uint8ClampedArray(16),2,2).path,"");
 assert.equal(hitShapeFromAlpha(new Uint8ClampedArray(4*6).fill(255),3,2).path,"M0 0h3v2h-3Z","merge identical adjacent rows");
 assert.deepEqual(iconHitShape({naturalWidth:80,naturalHeight:40}),{width:80,height:40,path:"M0 0H80V40H0Z",left:0,right:80});
});
test("projection uses native silhouette hit-testing rather than rectangular buttons",()=>{
 const projection=read("src/react-app/components/VaultProjection.tsx"),css=read("src/react-app/components/VaultProjection.css");
 assert.match(projection,/sampleWeaponHitShape\(image\)/);
 assert.match(projection,/hit\?\.path&&<WeaponHitOverlay/);
 assert.match(projection,/preserveAspectRatio="xMidYMid meet"[^>]*><path d=\{hit.path\} fill="transparent" pointerEvents="fill"/);
 assert.match(css,/\.vault-projection-weapon\{[^}]*pointer-events:none/);
 assert.match(css,/\.vault-projection-hit\{[^}]*pointer-events:none;transform:scaleX\(var\(--weapon-mirror\)\)/);
 assert.match(css,/\.vault-projection-hit path\{pointer-events:fill/);
 assert.match(css,/\.vault-projection-stage\.inspecting \.vault-projection-hit path\{pointer-events:none/);
 // Keep real keyboard buttons and the existing pointer-capture drag flow.
 assert.match(projection,/tabIndex=\{inspecting\?-1:0\}/);
 assert.match(projection,/onPointerDown=\{event=>pointerDown\(event,weapon\)\}/);
 assert.match(projection,/setPointerCapture\(event.pointerId\)/);
});

test("layout editing is owner-only while public Beta simulation and preview remain available",()=>{
 const route=read("src/worker/vault-simulator.routes.ts"),vault=read("src/react-app/pages/Vault.tsx"),collection=read("src/react-app/components/SimulatorCollection.tsx"),projection=read("src/react-app/components/VaultProjection.tsx");
 assert.match(route,/canEditLayout:isOwner\(c.req.raw\)===true/);
 assert.match(vault,/canEditLayout=\{simulator.canEditLayout===true\}/);
 assert.match(collection,/<VaultProjection canEditLayout=\{canEditLayout\}/);
 assert.match(projection,/const moving=canEditLayout===true&&editMode/);
 assert.match(projection,/\{canEditLayout&&!inspecting&&<button type="button" className="vault-projection-move"/);
 assert.match(projection,/\{moving&&<div className="vault-projection-transform"/);
 assert.match(projection,/\{moving&&<button type="button" className="vault-projection-reset"/);
 assert.match(projection,/function move\([^\n]*\n\s*if\(!moving\|\|!stage.current\)return/);
 assert.match(projection,/function reset\(\)\{\s*if\(!moving\)return/);
 assert.match(projection,/function orient\([^\n]*\n\s*if\(!moving\|\|!edited\)return/);
 assert.match(projection,/if\(!canEditLayout\)return;\s*const save=/);
 assert.match(projection,/if\(!canEditLayout\)return;\s*const timer=/);
 assert.match(projection,/if\(!moving\)\{selectedButton.current=event.currentTarget;setHovered\(null\);onSelect\(weapon\)/);
});

test("combined Normal and Adept regions fit rotated and resized weapons and mirror their saved positions",()=>{
 for(const [canvas,compact,sideBySide] of [
   [{width:1280,height:720},false,true],
   [{width:850,height:956},false,false],
   [{width:390,height:975},true,false],
 ]){
   for(const count of [1,6,13,22]){
     for(const placement of [{x:18,y:29,rotation:0,mirrored:false,size:100},{x:99,y:1,rotation:72,mirrored:true,size:300}]){
       const normal=simulatorCombinedWeaponGeometry(placement,canvas,compact,sideBySide,"normal",count);
       const adept=simulatorCombinedWeaponGeometry(placement,canvas,compact,sideBySide,"adept",count);
       assert.deepEqual(normal.localCenter,adept.localCenter);
       assert.equal(normal.scale,adept.scale);
       assert.equal(normal.width,adept.width);assert.equal(normal.height,adept.height);
       assert.ok(Math.abs((sideBySide?adept.center.x-normal.center.x:adept.center.y-normal.center.y)-50)<.00001);
       for(const [tier,shape] of [["normal",normal],["adept",adept]]){
         const pane=simulatorVariantPane(canvas,sideBySide,tier);
         const left=(shape.center.x-shape.halfWidth)*canvas.width/100,right=(shape.center.x+shape.halfWidth)*canvas.width/100;
         const top=(shape.center.y-shape.halfHeight)*canvas.height/100,bottom=(shape.center.y+shape.halfHeight)*canvas.height/100;
         assert.ok(left>=pane.x-.00001&&right<=pane.x+pane.width+.00001);
         assert.ok(top>=pane.y-.00001&&bottom<=pane.y+pane.height+.00001);
       }
     }
   }
 }
});
test("both variants appear in one projection; inspect and admin layout editing stay shared",()=>{
 const source=read("src/react-app/components/VaultProjection.tsx"),collection=read("src/react-app/components/SimulatorCollection.tsx"),css=read("src/react-app/components/VaultProjection.css");
 assert.match(source,/const visible=useMemo\(\(\)=>\[\.\.\.normalWeapons,\.\.\.adeptWeapons\]/);
 assert.doesNotMatch(source,/switchTier|role="group" aria-label="Weapon variant"/);
 assert.doesNotMatch(collection,/onTierChange/);
 assert.match(source,/variant-zone "\+variant/);
 assert.match(source,/simulatorCombinedWeaponGeometry\(placement\(weapon\),canvas,compact,sideBySide,weapon.tier,families.length\)/);
 assert.match(source,/families.map\(name=><option key=\{name\}/);
 assert.match(source,/name:weapon.catalogName,tier:weapon.tier/);
 assert.match(source,/shape.localCenter.x\+delta/);
 assert.match(css,/\.vault-projection-stage\.combined\.stacked\.compact/);
 assert.match(css,/\.vault-projection-stage\.side-by-side \.vault-projection-variant-zone\.adept/);
});

test("simulated favorites keep their exact loot pool and variant even for unowned weapons",()=>{
 const catalog=[...COSMODROME_SIMULATOR_NAMES.map(name=>({name,source:"cosmodrome"})),{name:COSMODROME_SIMULATOR_NAMES[0],source:"strike"}].map(w=>({...w,rarity:null,activity_type:null}));
 const weapons=buildSimulatorWeapons(catalog,[]);
 const name=COSMODROME_SIMULATOR_NAMES[0];
 let favorites=toggleSimulatorFavorite(weapons,[],name,"strike");
 favorites=toggleSimulatorFavorite(weapons,favorites,name,"cosmodrome");
 favorites=toggleSimulatorFavorite(weapons,favorites,name+" (Adept)","cosmodrome");
 assert.deepEqual(buildSimulatorOverview(weapons,[],favorites).favoriteWeapons,[
  {name,source:"strike",masterwork:0},{name,source:"cosmodrome",masterwork:0},
  {name:name+" (Adept)",source:"cosmodrome",masterwork:0}
 ]);
 for(const next of COSMODROME_SIMULATOR_NAMES.slice(1))favorites=toggleSimulatorFavorite(weapons,favorites,next,"cosmodrome");
 assert.equal(favorites.filter(f=>!f.name.endsWith("(Adept)")).length,4);
 assert.equal(favorites.filter(f=>f.name.endsWith("(Adept)")).length,1);
 favorites=toggleSimulatorFavorite(weapons,favorites,name,"strike");
 assert.ok(!favorites.some(f=>f.name===name&&f.source==="strike"));
 assert.ok(favorites.some(f=>f.name===name&&f.source==="cosmodrome"));
 assert.ok(weapons.every(w=>!w.normal.owned&&!w.adept.owned));
});
test("simulator removes recent drops and keeps the normal Vault's existing strip",()=>{
 const vault=read("src/react-app/pages/Vault.tsx"),route=read("src/worker/vault-simulator.routes.ts"),css=read("src/react-app/components/VaultProjection.css");
 assert.match(vault,/!simulator&&renderRecentStrip\(\)/);
 assert.match(vault,/if \(simulator \|\| !viewport \|\| !recentLoop/);
 assert.doesNotMatch(vault,/recentOnRight|simulatorRecent|with-recent-rail/);
 assert.doesNotMatch(route,/readVaultRecentHistory|recentVaultWeapons/);
 assert.doesNotMatch(css,/collections-recent-rail|with-recent-rail/);
});

test("only acquired weapons blink until their exact source and variant is inspected",()=>{
 const catalog=[{name:"Example",source:"cosmodrome"},{name:"Example",source:"strike"},{name:"Other",source:"cosmodrome"}].map(w=>({...w,rarity:null,activity_type:null}));
 let weapons=buildSimulatorWeapons(catalog,[{weapon_name:"Example",masterwork:0}]);
 const key=simulatorInspectionKey("cosmodrome","Example");
 let inspected=readSimulatorInspections(["invalid",42,null,key]);
 assert.deepEqual(simulatorUninspectedWeapons(weapons,inspected).map(w=>[w.source,w.name]),[["strike","Example"]]);
 assert.notEqual(key,simulatorInspectionKey("cosmodrome","Example (Adept)"));
 weapons=applySimulatorAction(weapons,"Example (Adept)","unlock","cosmodrome");
 assert.deepEqual(simulatorUninspectedWeapons(weapons,inspected).map(w=>[w.source,w.name]),[["cosmodrome","Example (Adept)"],["strike","Example"]]);
 inspected.add(simulatorInspectionKey("cosmodrome","Example (Adept)"));
 inspected.add(simulatorInspectionKey("strike","Example"));
 assert.equal(simulatorUninspectedWeapons(weapons,inspected).length,0);
 assert.equal(readSimulatorInspections(null).size,0);
});

test("inspection indicators reach categories, groups, pools and silhouettes until opening the weapon",()=>{
 const vault=read("src/react-app/pages/Vault.tsx"),collection=read("src/react-app/components/SimulatorCollection.tsx"),projection=read("src/react-app/components/VaultProjection.tsx"),css=read("src/react-app/components/VaultProjection.css");
 assert.match(vault,/discordiny-vault-inspected-v2-"\+simulator.playerId/);
 assert.match(vault,/if\(realOwnedKeys.has\(key\)\)saved.add\(key\)/);
 assert.match(vault,/simulatorCountUninspectedSources\(uninspectedCounts,sources\)/);
 assert.match(vault,/simulatorCountUninspectedSources\(uninspectedCounts,\(category.activities\?\?\[\]\).filter\(activity=>activity.group===group\).map\(activity=>activity.weaponSource\)\)/);
 assert.match(vault,/const newCount=simulatorCountUninspectedSources\(uninspectedCounts,\[activity.weaponSource\]\)/);
 assert.equal((vault.match(/newCount>0&&<UninspectedMarker count=\{newCount\}\/>/g)??[]).length,4);
 assert.match(collection,/onInspect\(name,source\);setSelectedName/);
 assert.match(collection,/if\(focusWeapon\)onInspect\(focusWeapon,source\)/);
 assert.match(vault,/if\(!uninspectedKeys.has\(key\)\)return/);
 assert.match(projection,/weapon.uninspected\?" uninspected":""/);
 assert.match(css,/simulator-navigation-scan 5s ease-in-out infinite/);
 assert.match(css,/@media\(prefers-reduced-motion:reduce\)\{\s*\.vault-projection-horizontal-shine/);
});

test("favorite navigation opens the exact weapon and the inspection star sits at the banner corner",()=>{
 const vault=read("src/react-app/pages/Vault.tsx"),collection=read("src/react-app/components/SimulatorCollection.tsx"),projection=read("src/react-app/components/VaultProjection.tsx"),css=read("src/react-app/components/VaultProjection.css");
 assert.match(vault,/onClick=\{\(\) => weapon && jumpToWeapon\(weapon\)\}/);
 assert.match(vault,/function jumpToWeapon[\s\S]*?sourceLocation\(weapon.source\)[\s\S]*?setActivitySlug\(location.activity\)[\s\S]*?setFocusWeapon\(weapon.name\)[\s\S]*?setAnimationKey\(value => value \+ 1\)/);
 assert.match(collection,/useState<string\|null>\(focusWeapon\?\?null\)/);
 assert.match(collection,/detailAction=\{favoriteControl\}/);
 assert.match(collection,/aria-pressed=\{favorited\}/);
 assert.match(collection,/onToggleFavorite\(selected.name,source\)\}\>\{favorited\?"★":"☆"\}/);
 assert.match(projection,/\{detailAction\}<div className="vault-projection-detail-content"/);
 assert.match(css,/\.vault-projection-favourite\{position:absolute;[^}]*top:[^;]+;right:/);
});

test("touch dismissal clears the weapon highlight while keyboard dismissal preserves accessible focus",()=>{
 const projection=read("src/react-app/components/VaultProjection.tsx");
 assert.match(projection,/function closeDetail\(restoreWeaponFocus:boolean\)/);
 assert.match(projection,/onClose\(\);setHovered\(null\);selectedButton.current=null/);
 assert.match(projection,/if\(restoreWeaponFocus&&target\)target.focus\(\{preventScroll:true\}\);\s*else stage.current\?\.focus\(\{preventScroll:true\}\)/);
 assert.match(projection,/<div ref=\{stage\} tabIndex=\{-1\}/);
 assert.match(projection,/closeDetail\(event.detail===0\)/);
 assert.match(projection,/event.key==="Escape"\)\{event.preventDefault\(\);closeDetail\(true\)/);
 assert.match(projection,/else if\(event.currentTarget.matches\(":focus-visible"\)\)lookAtWeapon\(weapon\)/);
 assert.match(projection,/onPointerEnter=\{event=>\{if\(event.pointerType==="mouse"&&!moving&&!inspecting\)lookAtWeapon\(weapon\)/);
});

test("simulator favorite slots retain regular weapon icons, not SVG projections",()=>{
 const vault=read("src/react-app/pages/Vault.tsx");
 const slots=vault.slice(vault.indexOf("const renderFavoriteSlots"),vault.indexOf('className={"vault-screen"'));
 assert.match(slots,/const icon = weapon \? findWeaponIcon\(weapon.source, weapon.name\)/);
 assert.match(slots,/\{icon \? <img src=\{icon\} onError=\{fallbackWeaponIconOnError\}/);
 assert.doesNotMatch(slots,/SimulatorMiniArt|simulatorSvgUrl/);
 assert.match(slots,/weapon && jumpToWeapon\(weapon\)/);
});

test("uninspected indicators display counts and retain the old horizontal scan animation",()=>{
 const vault=read("src/react-app/pages/Vault.tsx"),projection=read("src/react-app/components/VaultProjection.tsx"),css=read("src/react-app/components/VaultProjection.css");
 assert.match(vault,/title=\{label\}>\{count\}<\/span>/);
 assert.match(projection,/uninspected&&<><defs><clipPath id=\{scan\+"-clip"\}><path d=\{hit.path\}/);
 assert.match(projection,/<rect className="vault-projection-horizontal-shine"[^>]*pointerEvents="none"/);
 assert.doesNotMatch(css,/simulator-weapon-scan/);
 assert.match(css,/\.vault-simulator-screen \.has-uninspected::after/);
 assert.match(css,/@keyframes simulator-navigation-scan\{[\s\S]*?transform:translateX\(-86\.153846%\)[\s\S]*?transform:translateX\(24\.615385%\)/);
 assert.doesNotMatch(css,/simulator-uninspected-pulse/);
});

test("viewing a weapon tooltip clears only its inspection indicator without opening details",()=>{
 const projection=read("src/react-app/components/VaultProjection.tsx"),collection=read("src/react-app/components/SimulatorCollection.tsx");
 assert.match(projection,/function lookAtWeapon\(weapon:T\)\{\s*setHovered\(weapon.name\);\s*if\(weapon.owned&&weapon.uninspected\)startTransition\(\(\)=>onLook\(weapon\)\)/);
 assert.match(projection,/onPointerEnter=\{event=>\{if\(event.pointerType==="mouse"&&!moving&&!inspecting\)lookAtWeapon\(weapon\)/);
 assert.match(projection,/else if\(event.currentTarget.matches\(":focus-visible"\)\)lookAtWeapon\(weapon\)/);
 assert.match(collection,/onLook=\{weapon=>onInspect\(weapon.name,weapon.source\)\}/);
 assert.match(collection,/onSelect=\{weapon=>select\(weapon.name\)\}/);
});

test("new weapon badge totals count unviewed variants once per loot pool and decrease to zero",()=>{
 const catalog=[{name:"Example",source:"cosmodrome"},{name:"Other",source:"cosmodrome"},{name:"Third",source:"strike"}].map(w=>({...w,rarity:null,activity_type:null}));
 const weapons=buildSimulatorWeapons(catalog,["Example","Example (Adept)","Other (Adept)","Third"].map(weapon_name=>({weapon_name,masterwork:0})));
 const seen=new Set();
 const counts=()=>simulatorUninspectedSourceCounts(simulatorUninspectedWeapons(weapons,seen));
 assert.equal(simulatorCountUninspectedSources(counts(),["cosmodrome"]),3);
 assert.equal(simulatorCountUninspectedSources(counts(),["strike"]),1);
 assert.equal(simulatorCountUninspectedSources(counts(),["cosmodrome","strike","Cosmodrome"]),4);
 seen.add(simulatorInspectionKey("cosmodrome","Example (Adept)"));
 assert.equal(simulatorCountUninspectedSources(counts(),["cosmodrome","strike"]),3);
 seen.add(simulatorInspectionKey("cosmodrome","Example"));
 seen.add(simulatorInspectionKey("cosmodrome","Other (Adept)"));
 assert.equal(simulatorCountUninspectedSources(counts(),["cosmodrome"]),0);
 assert.equal(simulatorCountUninspectedSources(counts(),["strike","unknown"]),1);
});

test("gold masterwork progress follows painted weapon bounds left to right, including mirrored art",()=>{
 const width=100,height=20,pixels=new Uint8ClampedArray(width*height*4);
 for(let y=0;y<height;y++)for(let x=10;x<70;x++)pixels[(y*width+x)*4+3]=255;
 const shape=hitShapeFromAlpha(pixels,width,height);
 assert.equal(shape.left,10);assert.equal(shape.right,70);
 const close=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-10);
 close(weaponOutlineCut(shape,0,false),.4);
 close(weaponOutlineCut(shape,.5,false),.1);
 close(weaponOutlineCut(shape,1,false),-.2);
 close(weaponOutlineCut(shape,0,true),.2);
 close(weaponOutlineCut(shape,.5,true),-.1);
 close(weaponOutlineCut(shape,1,true),-.4);
 close(weaponOutlineCut(shape,2,false),-.2);
 close(weaponOutlineCut(shape,-1,false),.4);
 const projection=read("src/react-app/components/VaultProjection.tsx"),css=read("src/react-app/components/VaultProjection.css");
 assert.match(projection,/weapon\.owned\?Math\.min\(1,Math\.max\(0,weapon\.masterwork\/SIMULATOR_MAX_MASTERWORK\)\):0/);
 assert.match(projection,/masterworkProgress>0&&!mastered/);
 assert.match(projection,/weaponOutlineCut\(hit,masterworkProgress,point\.mirrored\)/);
 assert.match(css,/\.vault-projection-gold-progress\{[^}]*pointer-events:none;[^}]*clip-path:inset/);
 assert.match(css,/filter:url\("#vault-projection-gold-progress"\)/);
});

test("all simulator glints share a timeline, and a fresh inspection key resets every player's viewed notices",()=>{
 const vault=read("src/react-app/pages/Vault.tsx"),projection=read("src/react-app/components/VaultProjection.tsx"),css=read("src/react-app/components/VaultProjection.css");
 assert.match(vault,/discordiny-vault-inspected-v2-/);
 assert.doesNotMatch(vault,/discordiny-vault-inspected-v1-/);
 assert.match(vault,/onAnimationStart=\{simulator\?syncSimulatorGlint:undefined\}/);
 assert.match(vault,/root.getAnimations\(\{subtree:true\}\)/);
 assert.match(vault,/animation.animationName==="simulator-navigation-scan"&&animation.startTime!==0\)animation.startTime=0/);
 assert.match(css,/\.vault-projection-horizontal-shine,\s*\.vault-simulator-screen \.has-uninspected::after,[^{}]*\{\s*animation:simulator-navigation-scan 5s ease-in-out infinite/);
 assert.match(projection,/transform=\{mirrored\?`translate\(\$\{hit.width\} 0\) scale\(-1 1\)`:undefined\}/);
});

test("mark all as seen clears every acquired unseen identity and leaves future acquisitions eligible",()=>{
 const catalog=[{name:"Example",source:"cosmodrome"},{name:"Other",source:"strike"}].map(w=>({...w,rarity:null,activity_type:null}));
 const weapons=buildSimulatorWeapons(catalog,[{weapon_name:"Example",masterwork:0}]);
 const inspected=new Set(simulatorUninspectedWeapons(weapons,new Set()).map(w=>simulatorInspectionKey(w.source,w.name)));
 assert.equal(simulatorUninspectedWeapons(weapons,inspected).length,0);
 const next=applySimulatorAction(weapons,"Other","unlock","strike");
 assert.deepEqual(simulatorUninspectedWeapons(next,inspected).map(w=>w.name),["Other"]);
 const vault=read("src/react-app/pages/Vault.tsx");
 assert.match(vault,/className="vault-simulator-header-actions"><a href="\/vault" className="vault-simulator-exit"[^>]*>[^<]*<\/a><button[^>]*className="vault-simulator-mark-seen"/);
 assert.match(vault,/disabled=\{uninspectedKeys.size===0\} onClick=\{\(\)=>setInspected\(old=>new Set\(\[\.\.\.old,\.\.\.uninspectedKeys\]\)\)\}/);
 assert.match(vault,/>Mark all as seen<\/button><\/div><div className="vault-simulator-favorites">\{renderFavoriteSlots\(\)\}/);
});

test("Vault weapon collections grow with the main document and have no nested vertical scroll overrides",()=>{
 const css=read("src/react-app/pages/VaultCollections.css"),projection=read("src/react-app/components/VaultProjection.css");
 assert.match(css,/\.collections-grid-panel\{[^}]*height:auto;max-height:none;overflow:visible;overscroll-behavior:auto/);
 for(const rule of (css+"\n"+projection).matchAll(/[^{}]*\.collections-grid-panel[^{}]*\{([^{}]*)\}/g)){
   assert.doesNotMatch(rule[1],/overflow(?:-[xy])?\s*:\s*(?:auto|scroll|hidden|clip)|max-height\s*:\s*(?!none)[^;]+|overscroll-behavior\s*:\s*contain/);
 }
 assert.match(css,/\.collections-weapon-content \.vault-embedded-collection\{[^}]*height:auto;max-height:none;overflow:visible/);
 assert.match(css,/\.collections-weapon-content \.weapon-vault-grid\{[^}]*overflow:visible!important;overscroll-behavior:auto/);
});

test("mobile destination and activity count badges participate in layout rather than covering names",()=>{
 const css=read("src/react-app/components/VaultProjection.css");
 assert.match(css,/@media\(max-width:800px\)\{[^}]*\.collections-category\.has-uninspected[\s\S]*?\.collections-subcategory\.has-uninspected,\s*\.vault-simulator-screen \.collections-group-tabs button\.has-uninspected\{[^}]*display:flex;flex-direction:row;align-items:center;[^}]*gap:6px/);
 assert.match(css,/\.collections-subcategory\.has-uninspected \.collections-short-name,\s*\.vault-simulator-screen \.collections-group-tabs button\.has-uninspected \.collections-short-name\{min-width:0;overflow-wrap:anywhere;white-space:normal\}/);
 assert.match(css,/\.collections-subcategory\.has-uninspected \.simulator-uninspected-marker,\s*\.vault-simulator-screen \.collections-group-tabs button\.has-uninspected \.simulator-uninspected-marker\{position:static;flex:0 0 auto/);
});

test("ordinary weapon interaction avoids forced layout, glints animate transforms, and inspection writes are deferred",()=>{
 const projection=read("src/react-app/components/VaultProjection.tsx"),css=read("src/react-app/components/VaultProjection.css"),vault=read("src/react-app/pages/Vault.tsx"),collection=read("src/react-app/components/SimulatorCollection.tsx");
 assert.match(projection,/onPointerMove=\{moving\?pointerMove:undefined\}/);
 assert.match(projection,/function pointerMove[\s\S]*?if\(!moving\|\|!current\|\|current.pointer!==event.pointerId\|\|!node\)return;\s*const rect=node.getBoundingClientRect\(\)/);
 assert.match(projection,/new ResizeObserver\(entries=>\{const rect=entries\[0\]\?\.contentRect/);
 assert.match(projection,/const WeaponHitOverlay=memo/);
 assert.doesNotMatch(projection,/<foreignObject/);
 assert.match(projection,/stop offset="50%" stopColor="#e9f4ff" stopOpacity="\.30"/);
 assert.doesNotMatch(css,/@keyframes simulator-navigation-scan\{[^]*?background-position:/);
 assert.match(vault,/if\(pendingGlintSync.has\(root\)\)return;\s*pendingGlintSync.add\(root\);\s*requestAnimationFrame/);
 assert.match(vault,/setTimeout\(\(\)=>persistSimulatorInspections\(inspectionStorageKey,inspected,realOwnedKeys\),250\)/);
 assert.match(vault,/window.addEventListener\("pagehide",save\)/);
 assert.match(collection,/const visible=useMemo/);
});
test("weapon hit-shape sampling bounds canvas work and reuses sampled artwork across visits",()=>{
 const original=globalThis.document;
 let reads=0,draws=0;
 globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>({drawImage:()=>{draws++},getImageData:(_x,_y,width,height)=>{reads++;return {data:new Uint8ClampedArray(width*height*4).fill(255)};}})})};
 try{
   const image={src:"/test/perf-shape.svg",naturalWidth:2000,naturalHeight:1000};
   const first=sampleWeaponHitShape(image),second=sampleWeaponHitShape({...image});
   assert.equal(first.width,640);assert.equal(first.height,320);
   assert.equal(first,second);assert.equal(reads,1);assert.equal(draws,1);
   sampleWeaponHitShape({...image,src:"/test/perf-shape-2.svg"});
   assert.equal(reads,2);
 }finally{if(original===undefined)delete globalThis.document;else globalThis.document=original;}
});

test("simulator category dropdowns use mouse hover and touch clicks, and select exact activity groups",()=>{
 const vault=read("src/react-app/pages/Vault.tsx"),css=read("src/react-app/components/VaultProjection.css");
 assert.match(vault,/event.pointerType==="mouse"&&itemGroups.length\)setSimulatorHovered\(item.slug\)/);
 assert.match(vault,/aria-expanded=\{itemGroups.length\?expanded:undefined\}/);
 assert.match(vault,/setSimulatorExpanded\(old=>old===item.slug\?null:item.slug\)/);
 assert.match(vault,/expanded&&<div className="simulator-category-dropdown"/);
 assert.match(vault,/onClick=\{\(\)=>openSimulatorGroup\(item,group\)\}/);
 assert.match(vault,/function openSimulatorGroup[\s\S]*?next.activities\?\.find\(activity=>activity.group===group\)[\s\S]*?setCategory\(next\);setActiveGroup\(group\);setActivitySlug\(first.slug\)/);
 assert.match(vault,/\{!simulator&&<header className="collections-heading"/);
 assert.match(css,/\.vault-simulator-screen \.collections-workspace\{display:grid;grid-template-columns:clamp\(134px,12vw,166px\) minmax\(0,1fr\)/);
 assert.match(css,/\.vault-simulator-screen \.collections-subnav\{display:flex!important;flex-direction:column/);
 assert.match(css,/height:clamp\(350px,calc\(100dvh - 234px\),820px\);min-height:0;max-height:none/);
 assert.match(css,/\.vault-simulator-screen \.simulator-category-item \.simulator-uninspected-marker\{position:static/);
});
test("simulator centers exit and seen actions, keeps favourites right, and overlays the owner layout toggle",()=>{
 const vault=read("src/react-app/pages/Vault.tsx"),projection=read("src/react-app/components/VaultProjection.tsx"),css=read("src/react-app/components/VaultProjection.css");
 assert.match(vault,/className="vault-simulator-header-actions"><a href="\/vault" className="vault-simulator-exit"/);
 assert.match(css,/\.vault-simulator-screen \.collections-topline\{display:grid;grid-template-columns:minmax\(0,1fr\) auto minmax\(0,1fr\)/);
 assert.match(css,/\.vault-simulator-header-actions\{display:flex;flex-direction:column;align-items:center;justify-self:center/);
 assert.match(css,/\.vault-simulator-favorites\{[^}]*justify-self:end/);
 assert.match(projection,/ref=\{stage\}[\s\S]*?\{canEditLayout&&!inspecting&&<button type="button" className="vault-projection-move" aria-pressed=\{moving\}/);
 assert.match(css,/\.vault-projection-stage>\.vault-projection-move\{position:absolute;top:3px;right:4px/);
 assert.match(projection,/const sideBySide=!compact/);
 assert.doesNotMatch(projection,/Preview only|vault-projection-footer/);
});

test("cleaned artwork is shared only inside the edge cache; every network request still checks Beta access",async()=>{
 const original=globalThis.caches,entries=new Map();
 let matches=0,writes=0;
 globalThis.caches={default:{
   async match(key){matches++;return entries.get(key.url)?.clone();},
   async put(key,value){writes++;entries.set(key.url,value.clone());},
 }};
 const {sql,objects,request}=fixture();
 try{
   const url="weapon?source=sieve&name=Agape";
   const first=await request(url,7);
   assert.equal(first.status,200);
   assert.match(first.headers.get("cache-control"),/^private, max-age=\d+$/);
   assert.equal(first.headers.get("vary"),"Cookie");
   assert.match(first.headers.get("content-security-policy"),/sandbox/);
   const body=await first.text();assert.doesNotMatch(body,/<rect/);
   const second=await request(url,1);assert.equal(await second.text(),body);
   assert.equal(second.headers.get("cache-control"),first.headers.get("cache-control"));
   assert.equal(objects.length,1);assert.equal(matches,2);assert.equal(writes,1);
   assert.ok([...entries.keys()].every(key=>key.includes("/__discordiny_cache/simulator_art_v")));
   assert.equal((await request(url,0)).status,403);
   assert.equal((await request(url,7,"production")).status,404);
   assert.equal(matches,2,"do not consult the shared cache before the gate");
   const preview=await request("preview");assert.match(preview.headers.get("cache-control"),/no-store/);
   assert.equal(writes,1);
 }finally{sql.close();if(original===undefined)delete globalThis.caches;else globalThis.caches=original;}
});

test("art cache deduplicates loads, cancels abandoned queued weapons, and retains active pictures under pressure",async()=>{
 const started=[],released=[],resolve=new Map();
 const create=src=>({src,shape:null,bytes:12,objectUrl:true});
 const cache=createSimulatorArtCache(src=>{started.push(src);return new Promise(done=>resolve.set(src,()=>done(create(src))));},art=>released.push(art.src),{maxEntries:2,maxBytes:24,concurrency:1});
 const a=cache.acquire("a"),again=cache.acquire("a"),b=cache.acquire("b"),c=cache.acquire("c");
 await new Promise(setImmediate);
 assert.deepEqual(started,["a"]);
 b.release();assert.equal(await b.ready,null);
 resolve.get("a")();const art=await a.ready;assert.equal(await again.ready,art);
 await new Promise(setImmediate);
 assert.deepEqual(started,["a","c"]);
 resolve.get("c")();await c.ready;
 assert.equal(cache.peek("a"),art);
 a.release();again.release();
 const back=cache.acquire("a");assert.equal(back.initial,art);assert.equal(await back.ready,art);
 assert.equal(started.filter(name=>name==="a").length,1);
 const d=cache.acquire("d");await new Promise(setImmediate);resolve.get("d")();await d.ready;
 assert.deepEqual(released,[],"never revoke an artwork that is still in use");
 back.release();assert.deepEqual(released,["a"]);
 c.release();d.release();
});

test("focus zoom translates the existing slot to precise desktop/mobile targets and uniformly fits the painted artwork",()=>{
 for(const compact of [false,true]){
   const canvas=compact?{width:390,height:520}:{width:1000,height:550};
   for(const count of [1,6,14]){
     for(const tier of ["normal","adept"]){
       const placement={x:22,y:66,rotation:73,mirrored:true,size:180};
       const shape=simulatorCombinedWeaponGeometry(placement,canvas,compact,!compact,tier,count);
       for(const aspect of [.4,1,3.8,8]){
         const focus=simulatorFocusTransform(shape,canvas,compact,aspect);
         const targetX=shape.center.x+focus.x*shape.width/100;
         const targetY=shape.center.y+focus.y*shape.height/100;
         assert.ok(Math.abs(targetX-(compact?50:28))<1e-8);
         assert.ok(Math.abs(targetY-(compact?25:50))<1e-8);
         const baseWidth=Math.max(1,shape.width*canvas.width/100-10);
         const baseHeight=Math.max(1,shape.height*canvas.height/100-10);
         const fitted=Math.min(baseWidth,baseHeight*aspect);
         assert.ok(focus.scale>0&&Number.isFinite(focus.scale));
         assert.ok(fitted*focus.scale<=canvas.width*(compact?.91:.53)+1e-8);
         assert.ok(fitted/aspect*focus.scale<=canvas.height*(compact?.38:.78)+1e-8);
       }
     }
   }
 }
 const css=read("src/react-app/components/VaultProjection.css"),projection=read("src/react-app/components/VaultProjection.tsx"),art=read("src/react-app/lib/simulator-art-cache.ts");
 const transitions=css.match(/\.vault-projection-stage:not\(\.editing\) \.vault-projection-weapon\{\s*transition:([^;]+)/)?.[1];
 assert.ok(transitions);assert.doesNotMatch(transitions,/\b(left|top|width|height|padding)\b/);
 assert.match(projection,/const geometryByFamily=useMemo/);
 assert.match(projection,/hit\?\.path&&<WeaponHitOverlay/);
 assert.match(projection,/simulatorArtCache\.acquire/);
 assert.match(art,/indexedDB\.open\("discordiny-simulator-art-v1"/);
 assert.match(art,/canvas\.toBlob\(resolve,"image\/png"\)/);
 assert.match(art,/URL\.revokeObjectURL/);
});

test("same-pool favorites reuse the mounted projection and only admins can export their layout presets",()=>{
 const vault=read("src/react-app/pages/Vault.tsx"),collection=read("src/react-app/components/SimulatorCollection.tsx"),projection=read("src/react-app/components/VaultProjection.tsx");
 assert.match(vault,/key=\{simulator\?selectedSource:/);
 assert.match(vault,/focusRevision=\{animationKey\}/);
 assert.match(collection,/if\(lastFocusRevision.current===focusRevision\)return/);
 assert.match(collection,/setSelectedName\(focusWeapon\?\?null\)/);
 assert.match(projection,/function exportLayouts\(\)\{\s*if\(!moving\)return/);
 assert.match(projection,/for\(const pool of SIMULATOR_SOURCES\)/);
 assert.match(projection,/saved\[source\]=latestLayouts.current/);
 assert.match(projection,/link.download="discordiny-vault-layouts.json"/);
 assert.match(projection,/\{moving&&<div className="vault-projection-transform"[\s\S]*?onClick=\{exportLayouts\}/);
});

test("mobile simulator navigation uses an independent slide-in dialog without changing desktop or normal Vault navigation",()=>{
 const vault=read("src/react-app/pages/Vault.tsx"),projection=read("src/react-app/components/VaultProjection.css"),drawer=read("src/react-app/components/SimulatorPoolDrawer.tsx"),css=read("src/react-app/components/SimulatorPoolDrawer.css");
 assert.match(vault,/\{simulator&&<SimulatorPoolDrawer[^>]*onChoose=\{selectSimulatorPool\}/);
 assert.match(projection,/@media\(max-width:999px\)\{[\s\S]*?\.vault-simulator-screen \.collections-layout>\.collections-main-nav,\s*\.vault-simulator-screen \.collections-workspace>\.collections-subnav\{display:none!important\}/);
 assert.match(projection,/@media\(min-width:1000px\)\{[\s\S]*?\.vault-simulator-screen \.collections-workspace\{display:grid/);
 assert.match(css,/\.simulator-mobile-pool-trigger\{display:none\}/);
 assert.match(css,/@media\(max-width:999px\)\{[\s\S]*?\.simulator-pool-drawer\[open\]\{[^}]*position:fixed;inset:0 auto 0 0/);
 assert.match(css,/@keyframes simulatorPoolDrawerIn\{from\{transform:translateX\(-100%\)\}to\{transform:translateX\(0\)\}\}/);
 assert.match(css,/\.simulator-pool-menu-scroll\{[^}]*overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain/);
 assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
 assert.match(drawer,/dialog.current.showModal\(\)/);
 assert.match(drawer,/aria-haspopup="dialog" aria-controls="simulator-pool-drawer"/);
 assert.match(drawer,/onCancel=\{event=>\{event.preventDefault\(\);close\(\);\}\}/);
 assert.match(drawer,/document.body.style.overflow="hidden"/);
 assert.match(drawer,/document.body.style.overflow=savedOverflow.current/);
 assert.match(drawer,/query.addEventListener\("change",resize\)/);
});

test("mobile drawer browsing does not load intermediate pools; final selection closes and commits the exact activity",()=>{
 const vault=read("src/react-app/pages/Vault.tsx"),drawer=read("src/react-app/components/SimulatorPoolDrawer.tsx"),css=read("src/react-app/components/SimulatorPoolDrawer.css");
 assert.match(drawer,/function showCategory\(next:VaultCategory\)\{[\s\S]*?setBrowseCategory\(next\);setBrowseGroup\(null\)/);
 assert.match(drawer,/\(\)=>setBrowseGroup\(group\),true/);
 assert.match(drawer,/activities.map\(activity=>row\(activity.name,\[activity.weaponSource\],[\s\S]*?\(\)=>choose\(browseCategory,activity\),false/);
 assert.match(drawer,/function choose\(next:VaultCategory,activity\?:VaultActivity\)\{\s*close\(\);\s*onChoose\(next,activity\)/);
 assert.match(vault,/function selectSimulatorPool[\s\S]*?setCategory\(next\);setActiveGroup\(activity\?\.group\?\?null\);setActivitySlug\(activity\?\.slug\)/);
 assert.match(drawer,/simulatorCountUninspectedSources\(uninspectedCounts,unique\)/);
 assert.match(css,/\.simulator-pool-row \.simulator-uninspected-marker\{position:static;flex:none/);
 assert.match(drawer,/if\(browseGroup!==null\)setBrowseGroup\(null\);\s*else setBrowseCategory\(null\)/);
});
