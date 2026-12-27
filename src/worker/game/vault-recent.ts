type HistoryRow={name:string;source?:string|null;acquiredAt:string};
type CatalogRow={name:string;source:string|null};
type OwnedRow={weapon_name:string;masterwork:number};
const key=(name:string)=>name.trim().toLowerCase();
const base=(name:string)=>key(name.replace(/\s*\((Adept|Timelost|Harrowed)\)\s*$/i,""));
const time=(value:string)=>Date.parse(value.replace(" ","T")+(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)?"":"Z"));
const missingTable=(error:unknown,table:string)=>String(error).includes("no such table: "+table);

// A partial expression index makes each latest-award lookup a single seek,
// rather than joining every historic event to every owned weapon and ranking it.
const feedFilter="weapon_name IS NOT NULL AND UPPER(result) IN ('CLEAR','WIPE','DROP') AND activity_type NOT IN ('masterwork','legendary_achievement','exotic_achievement','achievement_reset')";
const feedIndex="idx_vault_feed_latest_v1",legacyIndex="idx_vault_legacy_latest_v1";
const missingIndex=(error:unknown,index:string)=>String(error).includes("no such index: "+index);
async function indexedHistory(db:D1Database,userId:number,legacy:boolean):Promise<HistoryRow[]> {
  const table=legacy?"vault_weapon_drops":"global_activity_feed";
  const date=legacy?"acquired_at":"created_at",index=legacy?legacyIndex:feedIndex;
  const filter=legacy?"":" AND "+feedFilter;
  const select=`WITH owned AS (
      SELECT lower(trim(weapon_name)) AS normalized, MIN(weapon_name) AS name
      FROM player_weapons WHERE user_id=? GROUP BY lower(trim(weapon_name))
    )
    SELECT p.name, ${legacy?"f.source,":""} f.${date} AS acquiredAt
    FROM owned p JOIN ${table} f ON f.id=(
      SELECT id FROM ${table} INDEXED BY ${index}
      WHERE user_id=? AND lower(trim(weapon_name))=p.normalized${filter}
      ORDER BY julianday(${date}) DESC,id DESC LIMIT 1
    )
    ORDER BY julianday(f.${date}) DESC,f.id DESC LIMIT 15`;
  const read=()=>db.prepare(select).bind(userId,userId).all<HistoryRow>();
  try{return (await read()).results;}
  catch(error){
    if(legacy&&missingTable(error,table))return [];
    if(!missingIndex(error,index))throw error;
    // Install only if the indexed query reports a missing index. No schema
    // catalogue probes or repeated CREATE statements on ordinary Vault loads.
    await db.prepare(`CREATE INDEX IF NOT EXISTS ${index} ON ${table}
      (user_id,lower(trim(weapon_name)),julianday(${date}) DESC,id DESC)${legacy?"":" WHERE "+feedFilter}`).run();
    return (await read()).results;
  }
}
export async function readVaultRecentHistory(db:D1Database,userId:number):Promise<HistoryRow[]> {
  const [feed,legacy]=await Promise.all([indexedHistory(db,userId,false),indexedHistory(db,userId,true)]);
  return [...feed,...legacy];
}

export function recentVaultWeapons(history:readonly HistoryRow[],catalog:readonly CatalogRow[],owned:readonly OwnedRow[]) {
  const sources=new Map<string,string>(),baseSources=new Map<string,string>();
  for(const item of catalog){
    if(!item.source?.trim())continue;
    sources.set(key(item.name),item.source);
    if(!baseSources.has(base(item.name)))baseSources.set(base(item.name),item.source);
  }
  const ownership=new Map(owned.map(row=>[key(row.weapon_name),row]));
  const seen=new Set<string>();
  const result:{name:string;source:string;acquiredAt:string;masterwork:number}[]=[];
  for(const row of [...history].sort((a,b)=>time(b.acquiredAt)-time(a.acquiredAt))){
    const name=key(row.name),weapon=ownership.get(name);
    if(!weapon||seen.has(name)||!Number.isFinite(time(row.acquiredAt)))continue;
    const source=sources.get(name)??baseSources.get(base(row.name))??row.source;
    if(!source?.trim())continue;
    seen.add(name);
    result.push({name:weapon.weapon_name,source,acquiredAt:row.acquiredAt,masterwork:Number(weapon.masterwork)});
    if(result.length===15)break;
  }
  return result;
}

export async function readVaultFavorites(db:D1Database,userId:number){
  const read=()=>db.prepare("SELECT weapon_name FROM vault_weapon_favorites WHERE user_id = ? ORDER BY created_at ASC").bind(userId).all<{weapon_name:string}>();
  try{return await read();}catch(error){
    if(!missingTable(error,"vault_weapon_favorites"))throw error;
    await db.prepare("CREATE TABLE IF NOT EXISTS vault_weapon_favorites (user_id INTEGER NOT NULL, weapon_name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user_id,weapon_name))").run();
    return read();
  }
}
