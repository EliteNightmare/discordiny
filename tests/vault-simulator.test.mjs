import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {Hono} from "hono";
import {readFileSync} from "node:fs";
import {COSMODROME_SIMULATOR_NAMES,COSMODROME_SVG_NAMES,simulatorSvgKey,defaultSimulatorLayout,readSimulatorLayout,clampSimulatorPoint} from "../src/shared/vault-simulator.ts";
import {registerVaultSimulatorRoutes} from "../src/worker/vault-simulator.routes.ts";
import {WEAPON_TOKEN,WEAPON_TOKEN_COST} from "../src/shared/weapon-tokens.ts";

const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const fixture=()=>{
 const sql=new DatabaseSync(":memory:");sql.exec("CREATE TABLE weapons(name TEXT,source TEXT,rarity TEXT,activity_type TEXT); CREATE TABLE player_weapons(user_id INTEGER,weapon_name TEXT,masterwork INTEGER); CREATE TABLE player_currencies(user_id INTEGER,currency_name TEXT,amount INTEGER); CREATE TABLE player_upgrade_materials(user_id INTEGER,material_name TEXT,amount INTEGER)");
 for(const name of COSMODROME_SIMULATOR_NAMES)sql.prepare("INSERT INTO weapons VALUES(?,?,?,?)").run(name,"cosmodrome","Legendary","destination");
 sql.prepare("INSERT INTO player_weapons VALUES(?,?,?)").run(7,COSMODROME_SVG_NAMES[0],14);
 sql.prepare("INSERT INTO player_weapons VALUES(?,?,?)").run(1,COSMODROME_SVG_NAMES[1],77);
 sql.prepare("INSERT INTO player_currencies VALUES(?,?,?)").run(7,WEAPON_TOKEN,30);
 sql.prepare("INSERT INTO player_upgrade_materials VALUES(?,?,?)").run(7,"Enhancement Core",500);
 const queries=[],objects=[];
 const DB={prepare(query){queries.push(query);let args=[];return{bind(...values){args=values;return this;},async all(){return {results:sql.prepare(query).all(...args)};}};}};
 const ASSETS_BUCKET={async get(key){objects.push(key);return {body:"<svg xmlns='http://www.w3.org/2000/svg'/>"};}};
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
 assert.equal(data.weaponTokens,30);assert.equal(data.profile.upgradeMaterials["Enhancement Core"],500);
 assert.deepEqual(data.weapons[0].normal,{owned:true,masterwork:14,tokenCost:WEAPON_TOKEN_COST.destinations.normal});
 assert.deepEqual(data.weapons[0].adept,{owned:false,masterwork:0,tokenCost:WEAPON_TOKEN_COST.destinations.adept});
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
   assert.deepEqual(restored[name],{x:100,y:0});assert.deepEqual(restored[another],defaults[another]);assert.equal(restored.unknown,undefined);
 }
 assert.deepEqual(clampSimulatorPoint({x:-5,y:200},{width:1000,height:500},{width:300,height:170}),{x:15,y:83});
});
test("simulator shares the current modal, uses side-by-side hover text, and routes simulated actions away from gameplay writes",()=>{
 const page=read("src/react-app/pages/WeaponVault.tsx"),projection=read("src/react-app/components/VaultProjection.tsx"),css=read("src/react-app/components/VaultProjection.css");
 assert.match(page,/if\(simulator\)return <div.*<VaultProjection.*\{masterworkModal\}/);assert.match(page,/const masterworkModal = selectedWeapon && createPortal/);
 const buy=page.slice(page.indexOf("async function buyWeapon"),page.indexOf("async function adminSetWeapon"));
 assert.ok(buy.indexOf("if(simulator)")<buy.indexOf('fetch("/api/game/vault/weapon-tokens"'));
 const mw=page.slice(page.indexOf("async function masterworkWeapon"),page.indexOf("async function selectWeaponForMasterwork"));
 assert.ok(mw.indexOf("if(simulator)")<mw.indexOf('"/api/game/weapons/masterwork"'));
 assert.match(projection,/getDestinationBanner\("Cosmodrome"\)/);assert.match(projection,/setPointerCapture/);assert.match(projection,/localStorage.setItem\(STORE/);
 assert.match(projection,/if\(!moving\)onSelect\(weapon\)/);
 assert.match(css,/\.vault-projection-weapon.selected img/);assert.match(css,/\.vault-projection-tooltip.left/);assert.doesNotMatch(css,/\.vault-projection-tooltip\{[^}]*background:/);
 assert.match(read("src/worker/index.ts"),/registerVaultSimulatorRoutes\(app,request=>betaPlayerRequests.get\(request\)\?\?null,request=>betaOwnerRequests.has\(request\)\)/);
 assert.match(read("src/react-app/App.tsx"),/path === "\/vault\/simulator"/);
});
