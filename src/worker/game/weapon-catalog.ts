type CatalogEntry = { name:string; emoji_id:string|null; rarity:string|null; source:string|null; activity_type:string|null };
type SourceEntry = CatalogEntry & {source:string};
type CatalogContext = {env:{DB:D1Database};req:{url:string};executionCtx:{waitUntil(promise:Promise<unknown>):void}};
type SourceMode = "exact"|"trim-lower"|"lower";
const TTL = 300;

// Only immutable-between-edits catalogue metadata goes into a shared edge cache.
async function cached(c:CatalogContext, key:string, read:()=>Promise<CatalogEntry[]>):Promise<{results:CatalogEntry[]}> {
  const request = new Request(new URL("/__discordiny_cache/weapon_catalog_v1/"+encodeURIComponent(key),c.req.url).toString());
  try {
    const hit = await caches.default.match(request);
    if(hit) return {results:await hit.json() as CatalogEntry[]};
  } catch { /* cache failure must not block gameplay */ }
  const rows = await read();
  // Do not fill the cache with arbitrary nonexistent user-supplied sources.
  if(rows.length) c.executionCtx.waitUntil(caches.default.put(request,new Response(JSON.stringify(rows),{
    headers:{"Content-Type":"application/json","Cache-Control":`public, max-age=${TTL}`},
  })).catch(()=>{}));
  return {results:rows};
}

export function sourceWeaponCatalog(c:CatalogContext,source:string,mode:SourceMode="exact"):Promise<{results:SourceEntry[]}> {
  const predicate = mode==="trim-lower"?"lower(trim(source))":mode==="lower"?"lower(source)":"source";
  return cached(c,`source:${mode}:${source}`,async()=>(
    await c.env.DB.prepare(`SELECT name,emoji_id,rarity,source,activity_type FROM weapons WHERE ${predicate} = ? ORDER BY name`).bind(source).all<SourceEntry>()
  ).results) as Promise<{results:SourceEntry[]}>;
}

export function allWeaponCatalog(c:CatalogContext,mode:"name"|"source"|"sourced"="name"):Promise<{results:CatalogEntry[]}> {
  const suffix = mode==="source"?" ORDER BY source,name":mode==="sourced"?" WHERE source IS NOT NULL":" ORDER BY name";
  return cached(c,`all:${mode}`,async()=>(
    await c.env.DB.prepare("SELECT name,emoji_id,rarity,source,activity_type FROM weapons"+suffix).all<CatalogEntry>()
  ).results);
}
