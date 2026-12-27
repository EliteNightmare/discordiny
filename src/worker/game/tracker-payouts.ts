import {destinyFeedType} from "./activity-feed.ts";
import {DESTINY_LINK_CATEGORIES,isLinkCategory} from "./destiny-links.ts";
import {ensureRules} from "./destiny-rules.ts";
import {eligibleTrackerAccounts,ensureTrackerTables,resolveRewardMatches,tierlessBasis,mappedTierBasis,rewardMatchFor} from "./external-tracker.ts";
import {currentPower,currentUserId,rejection,rewardPlan,selectRule,simulateCompletion,type SimulationEnv,type Report,type Result} from "./tracker-simulation.ts";
import {difficultyForTier} from "../../shared/destiny-tier.ts";
import {readPoolOwnership,OWNED_NAME_SQL,sqliteNameKeys} from "./weapon-ownership.ts";
import type {WeaponCatalogEntry} from "./endgame.ts";

// Midnight December 18 in Europe/Brussels. The server verifies the PGCR's
// own period, never the upload or simulation date. No override exists.
export const PAYOUT_CUTOFF="2026-12-17T23:00:00.000Z";
type PayoutEnv=SimulationEnv&{BUNGIE_API_KEY?:string};
type Settings={enabled:number;updated_at:string};
type Entry={membership:string;instance:string;period:string;category:string;payload:string;paid_at:string};
const initialized=new WeakSet<D1Database>();
// A durable queue excludes already-paid, pre-cutoff and incomplete evidence.
// A retry availability index also excludes sleeping attempts before joining
// accounts/rules/ledger tables. The evidence and paid ledger remain the
// authoritative records, and payout credit still uses its original guards.
async function ensurePendingPayouts(db:D1Database){
  const signup=(row:string)=>`INSERT OR IGNORE INTO d2_tracker_pending_payouts(membership,instance,available_at)
    SELECT ${row}.membership,${row}.instance,COALESCE((SELECT CASE WHEN reason='weapon_pool_empty' THEN '' ELSE retry_after END
      FROM d2_tracker_payout_attempts WHERE membership=${row}.membership AND instance=${row}.instance),'')
    WHERE ${row}.completed=1 AND ${row}.period>='${PAYOUT_CUTOFF}'
      AND NOT EXISTS(SELECT 1 FROM d2_tracker_payouts WHERE membership=${row}.membership AND instance=${row}.instance)`;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS d2_tracker_pending_payouts (
      membership TEXT NOT NULL,instance TEXT NOT NULL,available_at TEXT NOT NULL,
      PRIMARY KEY(membership,instance)) WITHOUT ROWID`),
    db.prepare("CREATE INDEX IF NOT EXISTS d2_tracker_pending_due ON d2_tracker_pending_payouts(available_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS d2_tracker_pending_instance ON d2_tracker_pending_payouts(instance)"),
    // Weekly in-game progress is a bounded period lookup, not an all-time scan.
    db.prepare("CREATE INDEX IF NOT EXISTS d2_tracker_payouts_player_period ON d2_tracker_payouts(user_id,period,category)"),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS d2_pending_payout_receive AFTER INSERT ON d2_external_tracker_evidence
      BEGIN ${signup("NEW")}; END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS d2_pending_payout_update AFTER UPDATE OF period,completed ON d2_external_tracker_evidence
      BEGIN DELETE FROM d2_tracker_pending_payouts WHERE membership=OLD.membership AND instance=OLD.instance; ${signup("NEW")}; END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS d2_pending_payout_remove AFTER DELETE ON d2_external_tracker_evidence
      BEGIN DELETE FROM d2_tracker_pending_payouts WHERE membership=OLD.membership AND instance=OLD.instance; END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS d2_pending_payout_paid AFTER INSERT ON d2_tracker_payouts
      BEGIN DELETE FROM d2_tracker_pending_payouts WHERE membership=NEW.membership AND instance=NEW.instance; END`),
    ...["INSERT","UPDATE"].map(action=>db.prepare(`CREATE TRIGGER IF NOT EXISTS d2_pending_payout_retry_${action.toLowerCase()} AFTER ${action} ON d2_tracker_payout_attempts
      BEGIN UPDATE d2_tracker_pending_payouts SET available_at=CASE WHEN NEW.reason='weapon_pool_empty' THEN '' ELSE NEW.retry_after END
        WHERE membership=NEW.membership AND instance=NEW.instance; END`)),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS d2_pending_payout_retry_delete AFTER DELETE ON d2_tracker_payout_attempts
      BEGIN UPDATE d2_tracker_pending_payouts SET available_at='' WHERE membership=OLD.membership AND instance=OLD.instance; END`),
    // Install triggers and backfill under the same transaction. The rollout
    // marker prevents this scan from recurring on new isolates or deploys.
    db.prepare(`INSERT OR IGNORE INTO d2_tracker_pending_payouts(membership,instance,available_at)
      SELECT e.membership,e.instance,CASE WHEN t.reason='weapon_pool_empty' THEN '' ELSE COALESCE(t.retry_after,'') END
      FROM d2_external_tracker_evidence e LEFT JOIN d2_tracker_payout_attempts t ON t.membership=e.membership AND t.instance=e.instance
      WHERE NOT EXISTS(SELECT 1 FROM d2_tracker_payout_rollouts WHERE id='pending_queue_v1')
        AND e.completed=1 AND e.period>=? AND NOT EXISTS(SELECT 1 FROM d2_tracker_payouts p WHERE p.membership=e.membership AND p.instance=e.instance)`).bind(PAYOUT_CUTOFF),
    db.prepare("INSERT OR IGNORE INTO d2_tracker_payout_rollouts VALUES('pending_queue_v1',CURRENT_TIMESTAMP)"),
  ]);
}
async function ensurePayouts(db:D1Database){
  if(initialized.has(db))return;
  let existing=false;
  try{
    if(await db.prepare("SELECT 1 FROM d2_tracker_payout_rollouts WHERE id='pending_queue_v1'").first()){
      initialized.add(db);return;
    }
    existing=!!await db.prepare("SELECT 1 FROM d2_tracker_payout_rollouts WHERE id='all_non_exploration_v1'").first();
  }
  catch{/* fresh database: migration below */}
  if(existing){await ensurePendingPayouts(db);initialized.add(db);return;}
  await ensureRules(db);await ensureTrackerTables(db);
  const writes=[
    db.prepare("CREATE TABLE IF NOT EXISTS d2_tracker_payout_settings(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL)"),
    db.prepare("INSERT OR IGNORE INTO d2_tracker_payout_settings VALUES(1,0,CURRENT_TIMESTAMP)"),
    db.prepare("CREATE TABLE IF NOT EXISTS d2_tracker_payout_categories(category TEXT PRIMARY KEY,enabled INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS d2_tracker_payout_accounts(membership TEXT PRIMARY KEY,version TEXT NOT NULL,enabled INTEGER NOT NULL)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS d2_tracker_payouts(
      membership TEXT NOT NULL,instance TEXT NOT NULL,user_id INTEGER NOT NULL,period TEXT NOT NULL,
      category TEXT NOT NULL,payload TEXT NOT NULL,paid_at TEXT NOT NULL,claim_id TEXT NOT NULL UNIQUE,
      PRIMARY KEY(membership,instance),UNIQUE(user_id,instance)) WITHOUT ROWID`),
    db.prepare("CREATE INDEX IF NOT EXISTS d2_tracker_payouts_recent ON d2_tracker_payouts(paid_at DESC)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS d2_tracker_payout_attempts(membership TEXT NOT NULL,instance TEXT NOT NULL,
      reason TEXT NOT NULL,attempted_at TEXT NOT NULL,retry_after TEXT NOT NULL,PRIMARY KEY(membership,instance)) WITHOUT ROWID`),
    db.prepare("CREATE TABLE IF NOT EXISTS d2_tracker_payout_rollouts(id TEXT PRIMARY KEY,applied_at TEXT NOT NULL)"),
    db.prepare("CREATE INDEX IF NOT EXISTS d2_tracker_payouts_player ON d2_tracker_payouts(user_id,paid_at,claim_id)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS d2_tracker_loot_delivery(
      claim_id TEXT PRIMARY KEY,lease TEXT NOT NULL,lease_until TEXT NOT NULL,acknowledged_at TEXT) WITHOUT ROWID`),
    db.prepare("CREATE INDEX IF NOT EXISTS d2_tracker_loot_lease ON d2_tracker_loot_delivery(lease)"),
  ];
  // Owner-approved one-time Beta rollout. All current and future eligible
  // enrollments are included; Exploration is not a link category. Subsequent
  // owner changes (including the emergency stop) survive every redeploy.
  const rollout="all_non_exploration_v1";
  const pending="NOT EXISTS(SELECT 1 FROM d2_tracker_payout_rollouts WHERE id=?)";
  writes.push(db.prepare("UPDATE d2_tracker_payout_settings SET enabled=1,updated_at=CURRENT_TIMESTAMP WHERE id=1 AND "+pending).bind(rollout));
  for(const category of DESTINY_LINK_CATEGORIES)writes.push(db.prepare(`INSERT INTO d2_tracker_payout_categories(category,enabled)
    SELECT ?,1 WHERE ${pending} ON CONFLICT(category) DO UPDATE SET enabled=1`).bind(category,rollout));
  writes.push(db.prepare("UPDATE d2_tracker_payout_accounts SET enabled=1 WHERE "+pending).bind(rollout));
  writes.push(db.prepare("INSERT OR IGNORE INTO d2_tracker_payout_rollouts VALUES(?,CURRENT_TIMESTAMP)").bind(rollout));
  await db.batch(writes);await ensurePendingPayouts(db);initialized.add(db);
}
async function settings(db:D1Database){return db.prepare("SELECT enabled,updated_at FROM d2_tracker_payout_settings WHERE id=1").first<Settings>();}
export async function readPayoutStatus(env:PayoutEnv){
  if(env.DISCORDINY_ENV!=="beta")return null;
  const roster=await eligibleTrackerAccounts(env).catch(()=>null);
  const db=env.DB;await ensurePayouts(db);
  const [master,categories,accounts,count,entries,attempts]=await Promise.all([
    settings(db),
    db.prepare("SELECT category FROM d2_tracker_payout_categories WHERE enabled=1").all<{category:string}>(),
    db.prepare("SELECT membership,version FROM d2_tracker_payout_accounts WHERE enabled=0").all<{membership:string;version:string}>(),
    db.prepare("SELECT COUNT(*) AS n FROM d2_tracker_payouts").first<{n:number}>(),
    db.prepare("SELECT membership,instance,period,category,payload,paid_at FROM d2_tracker_payouts ORDER BY paid_at DESC LIMIT 30").all<Entry>(),
    db.prepare(`SELECT a.membership,a.instance,a.reason,a.attempted_at,e.period,e.activity_name,e.tier,
        r.name AS rule_name,r.difficulty,r.category
      FROM d2_tracker_payout_attempts a JOIN d2_external_tracker_evidence e USING(membership,instance)
      LEFT JOIN d2_grouped_reward_signatures s ON s.reference_hash=e.reference_hash AND s.director_hash=e.director_hash AND s.mode=e.mode AND s.tier=e.tier
      LEFT JOIN d2_grouped_reward_rules r ON r.id=s.rule_id
      WHERE NOT EXISTS(SELECT 1 FROM d2_tracker_payouts p WHERE p.membership=a.membership AND p.instance=a.instance)
      ORDER BY a.attempted_at DESC LIMIT 30`).all(),
  ]);
  return {enabled:master?.enabled===1,cutoff:PAYOUT_CUTOFF,verifiedKeyConfigured:!!env.BUNGIE_API_KEY,
    categories:DESTINY_LINK_CATEGORIES.map(category=>({category,enabled:categories.results.some(c=>c.category===category)})),
    rosterAvailable:roster!==null,accounts:(roster??[]).map(a=>({membership:a.membership,enabled:!accounts.results.some(b=>b.membership===a.membership&&b.version===a.version)})),
    paid:count?.n??0,entries:entries.results.map(({payload,...e})=>({...e,result:JSON.parse(payload) as Result})),attempts:attempts.results};
}
export async function updatePayoutSettings(env:PayoutEnv,body:unknown){
  if(env.DISCORDINY_ENV!=="beta"||!body||typeof body!=="object"||Array.isArray(body))return false;
  const b=body as Record<string,unknown>;if(typeof b.enabled!=="boolean")return false;
  const db=env.DB;await ensurePayouts(db);
  // The kill switch remains available even if the invitation registry is down.
  if(b.action==="master"&&!b.enabled){await db.prepare("UPDATE d2_tracker_payout_settings SET enabled=0,updated_at=? WHERE id=1").bind(new Date().toISOString()).run();return true;}
  const roster=await eligibleTrackerAccounts(env);if(!roster)return false;
  if(b.action==="master"){
    if(b.confirmBackfill!==true||!env.BUNGIE_API_KEY)return false;
    await db.prepare("UPDATE d2_tracker_payout_settings SET enabled=1,updated_at=? WHERE id=1").bind(new Date().toISOString()).run();return true;
  }
  if(b.action==="category"&&isLinkCategory(b.category)){
    await db.prepare("INSERT INTO d2_tracker_payout_categories VALUES(?,?) ON CONFLICT(category) DO UPDATE SET enabled=excluded.enabled").bind(b.category,b.enabled?1:0).run();return true;
  }
  if(b.action==="account"){
    const a=roster.find(a=>a.membership===b.membership);if(!a)return false;
    await db.prepare("INSERT INTO d2_tracker_payout_accounts VALUES(?,?,?) ON CONFLICT(membership) DO UPDATE SET version=excluded.version,enabled=excluded.enabled").bind(a.membership,a.version,b.enabled?1:0).run();return true;
  }
  return false;
}
const uint=(v:unknown,max=2147483647)=>typeof v==="number"&&Number.isInteger(v)&&v>=0&&v<=max?v:null;
const hash=(v:unknown)=>uint(v,4294967295)===null?"":String(v);
const object=(v:unknown):Record<string,unknown>=>v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:{};
const normalized=(v:string)=>v.trim().toLowerCase().replace(/\s+/g," ");
const genericNames=new Set(["strike","raid","dungeon","story","activity","nightfall","patrol","all pve"]);
// Keep only bounded, non-secret diagnostic codes in the owner ledger.
class PayoutFailure extends Error{
  readonly reason:string;
  constructor(reason:string){super(reason);this.name="PayoutFailure";this.reason=reason;}
}
type PayoutStage="rule_lookup"|"evidence_verification"|"account_lookup"|"reward_preparation"|"account_recheck"|"database_commit";
function failureReason(error:unknown,stage:PayoutStage){
  if(error instanceof PayoutFailure)return error.reason;
  const message=error instanceof Error?error.message:String(error);
  // Never save raw error strings, SQL, response bodies, or headers in the
  // ledger. Identify SQLite/D1 failures using allowlisted patterns only.
  const missing=message.match(/no such (table|column):\s*([a-z_][a-z0-9_.]{0,80})/i);
  if(missing)return stage+":missing_"+missing[1]+":"+missing[2];
  const column=message.match(/table\s+([a-z_][a-z0-9_]{0,60})\s+has no column named\s+([a-z_][a-z0-9_]{0,60})/i);
  if(column)return stage+":missing_column:"+column[1]+"."+column[2];
  if(/ON CONFLICT clause does not match/i.test(message))return stage+":missing_unique_index";
  if(/foreign key constraint/i.test(message))return stage+":foreign_key";
  if(/not null constraint/i.test(message))return stage+":not_null";
  if(/check constraint/i.test(message))return stage+":check_constraint";
  if(/unique constraint|SQLITE_CONSTRAINT_UNIQUE/i.test(message))return stage+":unique_constraint";
  if(/too many subrequests|subrequest limit|too many queries|query limit|d1.*limit exceeded/i.test(message))return stage+":request_limit";
  if(/too many SQL variables/i.test(message))return stage+":parameter_limit";
  if(/database is locked|SQLITE_BUSY|overloaded/i.test(message))return stage+":database_busy";
  if(/not authorized|SQLITE_AUTH/i.test(message))return stage+":sql_authorization";
  if(/D1_ERROR|SQLITE_ERROR|SQLITE_CONSTRAINT/i.test(message))return stage+":d1_error";
  return stage+":unexpected";
}
const BUNGIE_API_HOSTS=new Set(["stats.bungie.net","www.bungie.net","bungie.net"]);
async function bungie(env:PayoutEnv,path:string,pgcr=false){
  const prefix=pgcr?"bungie_pgcr":"bungie_manifest";
  if(!env.BUNGIE_API_KEY)throw new PayoutFailure(prefix+":missing_key");
  // The local collector already follows Bungie redirects. Do the same only
  // for HTTPS API paths on approved Bungie hosts; never forward a key elsewhere.
  let url=new URL("https://"+(pgcr?"stats.bungie.net":"www.bungie.net")+"/Platform/"+path);
  const apiPath=url.pathname.replace(/\/$/,"");
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),12000);
  try{
    for(let redirects=0;redirects<=2;redirects++){
      let res:Response;
      try{res=await fetch(url.toString(),{headers:{"X-API-Key":env.BUNGIE_API_KEY},redirect:"manual",signal:controller.signal});}
      catch(error){
        if(controller.signal.aborted||(error instanceof Error&&/AbortError|TimeoutError/.test(error.name)))throw new PayoutFailure(prefix+":timeout");
        if(/subrequest limit|too many subrequests/i.test(String(error)))throw new PayoutFailure(prefix+":request_limit");
        throw new PayoutFailure(prefix+":network");
      }
      if([301,302,303,307,308].includes(res.status)){
        const location=res.headers.get("Location");
        if(redirects===2||!location)throw new PayoutFailure(prefix+":redirect");
        let target:URL;
        try{target=new URL(location,url);}catch{throw new PayoutFailure(prefix+":redirect");}
        if(target.protocol!=="https:"||!BUNGIE_API_HOSTS.has(target.hostname)||target.port||target.username||target.password||
           target.pathname.replace(/\/$/,"")!==apiPath||target.search!==url.search)throw new PayoutFailure(prefix+":redirect");
        url=target;continue;
      }
      if(!res.ok)throw new PayoutFailure(prefix+":http:"+res.status);
      let data:Record<string,unknown>;
      try{data=object(await res.json());}catch{
        throw new PayoutFailure(prefix+(controller.signal.aborted?":timeout":":invalid_response"));
      }
      if(data.ErrorCode!==1){
        const code=uint(data.ErrorCode);
        throw new PayoutFailure(prefix+(code===null?":invalid_response":":api:"+code));
      }
      if(!data.Response||typeof data.Response!=="object"||Array.isArray(data.Response))throw new PayoutFailure(prefix+":invalid_response");
      return object(data.Response);
    }
    throw new PayoutFailure(prefix+":redirect");
  }finally{clearTimeout(timeout);}
}
// Only a validated numeric instance ID may be requested through this helper.
export async function fetchTrackerPgcr(env:PayoutEnv,instance:string){
  if(!/^[1-9]\d{0,19}$/.test(instance))throw new PayoutFailure("bungie_pgcr:invalid_instance");
  return bungie(env,"Destiny2/Stats/PostGameCarnageReport/"+instance+"/",true);
}
// Never trust the machine token or locally submitted fields as proof of
// entitlement. The Worker independently reads Bungie's actual PGCR.
export async function verifyPayoutEvidence(env:PayoutEnv,r:Report,verifyManifestName=false){
  if(!/^[1-9]\d{0,19}$/.test(r.instance)||r.period<PAYOUT_CUTOFF||r.completed!==1)return false;
  const p=await bungie(env,"Destiny2/Stats/PostGameCarnageReport/"+r.instance+"/",true);
  const d=object(p.activityDetails),period=typeof p.period==="string"?Date.parse(p.period):NaN;
  if(String(d.instanceId)!==r.instance||!Number.isFinite(period)||period<Date.parse(PAYOUT_CUTOFF)||
    new Date(period).toISOString()!==r.period||hash(d.referenceId)!==r.reference_hash||hash(d.directorActivityHash)!==r.director_hash||
    (uint(d.mode)??0)!==r.mode||uint(p.activityDifficultyTier)!==r.tier||
    (typeof p.activityWasStartedFromBeginning==="boolean"?Number(p.activityWasStartedFromBeginning):null)!==r.fresh)return false;
  const entries=Array.isArray(p.entries)?p.entries:[];
  if(!entries.some(raw=>{
    const e=object(raw),info=object(object(e.player).destinyUserInfo),completed=object(object(object(e.values).completed).basic).value;
    return typeof info.membershipId==="string"&&`${info.membershipType}:${info.membershipId}`===r.membership&&
      String(e.characterId)===r.character&&completed===1;
  }))return false;
  // Known numeric tiers are authoritative for difficulty. If the mapped
  // activity group depended on its name, independently verify that name
  // too. Tierless and other non-mapped difficulties retain their checks.
  if(verifyManifestName||r.tier===null||!difficultyForTier(r.tier)){
    if(!r.name_hash||!r.activity_name)return false;
    for(const h of new Set([r.reference_hash,r.director_hash])){
      if(!/^[1-9]\d{0,9}$/.test(h))continue;
      const def=await bungie(env,"Destiny2/Manifest/DestinyActivityDefinition/"+h+"/");
      if(String(def.hash)!==h)return false;
      const name=object(def.displayProperties).name;
      if(typeof name!=="string"||!name.trim()||genericNames.has(normalized(name)))continue;
      return h===r.name_hash&&normalized(name)===normalized(r.activity_name);
    }
    return false;
  }
  return true;
}
const currency=new Set(["Glimmer","Armor Plating","Synthweave","Spoils of Conquest","Pinnacle Cipher"]);
const material=new Set(["Enhancement Core","Enhancement Prism","Ascendant Alloy","Ascendant Shard"]);
async function credit(db:D1Database,r:Report,user:number,result:Result,revision:number){
  const claim=crypto.randomUUID(),rule=result.rule;
  // The ledger and every balance change are part of a single D1 transaction.
  // A concurrent claim does nothing, and a failed balance write rolls back
  // the claim as well. Revision and switches are checked again at commit.
  const ownership=[...new Set(result.drops.flatMap(d=>sqliteNameKeys(d.name)))];
  const claimStmt=db.prepare(`INSERT OR IGNORE INTO d2_tracker_payouts(membership,instance,user_id,period,category,payload,paid_at,claim_id)
    SELECT ?,?,?,?,?,?,?,? WHERE ?>=? AND EXISTS(SELECT 1 FROM d2_tracker_payout_settings WHERE id=1 AND enabled=1)
    AND EXISTS(SELECT 1 FROM d2_tracker_payout_categories WHERE category=? AND enabled=1)
    AND EXISTS(SELECT 1 FROM d2_external_tracker_accounts a
      LEFT JOIN d2_tracker_payout_accounts w ON w.membership=a.membership AND w.version=a.version
      WHERE a.membership=? AND a.version=? AND COALESCE(w.enabled,1)=1)
    AND EXISTS(SELECT 1 FROM d2_tracker_payout_rule_revision WHERE id=1 AND revision=?)
    AND EXISTS(SELECT 1 FROM player_profiles WHERE user_id=?)
    ${ownership.length?`AND NOT EXISTS(SELECT 1 FROM player_weapons WHERE user_id=? AND ${OWNED_NAME_SQL} IN (SELECT value FROM json_each(?)))`:""}`)
    .bind(r.membership,r.instance,user,r.period,rule.category,JSON.stringify(result),new Date().toISOString(),claim,
      r.period,PAYOUT_CUTOFF,rule.category,r.membership,r.version,revision,user,...(ownership.length?[user,JSON.stringify(ownership)]:[]));
  const guard="EXISTS(SELECT 1 FROM d2_tracker_payouts WHERE claim_id=?)";
  if(!Number.isSafeInteger(result.xp)||result.xp<0)throw new PayoutFailure("reward_preparation:invalid_reward");
  const writes=[claimStmt,db.prepare("UPDATE player_profiles SET exp=exp+?,updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND "+guard).bind(result.xp,user,claim)];
  for(const [name,amount] of Object.entries(result.rewards)){
    if(!Number.isSafeInteger(amount)||amount<=0||(!currency.has(name)&&!material.has(name)))throw new PayoutFailure("reward_preparation:invalid_reward");
    const table=currency.has(name)?"player_currencies":"player_upgrade_materials",column=currency.has(name)?"currency_name":"material_name";
    writes.push(db.prepare(`INSERT INTO ${table}(user_id,${column},amount) SELECT ?,?,? WHERE ${guard}
      ON CONFLICT(user_id,${column}) DO UPDATE SET amount=${table}.amount+excluded.amount`).bind(user,name,amount,claim));
  }
  for(const drop of result.drops){
    writes.push(db.prepare("INSERT INTO player_weapons(user_id,weapon_name,masterwork) SELECT ?,?,0 WHERE "+guard).bind(user,drop.name,claim));
    writes.push(db.prepare("INSERT INTO global_activity_feed(user_id,activity_name,activity_type,result,weapon_name,weapon_adept) SELECT ?,?,?,'DROP',?,? WHERE "+guard)
      .bind(user,rule.name,destinyFeedType(rule.category),drop.name,drop.adept?1:0,claim));
  }
  await db.batch(writes);
  return !!await db.prepare("SELECT 1 FROM d2_tracker_payouts WHERE claim_id=?").bind(claim).first();
}
async function defer(db:D1Database,r:Pick<Report,"membership"|"instance">,reason:string){
  const now=new Date(),retry=new Date(now.getTime()+15*60*1000);
  await db.prepare(`INSERT INTO d2_tracker_payout_attempts VALUES(?,?,?,?,?)
    ON CONFLICT(membership,instance) DO UPDATE SET reason=excluded.reason,attempted_at=excluded.attempted_at,retry_after=excluded.retry_after`)
    .bind(r.membership,r.instance,reason,now.toISOString(),retry.toISOString()).run();
}
export async function processTrackerPayouts(env:PayoutEnv,instance?:string,limit=3){
  if(env.DISCORDINY_ENV!=="beta")return null;
  const db=env.DB;await ensurePayouts(db);
  if((await settings(db))?.enabled!==1||!env.BUNGIE_API_KEY)return {processed:0,paid:0,enabled:false};
  const roster=await eligibleTrackerAccounts(env);if(!roster)return null;
  const versions=new Map(roster.map(a=>[a.membership,a.version]));
  const categories=await db.prepare("SELECT category FROM d2_tracker_payout_categories WHERE enabled=1").all<{category:string}>();
  const enabled=new Set(categories.results.map(c=>c.category));
  if(!enabled.size||!versions.size)return {processed:0,paid:0,enabled:true};
  const batchSize=Math.min(5,Math.max(1,limit));
  type Candidate=Report&{queue_membership:string;queue_instance:string;blocked_reason:string|null};
  // Perform the LIMIT on the covering due index *before* opening any evidence,
  // account, rule or payout rows. The old ORDER BY used joined columns and
  // forced SQLite to visit/sort every due queue entry on each minute tick.
  // Manual instance retries still bypass the retry clock and use their own index.
  const due=instance
    ?"SELECT membership,instance,available_at FROM d2_tracker_pending_payouts INDEXED BY d2_tracker_pending_instance WHERE instance=? ORDER BY membership,instance"
    :"SELECT membership,instance,available_at FROM d2_tracker_pending_payouts INDEXED BY d2_tracker_pending_due WHERE available_at<=? ORDER BY available_at,membership,instance LIMIT ?";
  const rows=await db.prepare(`WITH due AS MATERIALIZED (${due})
    SELECT e.*,r.id AS rule_id,r.name AS rule_name,r.difficulty,r.category,r.activity_id,
      r.multiplier,r.rolls,r.fresh AS requires_fresh,q.membership AS queue_membership,q.instance AS queue_instance,
      CASE WHEN e.membership IS NULL OR e.period<? OR e.completed<>1 OR p.membership IS NOT NULL THEN 'stale_queue_entry'
        WHEN a.membership IS NULL THEN 'inactive_enrollment'
        WHEN COALESCE(w.enabled,1)=0 THEN 'account_disabled'
        WHEN r.category IS NOT NULL AND COALESCE(c.enabled,0)<>1 THEN 'category_disabled'
        ELSE NULL END AS blocked_reason
    FROM due q
    LEFT JOIN d2_external_tracker_evidence e ON e.membership=q.membership AND e.instance=q.instance
    LEFT JOIN d2_tracker_payout_accounts w ON w.membership=e.membership AND w.version=e.version
    LEFT JOIN d2_external_tracker_accounts a ON a.membership=e.membership AND a.version=e.version
    LEFT JOIN d2_grouped_reward_signatures s ON s.reference_hash=e.reference_hash AND s.director_hash=e.director_hash AND s.mode=e.mode AND s.tier=e.tier
    LEFT JOIN d2_grouped_reward_rules r ON r.id=s.rule_id
    LEFT JOIN d2_tracker_payouts p ON p.membership=q.membership AND p.instance=q.instance
    LEFT JOIN d2_tracker_payout_categories c ON c.category=r.category
    ${instance?`WHERE e.period>=? AND e.completed=1 AND p.membership IS NULL AND a.membership IS NOT NULL
      AND COALESCE(w.enabled,1)=1 AND (r.category IS NULL OR c.enabled=1)
      ORDER BY q.membership,q.instance LIMIT ?`:"ORDER BY q.available_at,q.membership,q.instance"}`)
    .bind(...(instance?[instance,PAYOUT_CUTOFF,PAYOUT_CUTOFF,batchSize]:[new Date().toISOString(),batchSize,PAYOUT_CUTOFF])).all<Candidate>();
  let paid=0,processed=0;
  const checks:{membership:string;instance:string;reason:string|null;ruleName:string|null;difficulty:string|null}[]=[];
  for(const r of rows.results){
    if(r.blocked_reason){
      // A filtered-out due entry would otherwise occupy the first indexed
      // batch forever. Park it until the normal retry deadline; the owner
      // can still retry an individual PGCR immediately after enabling it.
      // Corrupt/outdated queue entries are removed only if still stale.
      if(r.blocked_reason==="stale_queue_entry"){
        await db.prepare(`DELETE FROM d2_tracker_pending_payouts WHERE membership=? AND instance=?
          AND (NOT EXISTS(SELECT 1 FROM d2_external_tracker_evidence e WHERE e.membership=d2_tracker_pending_payouts.membership
            AND e.instance=d2_tracker_pending_payouts.instance AND e.completed=1 AND e.period>=?)
          OR EXISTS(SELECT 1 FROM d2_tracker_payouts p WHERE p.membership=d2_tracker_pending_payouts.membership AND p.instance=d2_tracker_pending_payouts.instance))`)
          .bind(r.queue_membership,r.queue_instance,PAYOUT_CUTOFF).run();
      }else if(!instance)await defer(db,{membership:r.queue_membership,instance:r.queue_instance},r.blocked_reason);
      continue;
    }
    processed++;
    let reason:string|null=null,ruleName:string|null=null,difficulty:string|null=null;
    let stage:PayoutStage="rule_lookup";
    try{
      if(versions.get(r.membership)!==r.version)reason="inactive_enrollment";
      else{
        const rev=await db.prepare("SELECT revision FROM d2_tracker_payout_rule_revision WHERE id=1").first<{revision:number}>();
        if(!rev)throw new PayoutFailure("rule_lookup:revision_unavailable");
        // Reread the exact rule after taking the revision snapshot.
        const current=await db.prepare(`SELECT e.*,r.id AS rule_id,r.name AS rule_name,r.difficulty,r.category,r.activity_id,
           r.multiplier,r.rolls,r.fresh AS requires_fresh FROM d2_external_tracker_evidence e
           LEFT JOIN d2_grouped_reward_signatures s ON s.reference_hash=e.reference_hash AND s.director_hash=e.director_hash AND s.mode=e.mode AND s.tier=e.tier
           LEFT JOIN d2_grouped_reward_rules r ON r.id=s.rule_id WHERE e.membership=? AND e.instance=?`).bind(r.membership,r.instance).first<Report>();
        if(!current||current.version!==r.version||current.period<PAYOUT_CUTOFF)throw new PayoutFailure("rule_lookup:evidence_changed");
        const matches=await resolveRewardMatches(db,[current]),match=rewardMatchFor(matches,current),mapped=mappedTierBasis(match);
        const rule=selectRule(match?.automatic_preview??current);
        ruleName=rule?.name??null;difficulty=rule?.difficulty??null;
        reason=rejection(current,rule,match,true);
        if(!reason&&rule){
          stage="evidence_verification";
          if(!enabled.has(rule.category))reason="category_disabled";
          else if(!await verifyPayoutEvidence(env,current,mapped==="mapped_tier_manifest"))reason="bungie_evidence_mismatch";
          else{
            stage="account_lookup";
            const user=await currentUserId(env,current.membership);
            if(user===null)reason="account_unresolved";
            else if(await db.prepare("SELECT 1 FROM d2_tracker_payouts WHERE user_id=? AND instance=?").bind(user,current.instance).first())reason="duplicate_player_pgcr";
            else{
              stage="reward_preparation";
              const sources=rewardPlan(rule).sources;
              const catalog=rule.rolls?(await db.prepare("SELECT name,rarity,emoji_id FROM weapons WHERE source IN ("+sources.map(()=>"?").join(",")+") ORDER BY name").bind(...sources).all<WeaponCatalogEntry>()).results:[];
              const unique=[...new Map(catalog.map(w=>[w.name.trim().toLowerCase(),w])).values()];
              const power=rule.category==="showdown"||rule.category==="daily_showdown"?await currentPower(db,user):0;
              if(power===null)reason="profile_unavailable";
              else{
                const owned=unique.some(w=>w.name.trim()&&!/\s*\(adept\)\s*$/i.test(w.name))?await readPoolOwnership(db,user,unique):{results:[]};
                const result=simulateCompletion(rule,unique,owned.results.map(w=>w.weapon_name),power);
                result.matchBasis=mapped??tierlessBasis(match)??"exact_signature";result.policyVersion=mapped?3:tierlessBasis(match)?2:1;
                result.evidence={reference_hash:current.reference_hash,director_hash:current.director_hash,mode:current.mode,tier:current.tier,fresh:current.fresh,eligible_from:current.eligible_from};
                // Recheck the live invitation/account registry after network IO.
                stage="account_recheck";
                const freshRoster=await eligibleTrackerAccounts(env);
                if(!freshRoster?.some(a=>a.membership===current.membership&&a.version===current.version)||await currentUserId(env,current.membership)!==user)reason="inactive_enrollment";
                else{
                  stage="database_commit";
                  if(await credit(db,current,user,result,rev.revision))paid++;
                  else reason="claim_changed_or_already_paid";
                }
              }
            }
          }
        }
      }
    }catch(error){
      reason=failureReason(error,stage);
      console.warn("Tracker payout deferred",{pgcr:r.instance,reason});
    }
    checks.push({membership:r.membership,instance:r.instance,reason,ruleName,difficulty});
    if(reason)await defer(db,r,reason);
  }
  return {processed,paid,enabled:true,checks};
}

// The ledger is the outbox. Older paid reports remain deliverable after a
// deploy; the receipt table records presentation, never reward entitlement.
// Lease a single batch to one tab; retry if the tab closes before acknowledging.
export async function claimTrackerLoot(env:PayoutEnv,userId:number){
  if(env.DISCORDINY_ENV!=="beta")return null;
  const db=env.DB;await ensurePayouts(db);
  const now=new Date(),lease=crypto.randomUUID(),until=new Date(now.getTime()+120000).toISOString();
  // Avoid a write transaction on ordinary empty polls.
  const pending=await db.prepare(`SELECT 1 FROM d2_tracker_payouts p LEFT JOIN d2_tracker_loot_delivery d ON d.claim_id=p.claim_id
    WHERE p.user_id=? AND (d.claim_id IS NULL OR (d.acknowledged_at IS NULL AND d.lease_until<=?)) LIMIT 1`).bind(userId,now.toISOString()).first();
  if(!pending)return {lease:null,entries:[]};
  const results=await db.batch([
    db.prepare(`INSERT INTO d2_tracker_loot_delivery(claim_id,lease,lease_until)
      SELECT p.claim_id,?,? FROM d2_tracker_payouts p LEFT JOIN d2_tracker_loot_delivery d ON d.claim_id=p.claim_id
      WHERE p.user_id=? AND (d.claim_id IS NULL OR (d.acknowledged_at IS NULL AND d.lease_until<=?))
      ORDER BY p.paid_at,p.claim_id LIMIT 5
      ON CONFLICT(claim_id) DO UPDATE SET lease=excluded.lease,lease_until=excluded.lease_until
      WHERE acknowledged_at IS NULL AND lease_until<=?`).bind(lease,until,userId,now.toISOString(),now.toISOString()),
    db.prepare(`SELECT p.instance,p.payload FROM d2_tracker_loot_delivery d JOIN d2_tracker_payouts p USING(claim_id)
      WHERE d.lease=? AND p.user_id=? AND d.acknowledged_at IS NULL ORDER BY p.paid_at,p.claim_id`).bind(lease,userId),
  ]);
  const entries=(results[1].results as {instance:string;payload:string}[]).map(row=>{
    const result=JSON.parse(row.payload) as Result;
    return {instance:row.instance,name:result.rule.name,difficulty:result.rule.difficulty,xp:result.xp,
      materials:result.rewards,weapons:result.drops.map(drop=>({...drop,dropped:true}))};
  });
  return {lease:entries.length?lease:null,entries};
}
export async function acknowledgeTrackerLoot(env:PayoutEnv,userId:number,lease:unknown){
  if(env.DISCORDINY_ENV!=="beta"||typeof lease!=="string"||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(lease))return false;
  const db=env.DB;await ensurePayouts(db);
  await db.prepare(`UPDATE d2_tracker_loot_delivery SET acknowledged_at=? WHERE lease=? AND acknowledged_at IS NULL
    AND claim_id IN (SELECT claim_id FROM d2_tracker_payouts WHERE user_id=?)`).bind(new Date().toISOString(),lease,userId).run();
  return true;
}
