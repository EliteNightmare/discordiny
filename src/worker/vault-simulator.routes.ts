import type {Hono,MiddlewareHandler} from "hono";
import {COSMODROME_SIMULATOR_NAMES,COSMODROME_SVG_NAMES,simulatorSvgKey,type VaultSimulatorSnapshot,type SimulatorWeapon} from "../shared/vault-simulator.ts";
import {removeSimulatorBackdrop} from "./game/vault-simulator-art.ts";
import {readPoolOwnership} from "./game/weapon-ownership.ts";

// Deliberately separate from the gameplay Vault endpoint: that endpoint can
// publish collection accomplishments on GET. Preview reads must never do so.
const PREFIX="/api/game/vault/simulator";
const source="cosmodrome";
type CatalogRow={name:string;source:string|null;rarity:string|null;activity_type:string|null};
export function registerVaultSimulatorRoutes(app:Hono<{Bindings:Env}>,getPlayer:(request:Request)=>number|null,isOwner:(request:Request)=>boolean){
  const gate:MiddlewareHandler<{Bindings:Env}>=async(c,next)=>{
    if(c.env.DISCORDINY_ENV!=="beta")return c.json({error:"Unavailable"},404);
    if(!isOwner(c.req.raw)||getPlayer(c.req.raw)===null)return c.json({error:"Developer access required"},403);
    c.header("Cache-Control","private, no-store");
    await next();
  };
  app.use(PREFIX+"/*",gate);
  app.get(PREFIX+"/preview",async c=>{
    const uid=getPlayer(c.req.raw)!;
    const [catalog,owned]=await Promise.all([
      c.env.DB.prepare("SELECT name,source,rarity,activity_type FROM weapons WHERE source=? ORDER BY name").bind(source).all<CatalogRow>(),
      readPoolOwnership(c.env.DB,uid,COSMODROME_SVG_NAMES.map(name=>({name})),"catalog"),
    ]);
    const ownedMap=new Map(owned.results.map(row=>[row.weapon_name.trim().toLowerCase(),row.masterwork]));
    const catalogMap=new Map(catalog.results.map(row=>[row.name.trim().toLowerCase(),row]));
    const weapons:SimulatorWeapon[]=COSMODROME_SIMULATOR_NAMES.map(name=>{
      const row=catalogMap.get(name.toLowerCase());
      const variant=(displayName:string)=>{
        const key=displayName.toLowerCase();
        return {owned:ownedMap.has(key),masterwork:ownedMap.get(key)??0};
      };
      return {name,source,rarity:row?.rarity??null,activityType:row?.activity_type??null,variantSuffix:"Adept",normal:variant(name),adept:variant(name+" (Adept)")};
    });
    const snapshot:VaultSimulatorSnapshot={authenticated:true,weapons};
    return c.json(snapshot);
  });
  app.get(PREFIX+"/weapon",async c=>{
    const name=c.req.query("name")??"";
    const key=simulatorSvgKey(name);
    if(!key)return c.json({error:"Unknown simulator weapon"},404);
    const object=await c.env.ASSETS_BUCKET.get(key);
    if(!object)return c.json({error:"SVG not found"},404);
    // SVGs are displayed only as img resources, and directly opening the
    // asset must not execute active content under the authenticated origin.
    const artwork=await removeSimulatorBackdrop(name,await object.text());
    return new Response(artwork,{headers:{
      "Content-Type":"image/svg+xml",
      "Cache-Control":"private, no-store",
      "X-Content-Type-Options":"nosniff",
      "Content-Security-Policy":"sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:",
      "Cross-Origin-Resource-Policy":"same-origin",
    }});
  });
}
