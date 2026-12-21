import { CACHE_DEFINITIONS, CACHE_KINDS, isCacheKind, type CacheKind, type CacheObjectiveKey, type CacheProgress } from "../../shared/pinnacle-caches.ts";
import { ACTIVITIES } from "./activities.ts";
import { weeklyCacheStart, type WeeklyObjectiveKey } from "../../shared/weekly-caches.ts";

const pools: Record<CacheObjectiveKey, Readonly<Record<string, {name:string;weapon_source:string}>>> = {
  raid:{...ACTIVITIES.raids,...ACTIVITIES.daily.raids},
  dungeon:{...ACTIVITIES.dungeons,...ACTIVITIES.daily.dungeons},
  solo_ops:ACTIVITIES.solo_ops,
  fireteam_ops:ACTIVITIES.fireteam_ops,
  arena_ops:ACTIVITIES.arena_ops,
  infiltration:ACTIVITIES.infiltrations,
  showdown:ACTIVITIES.showdowns,
  crawl_secret:ACTIVITIES.crawls,
};
function storageId(objective:CacheObjectiveKey,id:string):string {
  return objective==="raid" || objective==="dungeon" ? id : objective+":"+id;
}
export function cacheClearForActivity(objective:CacheObjectiveKey,id:string) {
  const pool=pools[objective];
  if (!pool || !Object.prototype.hasOwnProperty.call(pool,id)) return undefined;
  const kind=CACHE_KINDS.find(kind=>CACHE_DEFINITIONS[kind].objectives.some(o=>o.key===objective))!;
  return {kind,activityId:storageId(objective,id)};
}
export function cacheWeaponSources(kind:CacheKind):string[] {
  return [...new Set(CACHE_DEFINITIONS[kind].objectives.flatMap(o=>Object.values(pools[o.key]).map(a=>a.weapon_source)))];
}
// Keep only fully ready, unclaimed historical caches in a small index.
// The SQL uses the same canonical activity IDs and thresholds as the UI
// and claim guard, including the distinction between Pinnacle and daily showdowns.
const sqlLiteral=(s:string)=>"'"+s.replaceAll("'","''")+"'";
const readinessHaving=CACHE_KINDS.map(kind=>{
  const thresholds=CACHE_DEFINITIONS[kind].objectives.map(o=>{
    const ids=Object.keys(pools[o.key]).map(id=>sqlLiteral(storageId(o.key,id)));
    return `SUM(CASE WHEN p.activity_id IN (${ids.join(",")}) THEN 1 ELSE 0 END)>=${o.required}`;
  });
  return "(p.kind="+sqlLiteral(kind)+" AND "+thresholds.join(" AND ")+")";
}).join(" OR ");
// Include the definitions in the migration identity, so adding an activity
// or changing a requirement automatically rebuilds the derived index once.
const readinessVersion="ready_v1_"+Array.from(readinessHaving).reduce(
  (hash,ch)=>BigInt.asUintN(64,(hash^BigInt(ch.charCodeAt(0)))*1099511628211n),14695981039346656037n
).toString(16);
const pinnacleInitialized=new WeakSet<D1Database>();
export async function ensurePinnacleTables(db:D1Database) {
  if(pinnacleInitialized.has(db))return;
  try{
    if((await db.prepare("SELECT 1 FROM pinnacle_read_migrations WHERE id=?").bind(readinessVersion).all()).results.length){
      pinnacleInitialized.add(db);return;
    }
  }catch{/* fresh or pre-optimization database */}
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS pinnacle_clears_reset1 (user_id INTEGER NOT NULL, day INTEGER NOT NULL, kind TEXT NOT NULL, activity_id TEXT NOT NULL, PRIMARY KEY(user_id,day,kind,activity_id))"),
    db.prepare("CREATE TABLE IF NOT EXISTS pinnacle_claims_reset1 (user_id INTEGER NOT NULL, day INTEGER NOT NULL, kind TEXT NOT NULL, token TEXT NOT NULL, PRIMARY KEY(user_id,day,kind))"),
    db.prepare("CREATE TABLE IF NOT EXISTS weekly_cache_clears (user_id INTEGER NOT NULL, week_start INTEGER NOT NULL, kind TEXT NOT NULL, objective TEXT NOT NULL, activity_id TEXT NOT NULL, day INTEGER NOT NULL, PRIMARY KEY(user_id,week_start,kind,objective,activity_id,day))"),
    db.prepare("CREATE TABLE IF NOT EXISTS weekly_cache_runs_v2 (user_id INTEGER NOT NULL, week_start INTEGER NOT NULL, kind TEXT NOT NULL, objective TEXT NOT NULL, activity_id TEXT NOT NULL, clear_count INTEGER NOT NULL, PRIMARY KEY(user_id,week_start,kind,objective,activity_id))"),
    db.prepare("CREATE TABLE IF NOT EXISTS pinnacle_ready_reset1 (user_id INTEGER NOT NULL, day INTEGER NOT NULL, kind TEXT NOT NULL, PRIMARY KEY(user_id,day,kind)) WITHOUT ROWID"),
    db.prepare("CREATE TABLE IF NOT EXISTS pinnacle_read_migrations(id TEXT PRIMARY KEY) WITHOUT ROWID"),
    db.prepare("DELETE FROM pinnacle_ready_reset1 WHERE NOT EXISTS(SELECT 1 FROM pinnacle_read_migrations WHERE id=?)").bind(readinessVersion),
    db.prepare("DROP TRIGGER IF EXISTS pinnacle_ready_on_clear_v1"),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS pinnacle_ready_on_clear_v1 AFTER INSERT ON pinnacle_clears_reset1
      WHEN NOT EXISTS(SELECT 1 FROM pinnacle_ready_reset1 WHERE user_id=NEW.user_id AND day=NEW.day AND kind=NEW.kind)
       AND NOT EXISTS(SELECT 1 FROM pinnacle_claims_reset1 WHERE user_id=NEW.user_id AND day=NEW.day AND kind=NEW.kind)
      BEGIN INSERT OR IGNORE INTO pinnacle_ready_reset1
       SELECT p.user_id,p.day,p.kind FROM pinnacle_clears_reset1 p
       WHERE p.user_id=NEW.user_id AND p.day=NEW.day AND p.kind=NEW.kind
       GROUP BY p.user_id,p.day,p.kind HAVING ${readinessHaving}; END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS pinnacle_ready_on_claim_v1 AFTER INSERT ON pinnacle_claims_reset1
      BEGIN DELETE FROM pinnacle_ready_reset1 WHERE user_id=NEW.user_id AND day=NEW.day AND kind=NEW.kind; END`),
    // One-time backfill preserves all historical claimable caches. Never
    // expire earned rewards or repeatedly scan incomplete historical days.
    db.prepare(`INSERT OR IGNORE INTO pinnacle_ready_reset1
      SELECT p.user_id,p.day,p.kind FROM pinnacle_clears_reset1 p
      WHERE NOT EXISTS(SELECT 1 FROM pinnacle_read_migrations WHERE id=?)
        AND NOT EXISTS(SELECT 1 FROM pinnacle_claims_reset1 c WHERE c.user_id=p.user_id AND c.day=p.day AND c.kind=p.kind)
      GROUP BY p.user_id,p.day,p.kind HAVING ${readinessHaving}`).bind(readinessVersion),
    db.prepare("DELETE FROM pinnacle_read_migrations WHERE id<>?").bind(readinessVersion),
    db.prepare("INSERT OR IGNORE INTO pinnacle_read_migrations VALUES(?)").bind(readinessVersion),
  ]);
  pinnacleInitialized.add(db);
}
// Called only when the server has established successful completion, never from tracker ingestion.
export async function appendCacheClear(db:D1Database,writes:D1PreparedStatement[],user:number,day:number,objective:WeeklyObjectiveKey,id:string,completedAt=Date.now()) {
  // Daily Showdowns are weekly progress only. Keep them out of the
  // daily Pinnacle objective and both Pinnacle loot pools.
  const clear=objective==="daily_showdown"
    ? (Object.prototype.hasOwnProperty.call(ACTIVITIES.daily.showdowns,id)?{kind:"pinnacle" as const,activityId:id}:undefined)
    : cacheClearForActivity(objective,id);
  if (!clear) return;
  await ensurePinnacleTables(db);
  if(objective!=="daily_showdown")writes.push(db.prepare("INSERT OR IGNORE INTO pinnacle_clears_reset1(user_id,day,kind,activity_id) VALUES(?,?,?,?)").bind(user,day,clear.kind,clear.activityId));
  // Previous weekly records are a conservative historical minimum (one
  // clear per activity/day). New successful runs increment every time.
  writes.push(db.prepare("INSERT INTO weekly_cache_runs_v2(user_id,week_start,kind,objective,activity_id,clear_count) VALUES(?,?,?,?,?,1) ON CONFLICT(user_id,week_start,kind,objective,activity_id) DO UPDATE SET clear_count=clear_count+1").bind(user,weeklyCacheStart(completedAt),clear.kind,objective,id));
}
export type CacheClearRow={day:number;kind:string;activity_id:string;claimed:number};
export function buildCacheProgress(rows:CacheClearRow[],day:number):CacheProgress[] {
  const groups=new Map<string,{day:number;kind:CacheKind;ids:Set<string>;claimed:boolean}>();
  for (const row of rows) {
    if (!isCacheKind(row.kind) || row.day>day) continue;
    const key=row.day+":"+row.kind;
    if (!groups.has(key)) groups.set(key,{day:row.day,kind:row.kind,ids:new Set(),claimed:!!row.claimed});
    groups.get(key)!.ids.add(row.activity_id);
  }
  for(const kind of CACHE_KINDS) if(!groups.has(day+":"+kind)) groups.set(day+":"+kind,{day,kind,ids:new Set(),claimed:false});
  return [...groups.values()].map(g=>{
    const objectives=CACHE_DEFINITIONS[g.kind].objectives.map(o=>({...o,completed:Object.entries(pools[o.key]).filter(([id])=>g.ids.has(storageId(o.key,id))).map(([id,a])=>({id,name:a.name}))}));
    return {day:g.day,kind:g.kind,claimed:g.claimed,objectives,completed:objectives.flatMap(o=>o.completed.map(a=>storageId(o.key,a.id))),
      requiredCount:objectives.reduce((sum,o)=>sum+o.required,0),
      completedCount:objectives.reduce((sum,o)=>sum+Math.min(o.required,o.completed.length),0),
      ready:objectives.every(o=>o.completed.length>=o.required)};
  }).filter(g=>g.day===day || (g.ready&&!g.claimed));
}
export async function getPinnacleProgress(db:D1Database,user:number,day:number) {
  await ensurePinnacleTables(db);
  const rows=await db.prepare(`SELECT p.day,p.kind,p.activity_id,CASE WHEN c.token IS NULL THEN 0 ELSE 1 END AS claimed
    FROM pinnacle_clears_reset1 p LEFT JOIN pinnacle_claims_reset1 c ON c.user_id=p.user_id AND c.day=p.day AND c.kind=p.kind
    WHERE p.user_id=? AND p.day=?
    UNION ALL
    SELECT p.day,p.kind,p.activity_id,0 AS claimed FROM pinnacle_ready_reset1 ready
    CROSS JOIN pinnacle_clears_reset1 p ON p.user_id=ready.user_id AND p.day=ready.day AND p.kind=ready.kind
    WHERE ready.user_id=? AND ready.day<?
    ORDER BY 1 DESC,3`).bind(user,day,user,day).all<CacheClearRow>();
  return buildCacheProgress(rows.results??[],day);
}
// Check each objective inside the same atomic batch as the claim and rewards.
export function cacheClaimInsert(db:D1Database,user:number,day:number,kind:CacheKind,token:string) {
  const values:(string|number)[]=[user,day,kind,token];
  const conditions=CACHE_DEFINITIONS[kind].objectives.map(o=>{
    const ids=Object.keys(pools[o.key]).map(id=>storageId(o.key,id));
    values.push(user,day,kind,...ids,o.required);
    return "(SELECT COUNT(*) FROM pinnacle_clears_reset1 WHERE user_id=? AND day=? AND kind=? AND activity_id IN ("+ids.map(()=>"?").join(",")+"))>=?";
  });
  return db.prepare("INSERT OR IGNORE INTO pinnacle_claims_reset1(user_id,day,kind,token) SELECT ?,?,?,? WHERE "+conditions.join(" AND ")).bind(...values);
}

// Both weapon selection and payouts take place inside the guarded D1 batch.
// A small claim-scoped ledger prevents concurrent claims from choosing the
// same unowned weapon, and allows the feed and fallback leaves to reflect
// the actual selected weapons rather than an earlier catalogue snapshot.
export async function claimPinnacleCache(db:D1Database,user:number,day:number,kind:CacheKind,featuredSources:readonly string[] = []) {
  await ensurePinnacleTables(db);
  const def=CACHE_DEFINITIONS[kind];
  const sources=cacheWeaponSources(kind);
  const token=crypto.randomUUID();
  const guard="EXISTS(SELECT 1 FROM pinnacle_claims_reset1 WHERE user_id=? AND day=? AND kind=? AND token=?)";
  const args=[user,day,kind,token] as const;
  const featuredOrder=featuredSources.length
    ? "MAX(CASE WHEN source IN ("+featuredSources.map(()=>"?").join(",")+") THEN 1 ELSE 0 END) DESC,"
    : "";
  const writes=[
    cacheClaimInsert(db,user,day,kind,token),
    db.prepare("CREATE TABLE IF NOT EXISTS pinnacle_cache_weapons_reset1 (token TEXT NOT NULL, weapon_name TEXT NOT NULL, PRIMARY KEY(token,weapon_name))"),
    db.prepare("INSERT INTO pinnacle_cache_weapons_reset1(token,weapon_name) SELECT ?,name FROM weapons WHERE source IN ("+sources.map(()=>"?").join(",")+") AND LOWER(TRIM(COALESCE(rarity,'')))='legendary' AND LOWER(name) NOT LIKE '%(adept)' AND NOT EXISTS (SELECT 1 FROM player_weapons p WHERE p.user_id=? AND p.weapon_name=weapons.name) AND "+guard+" GROUP BY name ORDER BY "+featuredOrder+" RANDOM() LIMIT ?").bind(token,...sources,user,...args,...featuredSources,def.weaponCount),
    db.prepare("INSERT INTO player_weapons(user_id,weapon_name,masterwork) SELECT ?,weapon_name,0 FROM pinnacle_cache_weapons_reset1 WHERE token=? AND "+guard).bind(user,token,...args),
    db.prepare("INSERT INTO global_activity_feed(user_id,activity_name,activity_type,result,weapon_name,weapon_adept) SELECT ?,?,?,'DROP',weapon_name,0 FROM pinnacle_cache_weapons_reset1 WHERE token=? AND "+guard).bind(user,def.name,kind+"_cache",token,...args),
    // Each missing weapon slot converts its share of the base leaves into
    // bonus leaves. Zero available weapons preserves the original 2x fallback.
    db.prepare("INSERT INTO player_currencies(user_id,currency_name,amount) SELECT ?,'Lumia Leaves',? + (? * (? - (SELECT COUNT(*) FROM pinnacle_cache_weapons_reset1 WHERE token=?)) / ?) WHERE "+guard+" ON CONFLICT(user_id,currency_name) DO UPDATE SET amount=amount+excluded.amount").bind(user,def.leaves,def.leaves,def.weaponCount,token,def.weaponCount,...args),
  ];
  const roll=(min:number,max:number)=>min+Math.floor(Math.random()*(max-min+1));
  const materials:Record<string,number>={};
  const xp=roll(...def.xp);
  for(const [name,range] of Object.entries(def.currencies)) {
    const amount=materials[name]=roll(...range);
    writes.push(db.prepare("INSERT INTO player_currencies(user_id,currency_name,amount) SELECT ?,?,? WHERE "+guard+" ON CONFLICT(user_id,currency_name) DO UPDATE SET amount=amount+excluded.amount").bind(user,name,amount,...args));
  }
  for(const [name,range] of Object.entries(def.upgrades)) {
    const amount=materials[name]=roll(...range);
    writes.push(db.prepare("INSERT INTO player_upgrade_materials(user_id,material_name,amount) SELECT ?,?,? WHERE "+guard+" ON CONFLICT(user_id,material_name) DO UPDATE SET amount=amount+excluded.amount").bind(user,name,amount,...args));
  }
  if(xp>0) writes.push(db.prepare("UPDATE player_profiles SET exp=exp+? WHERE user_id=? AND "+guard).bind(xp,user,...args));
  // Read the actual granted weapons before leaving the transaction.
  writes.push(db.prepare("SELECT weapon_name FROM pinnacle_cache_weapons_reset1 WHERE token=? ORDER BY weapon_name").bind(token));
  const results=await db.batch<{weapon_name:string}>(writes);
  if(!results[0].meta.changes) return null;
  const weapons=(results[results.length-1].results??[]).map(row=>row.weapon_name);
  const leaves=def.leaves+Math.floor(def.leaves*(def.weaponCount-weapons.length)/def.weaponCount);
  return {success:true,leaves,weapons,weapon:weapons[0]??null,materials,xp};
}
