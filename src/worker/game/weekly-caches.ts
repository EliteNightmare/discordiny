import {CACHE_KINDS, isCacheKind, type CacheKind} from "../../shared/pinnacle-caches.ts";
import {WEEK_MS,WEEKLY_ADEPT_CHANCE,WEEKLY_BUNDLES,WEEKLY_DEFINITIONS,WEEKLY_WEAPON_COUNT,WEEKLY_REWARD_MULTIPLIER,weeklyCacheStart,weeklyRewardRanges,type WeeklyBundleKey,type WeeklyChoice,type WeeklyEligibleActivity,type WeeklyChoiceReceipt,type WeeklyProgress,type WeeklyPinnedProgress,type WeeklyReward,type WeeklyStatus,type WeeklyWeapon} from "../../shared/weekly-caches.ts";
import {cacheWeaponSources,ensurePinnacleTables} from "./pinnacle-caches.ts";
import {OWNED_NAME_SQL,sqliteNameKeys} from "./weapon-ownership.ts";
import {readRuleCatalogue} from "./destiny-rules.ts";
import {ACTIVITIES} from "./activities.ts";

type CatalogRow={name:string;source:string;rarity:string|null};
type ClaimRow={week_start:number;kind:string;receipt:string;choice_receipt:string|null};
const suffix=/\s*\((Adept|Timelost|Harrowed)\)\s*$/i;
const normalize=(name:string)=>name.trim().toLowerCase();
type Family={name:string;source:string;special:string;hasNormal:boolean};
// Match the Vault's normal/special family model, including named raid
// variants and synthetic Adepts for catalogues containing only base rows.
export function weeklyWeaponPool(rows:readonly CatalogRow[]):WeeklyWeapon[] {
  const families=new Map<string,Family>();
  for(const row of rows){
    if(normalize(row.rarity??"")!=="legendary"||!row.name.trim()||!row.source.trim())continue;
    const source=normalize(row.source), raw=row.name.trim(), match=raw.match(suffix);
    // Retired Great Hunt inventory must not be reissued by the all-pools fallback.
    if(source==="elivagar")continue;
    const name=raw.replace(suffix,"").trim(), key=source+"\0"+normalize(name);
    if(!name)continue;
    const special=match?match[1][0].toUpperCase()+match[1].slice(1).toLowerCase():"Adept";
    const family=families.get(key)??{name,source,special:"Adept",hasNormal:false};
    if(!match){family.name=name;family.hasNormal=true;}
    if(match&&(special!=="Adept"||family.special==="Adept"))family.special=special;
    families.set(key,family);
  }
  return [...families.values()].flatMap(f=>[
    {name:f.name,source:f.source,adept:false},
    {name:f.name+" ("+f.special+")",source:f.source,adept:true},
  ]);
}
export function availableWeeklyWeapons(pool:readonly WeeklyWeapon[],owned:readonly string[],kind?:CacheKind):WeeklyWeapon[] {
  const sources=kind?new Set(cacheWeaponSources(kind)):null;
  const seen=new Set(owned.map(normalize));
  return pool.filter(w=>{
    const key=normalize(w.name);
    if((sources&&!sources.has(w.source))||seen.has(key))return false;
    seen.add(key);return true;
  });
}
export function rollWeeklyWeapons(pool:readonly WeeklyWeapon[],count:number,random=Math.random):WeeklyWeapon[] {
  let remaining=[...pool];const selected:WeeklyWeapon[]=[];
  for(let i=0;i<count&&remaining.length;i++){
    const wantsAdept=random()<WEEKLY_ADEPT_CHANCE;
    const preferred=remaining.filter(w=>w.adept===wantsAdept);
    const eligible=preferred.length?preferred:remaining;
    const weapon=eligible[Math.floor(random()*eligible.length)];
    selected.push(weapon);remaining=remaining.filter(w=>normalize(w.name)!==normalize(weapon.name));
  }
  return selected;
}
const dailyShowdownSources=new Set<string>(Object.values(ACTIVITIES.daily.showdowns).map(a=>a.weapon_source));
function availableGlobalFallback(pool:readonly WeeklyWeapon[],owned:readonly string[],kind:CacheKind) {
  // For Pinnacle, Daily Showdown loot remains reserved even after its own
  // collection is complete and the cross-category random option appears.
  return availableWeeklyWeapons(kind==="pinnacle"?pool.filter(w=>!dailyShowdownSources.has(w.source)):pool,owned);
}
export function getWeeklyChoice(pool:readonly WeeklyWeapon[],owned:readonly string[],kind:CacheKind):WeeklyChoice {
  const available=availableWeeklyWeapons(pool,owned,kind), adepts=available.filter(w=>w.adept);
  if(adepts.length)return {mode:"adept",weapons:adepts,randomAvailable:false};
  const normal=available.filter(w=>!w.adept);
  if(normal.length)return {mode:"regular",weapons:normal,randomAvailable:false};
  return {mode:"bundle",weapons:[],randomAvailable:availableGlobalFallback(pool,owned,kind).length>0};
}
async function ensureWeekly(db:D1Database) {
  await ensurePinnacleTables(db);
  await db.prepare(`CREATE TABLE IF NOT EXISTS weekly_cache_claims (
    user_id INTEGER NOT NULL,week_start INTEGER NOT NULL,kind TEXT NOT NULL,token TEXT NOT NULL UNIQUE,
    receipt TEXT NOT NULL,choice_token TEXT UNIQUE,choice_receipt TEXT,
    PRIMARY KEY(user_id,week_start,kind))`).run();
}
async function trackerAvailable(db:D1Database) {
  return !!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='d2_tracker_payouts'").first();
}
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
  infiltration:ACTIVITIES.infiltrations,showdown:ACTIVITIES.showdowns,daily_showdown:ACTIVITIES.daily.showdowns,crawl_secret:ACTIVITIES.crawls,
};
async function configuredActivities(db:D1Database):Promise<WeeklyEligibleActivity[]>{
  if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='d2_grouped_reward_rules'").first())return [];
  const catalogue=await readRuleCatalogue(db);
  const cmp=(a:string,b:string)=>a<b?-1:a>b?1:0;
  const results=catalogue.rules.map(r=>({name:r.rule_name,category:r.category,difficulty:r.difficulty}))
    .sort((a,b)=>cmp(a.category,b.category)||cmp(a.name,b.name)||cmp(a.difficulty,b.difficulty));
  const groups=new Map<string,WeeklyEligibleActivity>();
  for(const row of results??[]){
    const key=JSON.stringify([row.category,row.name]),group=groups.get(key)??{name:row.name,category:row.category,difficulties:[]};
    if(!group.difficulties.includes(row.difficulty))group.difficulties.push(row.difficulty);groups.set(key,group);
  }
  return [...groups.values()];
}
async function getWeekCounts(db:D1Database,user:number,weekStart:number,hasTracker:boolean,includeDetails=false) {
  const website=await db.prepare(`SELECT kind,objective,activity_id,SUM(clear_count) AS total_count
      FROM (${websiteUnion()}) GROUP BY kind,objective,activity_id`).bind(user,weekStart,user,weekStart).all<{kind:string;objective:string;activity_id:string;total_count:number}>();
  const game=hasTracker?await db.prepare(`SELECT category,COUNT(DISTINCT instance) AS count FROM d2_tracker_payouts
      WHERE user_id=? AND period>=? AND period<? GROUP BY category`).bind(user,...pgcrBounds(weekStart)).all<{category:string;count:number}>():{results:[]};
  return {website:website.results??[],game:game.results??[],eligible:includeDetails?await configuredActivities(db):[]};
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
async function readCollection(db:D1Database,user:number) {
  const [catalog,owned]=await Promise.all([
    db.prepare("SELECT name,source,rarity FROM weapons WHERE source IS NOT NULL AND source<>'' ORDER BY name").all<CatalogRow>(),
    db.prepare("SELECT weapon_name FROM player_weapons WHERE user_id=?").bind(user).all<{weapon_name:string}>(),
  ]);
  return {pool:weeklyWeaponPool(catalog.results??[]),owned:(owned.results??[]).map(r=>r.weapon_name)};
}
function readReceipt(row:ClaimRow):WeeklyReward {return JSON.parse(row.receipt) as WeeklyReward;}
export async function readWeeklyPinnedProgress(db:D1Database,user:number,kind:CacheKind,now=Date.now()):Promise<WeeklyPinnedProgress> {
  await ensureWeekly(db);
  const weekStart=weeklyCacheStart(now),hasTracker=await trackerAvailable(db);
  // Claim metadata only; never load weapon choice pools for a pinned widget.
  const [counts,claim]=await Promise.all([
    getWeekCounts(db,user,weekStart,hasTracker,true),
    db.prepare("SELECT choice_token FROM weekly_cache_claims WHERE user_id=? AND week_start=? AND kind=?").bind(user,weekStart,kind).first<{choice_token:string|null}>()
  ]);
  return {...progressFromCounts(kind,weekStart,counts),opened:!!claim,choiceRedeemed:!!claim?.choice_token};
}
export async function readWeeklyStatus(db:D1Database,user:number,now=Date.now()):Promise<WeeklyStatus> {
  await ensureWeekly(db);
  const weekStart=weeklyCacheStart(now),hasTracker=await trackerAvailable(db);
  const [counts,claims]=await Promise.all([
    getWeekCounts(db,user,weekStart,hasTracker,true),
    db.prepare("SELECT week_start,kind,receipt,choice_receipt FROM weekly_cache_claims WHERE user_id=? AND (week_start=? OR (week_start<? AND choice_token IS NULL)) ORDER BY week_start DESC")
      .bind(user,weekStart,weekStart).all<ClaimRow>(),
  ]);
  const rows=(claims.results??[]).filter(r=>isCacheKind(r.kind));
  const collection=rows.some(r=>!r.choice_receipt)?await readCollection(db,user):null;
  const choiceFor=(kind:CacheKind)=>collection?getWeeklyChoice(collection.pool,collection.owned,kind):null;
  const caches:WeeklyProgress[]=CACHE_KINDS.map(kind=>{
    const row=rows.find(r=>r.week_start===weekStart&&r.kind===kind);
    return {...progressFromCounts(kind,weekStart,counts),receipt:row?readReceipt(row):null,
      choice:row&&!row.choice_receipt?choiceFor(kind):null,choiceReceipt:row?.choice_receipt?JSON.parse(row.choice_receipt) as WeeklyChoiceReceipt:null};
  });
  const pending=rows.filter(r=>r.week_start<weekStart&&!r.choice_receipt).map(r=>({kind:r.kind as CacheKind,weekStart:r.week_start,receipt:readReceipt(r),choice:choiceFor(r.kind as CacheKind)!}));
  return {weekStart,resetAt:weekStart+WEEK_MS,trackerAvailable:hasTracker,caches,pending};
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
function ownershipGuard(user:number,weapons:readonly WeeklyWeapon[]) {
  const keys=[...new Set(weapons.flatMap(w=>sqliteNameKeys(w.name)))];
  return keys.length?{sql:" AND NOT EXISTS(SELECT 1 FROM player_weapons WHERE user_id=? AND "+OWNED_NAME_SQL+" IN (SELECT value FROM json_each(?)))",params:[user,JSON.stringify(keys)] as (number|string)[]}
    :{sql:"",params:[]};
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
  if(!await trackerAvailable(db))return null;
  const counts=await getWeekCounts(db,user,weekStart,true);
  if(!progressFromCounts(kind,weekStart,counts).ready)return null;
  const {pool,owned}=await readCollection(db,user);
  const weapons=rollWeeklyWeapons(availableWeeklyWeapons(pool,owned,kind),WEEKLY_WEAPON_COUNT);
  const rewards:Record<string,number>={};let xp=0;
  for(const [name,[min,max]] of Object.entries(weeklyRewardRanges(kind))){
    const amount=min+Math.floor(Math.random()*((max-min)/WEEKLY_REWARD_MULTIPLIER+1))*WEEKLY_REWARD_MULTIPLIER;
    if(name==="XP")xp=amount;else rewards[name]=amount;
  }
  const receipt:WeeklyReward={rewards,xp,weapons},token=crypto.randomUUID();
  const progress=progressGuard(user,weekStart,kind),ownership=ownershipGuard(user,weapons);
  const claim=db.prepare("INSERT OR IGNORE INTO weekly_cache_claims(user_id,week_start,kind,token,receipt) SELECT ?,?,?,?,? WHERE "+progress.sql+ownership.sql)
    .bind(user,weekStart,kind,token,JSON.stringify(receipt),...progress.params,...ownership.params);
  const guard="EXISTS(SELECT 1 FROM weekly_cache_claims WHERE token=?)";
  const results=await db.batch([claim,...rewardWrites(db,user,kind,guard,token,rewards,xp,weapons)]);
  return results[0].meta.changes?receipt:null;
}
export type WeeklySelection={type:"weapon";name:string}|{type:"bundle";bundle:WeeklyBundleKey}|{type:"random"};
export function isWeeklySelection(value:unknown):value is WeeklySelection {
  if(!value||typeof value!=="object")return false;
  const b=value as Record<string,unknown>;
  return b.type==="weapon"&&typeof b.name==="string"&&b.name.length>0&&b.name.length<=300||
    b.type==="bundle"&&typeof b.bundle==="string"&&Object.prototype.hasOwnProperty.call(WEEKLY_BUNDLES,b.bundle)||
    b.type==="random";
}
export async function chooseWeeklyReward(db:D1Database,user:number,weekStart:number,kind:CacheKind,selection:WeeklySelection):Promise<WeeklyChoiceReceipt|null> {
  await ensureWeekly(db);
  if(!await db.prepare("SELECT 1 FROM weekly_cache_claims WHERE user_id=? AND week_start=? AND kind=? AND choice_token IS NULL").bind(user,weekStart,kind).first())return null;
  const {pool,owned}=await readCollection(db,user),choice=getWeeklyChoice(pool,owned,kind);
  let receipt:WeeklyChoiceReceipt;
  if(selection.type==="weapon"&&choice.mode!=="bundle"){
    const weapon=choice.weapons.find(w=>w.name===selection.name);
    if(!weapon)return null;
    receipt={label:weapon.name,rewards:{},weapons:[weapon]};
  }else if(selection.type==="bundle"&&choice.mode==="bundle"){
    const bundle=WEEKLY_BUNDLES[selection.bundle];
    receipt={label:bundle.label,rewards:{...bundle.currencies,...bundle.upgrades},weapons:[]};
  }else if(selection.type==="random"&&choice.mode==="bundle"&&choice.randomAvailable){
    const weapons=rollWeeklyWeapons(availableGlobalFallback(pool,owned,kind),1);
    if(!weapons.length)return null;
    receipt={label:"Random weapon",rewards:{},weapons};
  }else return null;
  const token=crypto.randomUUID(),ownership=ownershipGuard(user,receipt.weapons);
  const claim=db.prepare("UPDATE weekly_cache_claims SET choice_token=?,choice_receipt=? WHERE user_id=? AND week_start=? AND kind=? AND choice_token IS NULL"+ownership.sql)
    .bind(token,JSON.stringify(receipt),user,weekStart,kind,...ownership.params);
  const guard="EXISTS(SELECT 1 FROM weekly_cache_claims WHERE choice_token=?)";
  const results=await db.batch([claim,...rewardWrites(db,user,kind,guard,token,receipt.rewards,0,receipt.weapons)]);
  return results[0].meta.changes?receipt:null;
}
