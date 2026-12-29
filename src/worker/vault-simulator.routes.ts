import type {Hono,MiddlewareHandler} from "hono";
import {SIMULATOR_ART_VERSION,SIMULATOR_SOURCES,simulatorSvgCandidates,buildSimulatorWeapons,simulatorDisplayWeapons,type VaultSimulatorSnapshot} from "../shared/vault-simulator.ts";
import {removeSimulatorBackdrop} from "./game/vault-simulator-art.ts";

const PREFIX="/api/game/vault/simulator";
type CatalogRow={name:string;source:string|null;rarity:string|null;activity_type:string|null};
const sources=new Set(SIMULATOR_SOURCES);
const ART_TTL=3600;
const artHeaders={
  "Content-Type":"image/svg+xml",
  "X-Content-Type-Options":"nosniff",
  "Content-Security-Policy":"sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:",
  "Cross-Origin-Resource-Policy":"same-origin",
};
function privateArt(response:Response){
  const headers=new Headers(artHeaders);
  headers.set("Cache-Control",`private, max-age=${ART_TTL}`);
  headers.set("Vary","Cookie");
  return new Response(response.body,{headers});
}
// Cache only shared catalogue metadata; never cache the player's collection.
const cache=new WeakMap<D1Database,{expires:number;data:Promise<CatalogRow[]>}>();
function simulatorCatalog(db:D1Database){
  const hit=cache.get(db);if(hit&&hit.expires>Date.now())return hit.data;
  const data=db.prepare("SELECT name,source,rarity,activity_type FROM weapons WHERE lower(trim(source)) IN ("+SIMULATOR_SOURCES.map(()=>"?").join(",")+") ORDER BY source,name")
    .bind(...SIMULATOR_SOURCES).all<CatalogRow>().then(result=>result.results).catch(error=>{cache.delete(db);throw error;});
  cache.set(db,{expires:Date.now()+300000,data});return data;
}
export function registerVaultSimulatorRoutes(app:Hono<{Bindings:Env}>,getPlayer:(request:Request)=>number|null,isOwner:(request:Request)=>boolean=()=>false){
  const gate:MiddlewareHandler<{Bindings:Env}>=async(c,next)=>{
    if(c.env.DISCORDINY_ENV!=="beta")return c.json({error:"Unavailable"},404);
    // The global Beta middleware has already verified the session and invitation.
    if(getPlayer(c.req.raw)===null)return c.json({error:"Beta access required"},403);
    c.header("Cache-Control","private, no-store");
    await next();
  };
  app.use(PREFIX+"/*",gate);
  app.get(PREFIX+"/preview",async c=>{
    const uid=getPlayer(c.req.raw)!;
    const [catalog,owned,favorites]=await Promise.all([
      simulatorCatalog(c.env.DB),
      c.env.DB.prepare("SELECT weapon_name,masterwork FROM player_weapons WHERE user_id=?").bind(uid).all<{weapon_name:string;masterwork:number}>(),
      c.env.DB.prepare("SELECT weapon_name FROM vault_weapon_favorites WHERE user_id=? ORDER BY created_at ASC").bind(uid).all<{weapon_name:string}>().then(rows=>rows.results.map(row=>row.weapon_name)).catch(()=>[]),
    ]);
    const snapshot:VaultSimulatorSnapshot={authenticated:true,playerId:uid,canEditLayout:isOwner(c.req.raw)===true,weapons:buildSimulatorWeapons(catalog,owned.results),favorites};
    return c.json(snapshot);
  });
  app.get(PREFIX+"/weapon",async c=>{
    const name=c.req.query("name")??"",source=(c.req.query("source")??"cosmodrome").trim().toLowerCase();
    if(!sources.has(source))return c.json({error:"Unknown simulator source"},404);
    let keys=simulatorSvgCandidates(name,source);
    // New catalog weapons can use SVGs even if the PNG manifest has not been
    // updated yet. Validate against the same source, never arbitrary R2 paths.
    if(!keys.length){
      if(!simulatorSvgCandidates(name,source,true).length)return c.json({error:"Unknown simulator weapon"},404);
      const catalog=await simulatorCatalog(c.env.DB);
      const known=simulatorDisplayWeapons(buildSimulatorWeapons(catalog,[])).find(w=>w.source===source&&w.name.toLowerCase()===name.toLowerCase());
      if(known)keys=simulatorSvgCandidates(known.name,source,true);
    }
    if(!keys.length)return c.json({error:"SVG not found"},404);
    // Canonical, internal cache key; only shared artwork is cached, never
    // ownership or invitation data. Authentication runs before every edge lookup.
    const cacheKey=new Request(new URL("/__discordiny_cache/simulator_art_v"+SIMULATOR_ART_VERSION+"/"+encodeURIComponent(keys[0]),c.req.url));
    try{
      const cached=await caches.default.match(cacheKey);
      if(cached){c.header("Cache-Control",`private, max-age=${ART_TTL}`);return privateArt(cached);}
    }catch{/* Local development or cache failure still reads R2. */}
    for(const key of keys){
      const object=await c.env.ASSETS_BUCKET.get(key);
      if(!object)continue;
      // Apply backdrop detection to every collection. SVGs cannot execute
      // as active page documents.
      const svg=await object.text();
      const artwork=await removeSimulatorBackdrop(name,svg);
      const cleaned=new Response(artwork,{headers:{...artHeaders,"Cache-Control":`public, max-age=${ART_TTL}`}});
      try{
        const write=caches.default.put(cacheKey,cleaned.clone()).catch(()=>{});
        try{c.executionCtx.waitUntil(write);}catch{void write;}
      }catch{/* Cache API is optional. */}
      c.header("Cache-Control",`private, max-age=${ART_TTL}`);
      return privateArt(cleaned);
    }
    return c.json({error:"SVG not found"},404);
  });
}
