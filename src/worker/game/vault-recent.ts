type HistoryRow={name:string;source?:string|null;acquiredAt:string};
type CatalogRow={name:string;source:string|null};
type OwnedRow={weapon_name:string;masterwork:number};
const key=(name:string)=>name.trim().toLowerCase();
const base=(name:string)=>key(name.replace(/\s*\((Adept|Timelost|Harrowed)\)\s*$/i,""));
const time=(value:string)=>Date.parse(value.replace(" ","T")+(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)?"":"Z"));
const missingTable=(error:unknown,table:string)=>String(error).includes("no such table: "+table);

export async function readVaultRecentHistory(db:D1Database,userId:number):Promise<HistoryRow[]> {
  // Feed rows are written on completed, committed weapon rewards by website
  // activities, caches and the Destiny collector. Never use achievement rows.
  const feed=db.prepare(`SELECT name, acquiredAt FROM (SELECT p.weapon_name AS name, f.created_at AS acquiredAt,f.id AS eventId, ROW_NUMBER() OVER (PARTITION BY lower(trim(p.weapon_name)) ORDER BY julianday(f.created_at) DESC,f.id DESC) AS position
    FROM global_activity_feed f JOIN player_weapons p
      ON p.user_id=f.user_id AND lower(trim(p.weapon_name))=lower(trim(f.weapon_name))
    WHERE f.user_id=? AND f.weapon_name IS NOT NULL AND UPPER(f.result) IN ('CLEAR','WIPE','DROP')
      AND f.activity_type NOT IN ('masterwork','legendary_achievement','exotic_achievement','achievement_reset')
     ) WHERE position=1 ORDER BY julianday(acquiredAt) DESC,eventId DESC LIMIT 15`).bind(userId).all<HistoryRow>();
  // Preserve older records when the optional, original drop-history table
  // still exists. Do not require the old trigger or fabricate acquisition dates.
  const legacy=db.prepare(`SELECT name, source, acquiredAt FROM (SELECT p.weapon_name AS name, d.source,d.acquired_at AS acquiredAt,d.id AS eventId, ROW_NUMBER() OVER (PARTITION BY lower(trim(p.weapon_name)) ORDER BY julianday(d.acquired_at) DESC,d.id DESC) AS position
    FROM vault_weapon_drops d JOIN player_weapons p
      ON p.user_id=d.user_id AND lower(trim(p.weapon_name))=lower(trim(d.weapon_name))
    WHERE d.user_id=?) WHERE position=1 ORDER BY julianday(acquiredAt) DESC,eventId DESC LIMIT 15`).bind(userId).all<HistoryRow>()
    .catch(()=>({results:[] as HistoryRow[]}));
  const [a,b]=await Promise.all([feed,legacy]);
  return [...a.results,...b.results];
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
