import { CACHE_DEFINITIONS, CACHE_KINDS, isCacheKind, type CacheKind, type CacheObjectiveKey, type CacheProgress } from "../../shared/pinnacle-caches.ts";
import { ACTIVITIES } from "./activities.ts";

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
export async function ensurePinnacleTables(db:D1Database) {
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS pinnacle_clears_reset1 (user_id INTEGER NOT NULL, day INTEGER NOT NULL, kind TEXT NOT NULL, activity_id TEXT NOT NULL, PRIMARY KEY(user_id,day,kind,activity_id))"),
    db.prepare("CREATE TABLE IF NOT EXISTS pinnacle_claims_reset1 (user_id INTEGER NOT NULL, day INTEGER NOT NULL, kind TEXT NOT NULL, token TEXT NOT NULL, PRIMARY KEY(user_id,day,kind))"),
  ]);
}
// Called only when the server has established successful completion, never from tracker ingestion.
export async function appendCacheClear(db:D1Database,writes:D1PreparedStatement[],user:number,day:number,objective:CacheObjectiveKey,id:string) {
  const clear=cacheClearForActivity(objective,id);
  if (!clear) return;
  await ensurePinnacleTables(db);
  writes.push(db.prepare("INSERT OR IGNORE INTO pinnacle_clears_reset1(user_id,day,kind,activity_id) VALUES(?,?,?,?)").bind(user,day,clear.kind,clear.activityId));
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
  const rows=await db.prepare("SELECT p.day,p.kind,p.activity_id, CASE WHEN c.token IS NULL THEN 0 ELSE 1 END AS claimed FROM pinnacle_clears_reset1 p LEFT JOIN pinnacle_claims_reset1 c ON c.user_id=p.user_id AND c.day=p.day AND c.kind=p.kind WHERE p.user_id=? AND (p.day=? OR c.token IS NULL) ORDER BY p.day DESC,p.activity_id").bind(user,day).all<CacheClearRow>();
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
