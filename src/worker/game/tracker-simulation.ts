import { difficultyForTier,difficultyMatchesTier } from "../../shared/destiny-tier.ts";
import { ACTIVITIES } from "./activities.ts";
import { isLinkCategory,validTarget,validRewards,LINK_TARGETS,type LinkCategory } from "./destiny-links.ts";
import { ensureRules } from "./destiny-rules.ts";
import { ensureTrackerTables,eligibleTrackerAccounts,reportedDifficulty,difficultyMatches,resolveRewardMatches,rewardMatchFor,tierlessBasis,mappedTierBasis,recordTierlessObservation,type RewardMatch } from "./external-tracker.ts";
import { betaEndgameCompletionBudget,rollBetaVanguardRewards } from "./beta-rewards.ts";
import { rollInfiltrationRewards,INFILTRATION_XP } from "./infiltration.ts";
import { rollCrawlRewards,CRAWL_XP } from "./crawl.ts";
import { rollShowdownCompletionRewards } from "./showdown.ts";
import { rollEndgameWeapon,type WeaponCatalogEntry } from "./endgame.ts";
import { readPoolOwnership } from "./weapon-ownership.ts";
import { readWeaponSummary } from "./weapon-summary.ts";
import { calculateArmorPower,calculateArtifactPower,calculateLevelPower } from "./power.ts";
import { calculateLevel } from "./level.ts";

export type SimulationEnv={DB:D1Database;ACCESS_DB?:D1Database;DISCORDINY_ENV?:string;DESTINY_TRACKER_TOKEN?:string;DESTINY_TRACKER_EXTERNAL?:string};
export type Report={
  membership:string;instance:string;character:string;version:string;period:string;eligible_from:string;completed:number;fresh:number|null;
  reference_hash:string;director_hash:string;mode:number;tier:number|null;name_hash:string|null;activity_name:string|null;
  rule_id:string|null;rule_name:string|null;difficulty:string|null;category:string|null;activity_id:string|null;
  multiplier:number|null;rolls:number|null;requires_fresh:number|null;
};
export type Rule={id:string;name:string;difficulty:string;category:LinkCategory;activityId:string|null;multiplier:number;rolls:number;fresh:boolean};
export type Result={
  policyVersion:1|2|3;matchBasis?:"exact_signature"|"manifest"|"lowest"|"mapped_tier_pair"|"mapped_tier_manifest";rule:Rule;xp:number;rewards:Record<string,number>;rollAttempts:number;
  drops:{name:string;rarity:string|null;adept:boolean}[];weaponSources:string[];weaponPoolEmpty?:boolean;
  encounters:number;showdownPower:number|null;targetName:string|null;
  evidence?:{reference_hash:string;director_hash:string;mode:number;tier:number|null;fresh:number|null;eligible_from:string};
};
type LedgerRow={membership:string;instance:string;period:string;activity_name:string|null;tier:number|null;status:"simulated"|"skipped";reason:string|null;payload:string|null;processed_at:string};
const initialized=new WeakSet<D1Database>();
async function ensureLedger(db:D1Database){
  if(initialized.has(db))return;
  await ensureTrackerTables(db);await ensureRules(db);
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS d2_tracker_simulations (
      membership TEXT NOT NULL, instance TEXT NOT NULL, user_id INTEGER,
      period TEXT NOT NULL, activity_name TEXT, tier INTEGER, status TEXT NOT NULL CHECK(status IN ('simulated','skipped')),
      reason TEXT, payload TEXT, processed_at TEXT NOT NULL,
      PRIMARY KEY(membership,instance)) WITHOUT ROWID`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS d2_tracker_simulations_player_pgcr ON d2_tracker_simulations(user_id,instance) WHERE status='simulated'"),
    db.prepare("CREATE INDEX IF NOT EXISTS d2_tracker_simulations_period ON d2_tracker_simulations(period DESC,instance DESC)"),
    db.prepare("CREATE INDEX IF NOT EXISTS d2_tracker_simulations_instance ON d2_tracker_simulations(instance)"),
  ]);
  initialized.add(db);
}

export function selectRule(r:Pick<Report,"rule_id"|"rule_name"|"difficulty"|"category"|"activity_id"|"multiplier"|"rolls"|"requires_fresh">):Rule|null{
  if(!r.rule_id||!r.rule_name||!r.difficulty||!isLinkCategory(r.category)||!validTarget(r.category,r.activity_id)||
    (r.requires_fresh!==0&&r.requires_fresh!==1)||
    !validRewards({category:r.category,multiplier:r.multiplier,rolls:r.rolls,fresh:r.requires_fresh===1}))return null;
  return {id:r.rule_id,name:r.rule_name,difficulty:r.difficulty,category:r.category,activityId:r.activity_id,
    multiplier:r.multiplier!,rolls:r.rolls!,fresh:r.requires_fresh===1};
}
export function rejection(r:Report,rule:Rule|null,match:RewardMatch|null,backfill=false){
  if(!backfill&&r.period<r.eligible_from)return "historical";
  if(r.completed!==1)return "incomplete";
  if(r.tier===null){
    if(!tierlessBasis(match)){
      if(match?.match_status==="customize_unknown")return "tierless_customize_unknown";
      if(match?.match_status==="difficulty_ambiguous"||match?.match_status==="default_ambiguous")return "tierless_ambiguous";
      if(match?.match_status==="difficulty_unmapped")return "tierless_unmapped";
      return "tierless_unknown";
    }
    if(!rule)return "invalid_rule";
  }else{
    if(!r.rule_id&&!mappedTierBasis(match))return "unverified_signature";
    if(!rule)return "invalid_rule";
    const tierLabel=difficultyForTier(r.tier),label=tierLabel??reportedDifficulty(r);
    if(label&&!(tierLabel?difficultyMatchesTier(rule.difficulty,r.tier):difficultyMatches(rule.difficulty,label,rule.category)))return "difficulty_conflict";
  }
  if(!rule)return "invalid_rule";
  if(rule.fresh&&r.fresh!==1)return r.fresh===null?"fresh_unknown":"checkpoint";
  return null;
}
type Definition={name:string;encounters?:readonly string[]};
const pools:Record<LinkCategory,Readonly<Record<string,Definition>>>={
  infiltration:ACTIVITIES.infiltrations,showdown:ACTIVITIES.showdowns,crawl:ACTIVITIES.crawls,
  raid:{...ACTIVITIES.raids,...ACTIVITIES.daily.raids},dungeon:{...ACTIVITIES.dungeons,...ACTIVITIES.daily.dungeons},
  daily_showdown:ACTIVITIES.daily.showdowns,solo_ops:ACTIVITIES.solo_ops,fireteam_ops:ACTIVITIES.fireteam_ops,arena_ops:ACTIVITIES.arena_ops,
};
export function rewardPlan(rule:Rule){
  const targets=LINK_TARGETS[rule.category].filter(t=>rule.activityId===null||rule.activityId===t.id);
  if(!targets.length)throw Error("No matching activity target");
  // Endgame alloys scale with encounter count. Category-wide rules with mixed
  // lengths use the shortest eligible activity, avoiding over-crediting.
  const counts=[...new Set(targets.map(t=>pools[rule.category][t.id]?.encounters?.length??1))];
  const encounters=counts.length===1?counts[0]:(rule.category==="raid"||rule.category==="dungeon")?Math.min(...counts):0;
  if(!encounters&&rule.category!=="raid"&&rule.category!=="dungeon")throw Error("Ambiguous encounter budget");
  return {sources:[...new Set(targets.map(t=>t.source))],encounters,targetName:rule.activityId===null?null:targets[0].name};
}
function baseRewards(rule:Rule,encounters:number,power:number){
  if(rule.category==="raid"||rule.category==="dungeon")return betaEndgameCompletionBudget(rule.category,false,encounters);
  if(rule.category==="solo_ops"||rule.category==="fireteam_ops"||rule.category==="arena_ops")return rollBetaVanguardRewards(rule.category);
  if(rule.category==="showdown"||rule.category==="daily_showdown")return rollShowdownCompletionRewards(encounters,power);
  const rewards:Record<string,number>={};
  for(let i=0;i<encounters;i++){
    const roll=rule.category==="infiltration"?rollInfiltrationRewards():rollCrawlRewards();
    for(const [name,n] of Object.entries(roll))rewards[name]=(rewards[name]??0)+n;
  }
  return {rewards,xp:rule.category==="infiltration"?INFILTRATION_XP:CRAWL_XP};
}

export function simulateCompletion(rule:Rule,catalog:WeaponCatalogEntry[],owned:string[],power:number):Result{
  const {sources,encounters,targetName}=rewardPlan(rule);
  const base=baseRewards(rule,encounters,power);
  const rewards:Record<string,number>={};
  for(const [name,amount] of Object.entries(base.rewards)){
    if(name==="Lumia Leaves")continue;
    const scaled=Math.trunc(amount*rule.multiplier);
    if(scaled>0)rewards[name]=scaled;
  }
  const drops:Result["drops"]=[];
  const ownership=[...owned];
  // Missing catalogue entries only disable the optional weapon rolls. The
  // activity's XP and regular reward budget remain valid independently.
  const weaponPoolEmpty=rule.rolls>0&&!catalog.some(w=>w.name.trim()&&!/\s*\(adept\)\s*$/i.test(w.name));
  const attempts=weaponPoolEmpty?0:rule.rolls;
  for(let i=0;i<attempts;i++){
    const roll=rollEndgameWeapon(catalog,ownership);
    if(roll.dropped&&roll.name){drops.push({name:roll.name,rarity:roll.rarity,adept:roll.adept});ownership.push(roll.name);}
  }
  return {policyVersion:1,rule,xp:Math.trunc(base.xp*rule.multiplier),rewards,rollAttempts:attempts,drops,weaponSources:sources,...(weaponPoolEmpty?{weaponPoolEmpty:true}:{}),
    encounters,targetName,showdownPower:rule.category==="showdown"||rule.category==="daily_showdown"?power:null};
}

export async function currentUserId(env:SimulationEnv,membership:string){
  const [type,id]=membership.split(":");
  const linked=await env.ACCESS_DB!.prepare(`SELECT DISTINCT u.discord_id FROM bungie_accounts b JOIN users u ON u.id=b.user_id
    WHERE b.membership_type=? AND CAST(b.membership_id AS TEXT)=?`).bind(Number(type),id).all<{discord_id:string}>();
  if(linked.results.length!==1)return null;
  const local=await env.DB.prepare("SELECT id FROM users WHERE discord_id=?").bind(linked.results[0].discord_id).all<{id:number}>();
  return local.results.length===1?local.results[0].id:null;
}
export async function currentPower(db:D1Database,userId:number){
  const [profile,summary,armor,artifacts]=await Promise.all([
    db.prepare("SELECT exp FROM player_profiles WHERE user_id=?").bind(userId).first<{exp:number}>(),
    readWeaponSummary(db,userId,77),
    db.prepare("SELECT helmet,arms,chest,legs FROM player_armor WHERE user_id=?").bind(userId).first<{helmet:string;arms:string;chest:string;legs:string}>(),
    db.prepare("SELECT artifact_name,level FROM player_artifacts WHERE user_id=?").bind(userId).all<{artifact_name:string;level:number}>(),
  ]);
  if(!profile)return null;
  return Number(summary.power)+calculateArmorPower(armor)+calculateArtifactPower(artifacts.results)+calculateLevelPower(calculateLevel(profile.exp));
}
async function store(db:D1Database,r:Report,userId:number|null,reason:string|null,payload:Result|null){
  // A simulated result is immutable, even when the owner edits its rule.
  // Concurrent retries cannot replace it or produce a second simulation for
  // the same Discordiny player and PGCR across linked memberships.
  const stmt=(why:string|null,result:Result|null)=>db.prepare(`INSERT INTO d2_tracker_simulations
    (membership,instance,user_id,period,activity_name,tier,status,reason,payload,processed_at)
    VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(membership,instance) DO UPDATE SET
    user_id=excluded.user_id,status=excluded.status,reason=excluded.reason,payload=excluded.payload,processed_at=excluded.processed_at
    WHERE d2_tracker_simulations.status<>'simulated'`)
    .bind(r.membership,r.instance,userId,r.period,r.activity_name,r.tier,result?"simulated":"skipped",why,result?JSON.stringify(result):null,new Date().toISOString());
  try{await stmt(reason,payload).run();}
  catch(error){
    if(!payload||!/unique constraint|SQLITE_CONSTRAINT/i.test(String(error)))throw error;
    if(!await db.prepare("SELECT 1 AS found FROM d2_tracker_simulations WHERE user_id=? AND instance=? AND status='simulated'").bind(userId,r.instance).first())throw error;
    await stmt("duplicate_player_pgcr",null).run();
  }
}
export async function simulateTrackerBatch(env:SimulationEnv,instance?:string,limit=5,recheckTierless=false){
  if(env.DISCORDINY_ENV!=="beta")return null;
  const accounts=await eligibleTrackerAccounts(env);
  if(!accounts)return null;
  const roster=new Map(accounts.map(a=>[a.membership,a]));
  const db=env.DB;
  await ensureLedger(db);
  const where=instance?"e.instance=? AND COALESCE(l.status,'')<>'simulated'":recheckTierless?"e.tier IS NULL AND l.status='skipped' AND l.reason='unknown_difficulty'":"(l.instance IS NULL OR (l.status='skipped' AND l.reason='weapon_pool_empty'))";
  const rows=await db.prepare(`SELECT e.*,r.id AS rule_id,r.name AS rule_name,r.difficulty,r.category,r.activity_id,
    r.multiplier,r.rolls,r.fresh AS requires_fresh
    FROM d2_external_tracker_evidence e
    LEFT JOIN d2_tracker_simulations l ON l.membership=e.membership AND l.instance=e.instance
    LEFT JOIN d2_grouped_reward_signatures s ON s.reference_hash=e.reference_hash AND s.director_hash=e.director_hash AND s.mode=e.mode AND s.tier=e.tier
    LEFT JOIN d2_grouped_reward_rules r ON r.id=s.rule_id
    WHERE ${where} ORDER BY e.period DESC,e.instance DESC LIMIT ?`).bind(...(instance?[instance]:[]),Math.min(10,Math.max(1,limit))).all<Report>();
  // Resolve prospective completed reports using the same policy as payouts.
  const matches=await resolveRewardMatches(db,rows.results.filter(r=>r.completed===1&&r.period>=r.eligible_from));
  const userIds=new Map<string,number|null>();
  const catalogs=new Map<string,WeaponCatalogEntry[]>();
  const powers=new Map<number,number|null>();
  let errors=0;
  for(const r of rows.results){
    try{
      const match=rewardMatchFor(matches,r),basis=tierlessBasis(match),mapped=mappedTierBasis(match);
      const rule=selectRule(match?.automatic_preview??r);
      let reason=rejection(r,rule,match),userId:number|null=null,payload:Result|null=null;
      const account=roster.get(r.membership);
      if(!reason&&(!account||account.version!==r.version||r.period<account.eligible_from))reason="inactive_enrollment";
      if(!reason&&rule){
        if(!userIds.has(r.membership))userIds.set(r.membership,await currentUserId(env,r.membership));
        userId=userIds.get(r.membership)??null;
        if(userId===null)reason="account_unresolved";
        else if(await db.prepare("SELECT 1 AS found FROM d2_tracker_simulations WHERE user_id=? AND instance=? AND status='simulated'").bind(userId,r.instance).first())reason="duplicate_player_pgcr";
        else{
          const sources=rewardPlan(rule).sources,key=JSON.stringify(sources);
          if(rule.rolls&&!catalogs.has(key)){
            const pool=await db.prepare("SELECT name,rarity,emoji_id FROM weapons WHERE source IN ("+sources.map(()=>"?").join(",")+") ORDER BY name").bind(...sources).all<WeaponCatalogEntry>();
            catalogs.set(key,[...new Map(pool.results.map(w=>[w.name.trim().toLowerCase(),w])).values()]);
          }
          const catalog=rule.rolls?catalogs.get(key)??[]:[];
          {
            let power=0;
            if(rule.category==="showdown"||rule.category==="daily_showdown"){
              if(!powers.has(userId))powers.set(userId,await currentPower(db,userId));
              const value=powers.get(userId);
              if(value==null)reason="profile_unavailable";else power=value;
            }
            if(!reason){
              const {results}=catalog.some(w=>w.name.trim()&&!/\s*\(adept\)\s*$/i.test(w.name))?await readPoolOwnership(db,userId,catalog):{results:[]};
              payload=simulateCompletion(rule,catalog,results.map(w=>w.weapon_name),power);
              payload.matchBasis=mapped??basis??"exact_signature";
              if(mapped)payload.policyVersion=3;
              if(basis&&match){
                payload.policyVersion=2;
                await recordTierlessObservation(db,r,match);
              }
              payload.evidence={reference_hash:r.reference_hash,director_hash:r.director_hash,mode:r.mode,tier:r.tier,fresh:r.fresh,eligible_from:r.eligible_from};
            }
          }
        }
      }
      await store(db,r,userId,reason,payload);
    }catch{errors++;} // leave transient failures pending for a later batch
  }
  return {processed:rows.results.length-errors,errors,payoutsEnabled:false};
}
export async function readTrackerSimulations(env:SimulationEnv,instance?:string){
  if(env.DISCORDINY_ENV!=="beta")return null;
  const db=env.DB;await ensureLedger(db);
  const [counts,pending,tierlessPending,rows]=await Promise.all([
    db.prepare("SELECT status,COUNT(*) AS n FROM d2_tracker_simulations GROUP BY status").all<{status:string;n:number}>(),
    db.prepare("SELECT COUNT(*) AS n FROM d2_external_tracker_evidence e WHERE NOT EXISTS (SELECT 1 FROM d2_tracker_simulations l WHERE l.membership=e.membership AND l.instance=e.instance AND NOT (l.status='skipped' AND l.reason='weapon_pool_empty'))").first<{n:number}>(),
    db.prepare("SELECT COUNT(*) AS n FROM d2_tracker_simulations WHERE tier IS NULL AND status='skipped' AND reason='unknown_difficulty'").first<{n:number}>(),
    db.prepare("SELECT membership,instance,period,activity_name,tier,status,reason,payload,processed_at FROM d2_tracker_simulations "+(instance?"WHERE instance=? ":"")+"ORDER BY period DESC,instance DESC LIMIT 30").bind(...(instance?[instance]:[])).all<LedgerRow>(),
  ]);
  return {payoutsEnabled:false,pending:pending?.n??0,tierlessPending:tierlessPending?.n??0,simulated:counts.results.find(r=>r.status==="simulated")?.n??0,
    skipped:counts.results.find(r=>r.status==="skipped")?.n??0,rows:rows.results.map(({payload,...r})=>({...r,result:payload?JSON.parse(payload) as Result:null}))};
}
