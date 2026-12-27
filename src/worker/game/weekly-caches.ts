import {WEAPON_TOKEN} from "../../shared/weapon-tokens.ts";
import {readCacheCollection,rollCacheWeapons,cacheOwnershipGuard} from "./cache-weapons.ts";
import {ensureWeaponTokenMigration} from "./weapon-tokens.ts";
import {CACHE_KINDS, isCacheKind, type CacheKind} from "../../shared/pinnacle-caches.ts";
import {WEEK_MS,WEEKLY_DEFINITIONS,WEEKLY_WEAPON_COUNT,WEEKLY_REWARD_MULTIPLIER,weeklyCacheStart,weeklyRewardRanges,type WeeklyEligibleActivity,type WeeklyChoiceReceipt,type WeeklyProgress,type WeeklyPinnedProgress,type WeeklyReward,type WeeklyStatus,type WeeklyWeapon} from "../../shared/weekly-caches.ts";
import {cacheWeaponSources,ensurePinnacleTables} from "./pinnacle-caches.ts";
import {ACTIVITIES} from "./activities.ts";

type ClaimRow={week_start:number;kind:string;receipt:string;choice_receipt:string|null};
async function ensureWeekly(db:D1Database) {
  await ensurePinnacleTables(db);
  await ensureWeaponTokenMigration(db);
}
const missingTable=(error:unknown,name:string)=>String(error).includes("no such table: "+name);
type ActivityRevision={cache_key:string;revision:number};
const eligibleCache=new Map<string,{revision:number;activities:WeeklyEligibleActivity[]}>();
function pgcrBounds(weekStart:number){return [new Date(weekStart).toISOString(),new Date(weekStart+WEEK_MS).toISOString()] as const;}
// Keep legacy one-per-day records as recorded progress, without counting
// them twice when new runs are recorded in the total-count table.
function websiteUnion() {
  return `SELECT kind,objective,activity_id,1 AS clear_count FROM weekly_cache_clears WHERE user_id=? AND week_start=?
    UNION ALL SELECT kind,objective,activity_id,clear_count FROM weekly_cache_runs_v2 WHERE user_id=? AND week_start=?`;
}
const websitePools:Record<string,Readonly<Record<string,{name:string}>>>={
  raid:{...ACTIVITIES.raids,...ACTIVITIES.daily.raids},dungeon:{...ACTIVITIES.dungeons,...ACTIVITIES.daily.dungeons},
  solo_ops:ACTIVITIES.solo_ops,fireteam_ops:ACTIVITIES.fireteam_ops,arena_ops:ACTIVITIES.arena_ops,
  infiltration:ACTIVITIES.infiltrations,showdown:ACTIVITIES.showdowns,crawl_secret:ACTIVITIES.crawls,
};
async function configuredActivities(db:D1Database):Promise<WeeklyEligibleActivity[]>{
  // The actual revision row is indexed and contains the database identity.
  // Weekly tooltips never need signature rows or a sqlite_master scan.
  let stamp:ActivityRevision|null=null;
  try{stamp=await db.prepare("SELECT i.cache_key,r.revision FROM d2_rule_catalogue_identity i JOIN d2_tracker_payout_rule_revision r ON r.id=i.id WHERE i.id=1").first<ActivityRevision>();}
  catch(error){if(!missingTable(error,"d2_rule_catalogue_identity")&&!missingTable(error,"d2_tracker_payout_rule_revision"))throw error;}
  const cached=stamp?eligibleCache.get(stamp.cache_key):null;
  if(stamp&&cached?.revision===stamp.revision)return cached.activities;
  let results:{name:string;category:string;difficulty:string}[];
  try{results=(await db.prepare("SELECT DISTINCT name,category,difficulty FROM d2_grouped_reward_rules").all<{name:string;category:string;difficulty:string}>()).results;}
  catch(error){if(missingTable(error,"d2_grouped_reward_rules"))return [];throw error;}
  // If an owner edit races this read, the next request sees the newer
  // revision and refreshes the projection instead of retaining stale data.
  const cmp=(a:string,b:string)=>a<b?-1:a>b?1:0;
  results.sort((a,b)=>cmp(a.category,b.category)||cmp(a.name,b.name)||cmp(a.difficulty,b.difficulty));
  const groups=new Map<string,WeeklyEligibleActivity>();
  for(const row of results??[]){
    const key=JSON.stringify([row.category,row.name]),group=groups.get(key)??{name:row.name,category:row.category,difficulties:[]};
    if(!group.difficulties.includes(row.difficulty))group.difficulties.push(row.difficulty);groups.set(key,group);
  }
  const activities=[...groups.values()];
  if(stamp){
    if(eligibleCache.size>=4&&!eligibleCache.has(stamp.cache_key))eligibleCache.delete(eligibleCache.keys().next().value!);
    eligibleCache.set(stamp.cache_key,{revision:stamp.revision,activities});
  }
  return activities;
}
async function getWeekCounts(db:D1Database,user:number,weekStart:number,includeDetails=false) {
  const website=await db.prepare(`SELECT kind,objective,activity_id,SUM(clear_count) AS total_count
      FROM (${websiteUnion()}) GROUP BY kind,objective,activity_id`).bind(user,weekStart,user,weekStart).all<{kind:string;objective:string;activity_id:string;total_count:number}>();
  let hasTracker=true,game:{category:string;count:number}[]=[];
  try{game=(await db.prepare(`SELECT category,COUNT(DISTINCT instance) AS count FROM d2_tracker_payouts
      WHERE user_id=? AND period>=? AND period<? GROUP BY category`).bind(user,...pgcrBounds(weekStart)).all<{category:string;count:number}>()).results??[];}
  catch(error){if(!missingTable(error,"d2_tracker_payouts"))throw error;hasTracker=false;}
  return {hasTracker,website:website.results??[],game,eligible:includeDetails?await configuredActivities(db):[]};
}
function progressFromCounts(kind:CacheKind,weekStart:number,counts:Awaited<ReturnType<typeof getWeekCounts>>) {
  const def=WEEKLY_DEFINITIONS[kind];
  const website=def.website.map(o=>{
    const rows=counts.website.filter(r=>r.kind===kind&&r.objective===o.key);
    return {...o,completed:Math.min(o.required,o.count==="total"?rows.reduce((sum,r)=>sum+r.total_count,0):rows.length),
      ...(o.count==="unique"?{completedActivities:rows.map(r=>websitePools[o.key]?.[r.activity_id]?.name??r.activity_id).sort((a,b)=>a.localeCompare(b))}:{})};
  });
  const inGame=def.game.map(g=>({key:g.key,label:g.label,required:g.required,completed:Math.min(g.required,counts.game.filter(r=>g.categories.includes(r.category)).reduce((sum,r)=>sum+r.count,0)),eligibleActivities:counts.eligible.filter(a=>g.categories.includes(a.category))}));
  return {kind,weekStart,website,inGame,ready:website.every(r=>r.completed>=r.required)&&inGame.every(r=>r.completed>=r.required)};
}
function readReceipt(row:ClaimRow):WeeklyReward {return JSON.parse(row.receipt) as WeeklyReward;}
export async function readWeeklyPinnedProgress(db:D1Database,user:number,kind:CacheKind,now=Date.now()):Promise<WeeklyPinnedProgress> {
  await ensureWeekly(db);
  const weekStart=weeklyCacheStart(now);
  // Claim metadata only; never load weapon choice pools for a pinned widget.
  const [counts,claim]=await Promise.all([
    getWeekCounts(db,user,weekStart,true),
    db.prepare("SELECT choice_token FROM weekly_cache_claims WHERE user_id=? AND week_start=? AND kind=?").bind(user,weekStart,kind).first<{choice_token:string|null}>()
  ]);
  return {...progressFromCounts(kind,weekStart,counts),opened:!!claim,choiceRedeemed:!!claim?.choice_token};
}
export async function readWeeklyStatus(db:D1Database,user:number,now=Date.now()):Promise<WeeklyStatus> {
  await ensureWeekly(db);
  const weekStart=weeklyCacheStart(now);
  const [counts,claims]=await Promise.all([
    getWeekCounts(db,user,weekStart,true),
    db.prepare("SELECT week_start,kind,receipt,choice_receipt FROM weekly_cache_claims WHERE user_id=? AND week_start=?").bind(user,weekStart).all<ClaimRow>(),
  ]);
  const rows=(claims.results??[]).filter(r=>isCacheKind(r.kind));
  const caches:WeeklyProgress[]=CACHE_KINDS.map(kind=>{
    const row=rows.find(r=>r.kind===kind);
    return {...progressFromCounts(kind,weekStart,counts),receipt:row?readReceipt(row):null,
      choice:null,choiceReceipt:row?.choice_receipt?JSON.parse(row.choice_receipt) as WeeklyChoiceReceipt:null};
  });
  const pending:WeeklyStatus["pending"]=[];
  return {weekStart,resetAt:weekStart+WEEK_MS,trackerAvailable:counts.hasTracker,caches,pending};
}
function progressGuard(user:number,weekStart:number,kind:CacheKind) {
  const def=WEEKLY_DEFINITIONS[kind];
  const params:(number|string)[]=[];
  const conditions=def.website.map(o=>{
    params.push(user,weekStart,user,weekStart,kind,o.key,o.required);
    return "(SELECT "+(o.count==="total"?"COALESCE(SUM(clear_count),0)":"COUNT(DISTINCT activity_id)")+" FROM ("+websiteUnion()+") WHERE kind=? AND objective=?)>=?";
  });
  for(const g of def.game){
    params.push(user,...pgcrBounds(weekStart),JSON.stringify(g.categories),g.required);
    conditions.push("(SELECT COUNT(DISTINCT instance) FROM d2_tracker_payouts WHERE user_id=? AND period>=? AND period<? AND category IN (SELECT value FROM json_each(?)))>=?");
  }
  return {sql:conditions.join(" AND "),params};
}
const upgrades=new Set(["Enhancement Core","Enhancement Prism","Ascendant Shard","Ascendant Alloy"]);
function rewardWrites(db:D1Database,user:number,kind:CacheKind,guard:string,token:string,rewards:Record<string,number>,xp:number,weapons:WeeklyWeapon[]) {
  const writes:D1PreparedStatement[]=[];
  for(const [name,amount] of Object.entries(rewards)){
    const table=upgrades.has(name)?"player_upgrade_materials":"player_currencies",column=upgrades.has(name)?"material_name":"currency_name";
    writes.push(db.prepare(`INSERT INTO ${table}(user_id,${column},amount) SELECT ?,?,? WHERE ${guard} ON CONFLICT(user_id,${column}) DO UPDATE SET amount=${table}.amount+excluded.amount`).bind(user,name,amount,token));
  }
  if(xp>0)writes.push(db.prepare("UPDATE player_profiles SET exp=exp+? WHERE user_id=? AND "+guard).bind(xp,user,token));
  for(const w of weapons){
    writes.push(db.prepare("INSERT INTO player_weapons(user_id,weapon_name,masterwork) SELECT ?,?,0 WHERE "+guard).bind(user,w.name,token));
    writes.push(db.prepare("INSERT INTO global_activity_feed(user_id,activity_name,activity_type,result,weapon_name,weapon_adept) SELECT ?,?,?,'DROP',?,? WHERE "+guard).bind(user,WEEKLY_DEFINITIONS[kind].name,"weekly_"+kind+"_cache",w.name,w.adept?1:0,token));
  }
  return writes;
}
export async function openWeeklyCache(db:D1Database,user:number,weekStart:number,kind:CacheKind,now=Date.now()):Promise<WeeklyReward|null> {
  if(weekStart!==weeklyCacheStart(now))return null;
  await ensureWeekly(db);
  const counts=await getWeekCounts(db,user,weekStart);
  if(!counts.hasTracker||!progressFromCounts(kind,weekStart,counts).ready)return null;
  const {weapons,bonusTokens}=rollCacheWeapons(await readCacheCollection(db,user,cacheWeaponSources(kind)),WEEKLY_WEAPON_COUNT);
  const rewards:Record<string,number>={};let xp=0;
  for(const [name,[min,max]] of Object.entries(weeklyRewardRanges(kind))){
    const amount=min+Math.floor(Math.random()*((max-min)/WEEKLY_REWARD_MULTIPLIER+1))*WEEKLY_REWARD_MULTIPLIER;
    if(name==="XP")xp=amount;else rewards[name]=amount;
  }
  rewards[WEAPON_TOKEN]+=bonusTokens;
  const receipt:WeeklyReward={rewards,xp,weapons},token=crypto.randomUUID();
  const progress=progressGuard(user,weekStart,kind),ownership=cacheOwnershipGuard(user,weapons);
  const claim=db.prepare("INSERT OR IGNORE INTO weekly_cache_claims(user_id,week_start,kind,token,receipt,choice_token) SELECT ?,?,?,?,?,? WHERE "+progress.sql+ownership.sql)
    .bind(user,weekStart,kind,token,JSON.stringify(receipt),"weapon-token-cache:"+token,...progress.params,...ownership.params);
  const guard="EXISTS(SELECT 1 FROM weekly_cache_claims WHERE token=?)";
  const results=await db.batch([claim,...rewardWrites(db,user,kind,guard,token,rewards,xp,weapons)]);
  return results[0].meta.changes?receipt:null;
}
