import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {Hono} from "hono";
import {readFileSync} from "node:fs";
import {COSMODROME_SIMULATOR_NAMES,COSMODROME_SVG_NAMES,simulatorSvgKey,defaultSimulatorLayout,readSimulatorLayout,clampSimulatorPoint,readSharedSimulatorLayouts,normalizeSimulatorRotation,simulatorWeaponGeometry,applySimulatorAction,SIMULATOR_MAX_MASTERWORK} from "../src/shared/vault-simulator.ts";
import {removeSimulatorBackdrop,COSMODROME_BACKGROUND_PATH_HASHES} from "../src/worker/game/vault-simulator-art.ts";
import {registerVaultSimulatorRoutes} from "../src/worker/vault-simulator.routes.ts";

const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const fixture=()=>{
 const sql=new DatabaseSync(":memory:");sql.exec("CREATE TABLE weapons(name TEXT,source TEXT,rarity TEXT,activity_type TEXT); CREATE TABLE player_weapons(user_id INTEGER,weapon_name TEXT,masterwork INTEGER); CREATE TABLE player_currencies(user_id INTEGER,currency_name TEXT,amount INTEGER); CREATE TABLE player_upgrade_materials(user_id INTEGER,material_name TEXT,amount INTEGER)");
 for(const name of COSMODROME_SIMULATOR_NAMES)sql.prepare("INSERT INTO weapons VALUES(?,?,?,?)").run(name,"cosmodrome","Legendary","destination");
 sql.prepare("INSERT INTO player_weapons VALUES(?,?,?)").run(7,COSMODROME_SVG_NAMES[0],14);
 sql.prepare("INSERT INTO player_weapons VALUES(?,?,?)").run(1,COSMODROME_SVG_NAMES[1],77);
 const queries=[],objects=[];
 const DB={prepare(query){queries.push(query);let args=[];return{bind(...values){args=values;return this;},async all(){return {results:sql.prepare(query).all(...args)};}};}};
 const ASSETS_BUCKET={async get(key){objects.push(key);return {async text(){return "<svg xmlns='http://www.w3.org/2000/svg'/>";}};}};
 const app=new Hono(),ids=new WeakMap(),owners=new WeakSet();
 app.use("*",async(c,next)=>{const uid=Number(c.req.header("X-Test-User"));if(uid>0)ids.set(c.req.raw,uid);if(uid===7)owners.add(c.req.raw);await next();});
 registerVaultSimulatorRoutes(app,r=>ids.get(r)??null,r=>owners.has(r));
 const request=(path,uid=7,env="beta",method="GET")=>app.request("https://beta.discordiny.com/api/game/vault/simulator/"+path,{method,headers:{"X-Test-User":String(uid)}},{DB,ASSETS_BUCKET,DISCORDINY_ENV:env});
 return {sql,queries,objects,request};
};
test("preview route checks verified owner and exposes a read-only snapshot of only the six requested weapon families",async()=>{
 const {sql,queries,objects,request}=fixture();
 assert.equal((await request("preview",1)).status,403);
 assert.equal((await request("preview",0)).status,403);
 assert.equal((await request("preview",7,"production")).status,404);
 assert.equal((await request("weapon?name="+encodeURIComponent(COSMODROME_SVG_NAMES[0]),1)).status,403);
 assert.equal(queries.length,0);assert.equal(objects.length,0);
 const response=await request("preview");assert.equal(response.status,200);assert.match(response.headers.get("cache-control"),/no-store/);
 const data=await response.json();assert.equal(data.weapons.length,6);
 assert.equal(data.weaponTokens,undefined);assert.equal(data.profile,undefined);
 assert.ok(queries.every(q=>!q.includes("player_currencies")&&!q.includes("player_upgrade_materials")));
 assert.deepEqual(data.weapons[0].normal,{owned:true,masterwork:14});
 assert.deepEqual(data.weapons[0].adept,{owned:false,masterwork:0});
 assert.ok(queries.every(q=>/^SELECT\b/.test(q.trim())));sql.close();
});
test("SVG paths match every existing Cosmodrome icon basename, are owner-only and strictly allowlisted",async()=>{
 const {sql,objects,request}=fixture();
 assert.equal(COSMODROME_SVG_NAMES.length,12);
 const manifest=read("src/react-app/lib/weapon-icon-manifest.ts");
 for(const name of COSMODROME_SVG_NAMES){
   assert.ok(manifest.includes("Cosmodrome/"+name+".png"));
   assert.equal(simulatorSvgKey(name),"weapons/cosmodrome/"+name+".svg");
   const result=await request("weapon?name="+encodeURIComponent(name));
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
   assert.deepEqual(restored[name],{x:100,y:0,rotation:0,mirrored:false});assert.deepEqual(restored[another],defaults[another]);assert.equal(restored.unknown,undefined);
 }
 assert.deepEqual(clampSimulatorPoint({x:-5,y:200},{width:1000,height:500},{width:300,height:170}),{x:15,y:83});
});
test("simulator isolates the free in-banner detail view from the real gameplay Vault",()=>{
 const page=read("src/react-app/pages/VaultSimulator.tsx"),live=read("src/react-app/pages/WeaponVault.tsx"),projection=read("src/react-app/components/VaultProjection.tsx"),css=read("src/react-app/components/VaultProjection.css");
 assert.match(page,/<VaultProjection weapons=\{visible\} selectedName=\{selectedName\} detail=\{detail\}/);
 assert.doesNotMatch(page,/createPortal|\/api\/game\/weapons\/masterwork|\/api\/game\/vault\/weapon-tokens|tokenCost|getMasterworkPreview/);
 assert.match(page,/applySimulatorAction\(old,selected.name,"unlock"\)/);
 assert.match(page,/applySimulatorAction\(old,selected.name,amount\)/);
 assert.match(page,/onClick=\{\(\)=>upgrade\(remaining\)\}/);
 assert.match(live,/const masterworkModal = selectedWeapon && createPortal/);
 assert.match(live,/tokens<weapon.tokenCost/);
 assert.match(live,/disabled=\{masterworking \|\| !selectedPreview\?\.affordable\}/);
 assert.match(projection,/getDestinationBanner\("Cosmodrome"\)/);assert.match(projection,/setPointerCapture/);assert.match(projection,/localStorage.setItem\(STORE/);
 assert.match(projection,/onSelect\(weapon\)/);
 assert.match(projection,/inspecting&&<section className="vault-projection-detail"/);
 assert.match(projection,/backButton.current\?\.focus/);assert.match(projection,/event.key==="Escape"/);
 assert.match(projection,/visible.length>0&&visible.every\(weapon=>weapon.owned\)/);
 assert.match(css,/\.vault-projection-stage\.collection-complete\{border-color:#f4ce73/);
 assert.match(css,/\.vault-projection-weapon\.locked img\{[^}]*brightness\(\.26\)/);
 assert.match(css,/filter:url\("#vault-projection-gold"\)/);
 assert.match(css,/\.vault-projection-stage\.inspecting \.vault-projection-weapon\.inspected\{left:28%/);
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

test("only verified leading export backdrops are removed, leaving other vector details untouched",async()=>{
 const background="<path fill=\"#000000\" opacity=\"1.000000\" stroke=\"none\" d=\"\nM964.000000,701.000000 \n\tC644.206299,701.000000 324.912628,700.993835 5.618963,701.079163 \n\tC2.090523,701.080139 0.887601,700.635193 0.889756,696.619995 \n\tC1.013435,466.148682 1.011920,235.677292 0.894587,5.205967 \n\tC0.892690,1.480418 1.806002,0.912885 5.293049,0.913617 \n\tC439.739105,1.004891 874.185181,1.003625 1308.631226,0.931907 \n\tC1311.908325,0.931366 1313.122803,1.191309 1313.120483,5.130208 \n\tC1312.985596,235.768158 1312.989380,466.406219 1313.099487,697.044189 \n\tC1313.101196,700.556396 1312.285156,701.091858 1308.956665,701.088806 \n\tC1194.137817,700.982239 1079.318970,701.000000 964.000000,701.000000 \nz\"></path>";
 const root='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1312 700">\n';
 const detail='<path fill="#000000" d="M5 5 L20 20 L50 10 Z"></path></svg>';
 const uploaded=root+background+"\n"+detail;
 assert.equal(await removeSimulatorBackdrop("Seventh Seraph CQC-12",uploaded),root+"\n"+detail);
 assert.equal(await removeSimulatorBackdrop("Seventh Seraph CQC-12 (Adept)",uploaded),uploaded);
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
 assert.deepEqual(layout.desktop[name],{x:30,y:31,rotation:0,mirrored:false});
 assert.deepEqual(layout.mobile[name],{x:22,y:45,rotation:0,mirrored:false});
 const saved={desktop:{...layout.desktop,[name]:{x:40,y:39,rotation:-15,mirrored:true}}};
 assert.deepEqual(readSharedSimulatorLayouts(saved,legacy).desktop[name],{x:40,y:39,rotation:345,mirrored:true});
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
