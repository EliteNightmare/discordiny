import { difficultyForTier,difficultyMatchesTier,normalizedDifficultyLabel } from "../../shared/destiny-tier.ts";
import { ensureRules,validSignature } from "./destiny-rules";
import { isLinkCategory, LINK_TARGETS } from "./destiny-links";

type TrackerEnv = {
  DB: D1Database; ACCESS_DB?: D1Database; DISCORDINY_ENV?: string;
  DESTINY_TRACKER_TOKEN?: string; DESTINY_TRACKER_EXTERNAL?: string;
};
type Eligible = { membership_id:string; membership_type:number; discord_id:string; updated_at:string|null; redeemed_at:string|null };
export type TrackerAccount = { membership:string; membership_id:string; membership_type:number; version:string; eligible_from:string };
type Enrollment = { membership:string; version:string; eligible_from:string };
export const TRACKER_BATCH_LIMIT = 20;
const record = (v:unknown):v is Record<string,unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const id = (v:unknown):v is string => typeof v === "string" && /^[1-9]\d{0,19}$/.test(v);
const hash = (v:unknown):v is string => typeof v==="string" && (v===""||v==="0"||(/^[1-9]\d{0,9}$/.test(v)&&Number(v)<=4294967295));
const int = (v:unknown,max=2147483647):v is number => typeof v==="number"&&Number.isInteger(v)&&v>=0&&v<=max;
const member = (v:unknown):v is string => typeof v==="string"&&/^[1-9]\d?:[1-9]\d{0,19}$/.test(v);
const version = (v:unknown):v is string => typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const digest = async (value:string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),b=>b.toString(16).padStart(2,"0")).join("");
export async function trackerAuthorized(env:TrackerEnv,authorization:string|undefined){
  const token=env.DESTINY_TRACKER_TOKEN;
  if(env.DISCORDINY_ENV!=="beta"||!token||token.length<32||!authorization?.startsWith("Bearer ")||authorization.length>512)return false;
  const [a,b]=await Promise.all([digest(token),digest(authorization.slice(7))]);
  let difference=0;for(let i=0;i<a.length;i++)difference|=a.charCodeAt(i)^b.charCodeAt(i);
  return difference===0;
}

// Only an authenticated collector can update this aggregate signal. Do not
// equate a heartbeat with a successful Bungie sync or an authorized payout.
const healthInitialized=new WeakSet<D1Database>();
async function ensureTrackerHealth(db:D1Database){
  if(healthInitialized.has(db))return;
  await db.prepare("CREATE TABLE IF NOT EXISTS d2_external_tracker_health (id INTEGER PRIMARY KEY CHECK(id=1), last_contact INTEGER NOT NULL)").run();
  healthInitialized.add(db);
}
export async function recordTrackerContact(db:D1Database,now=Date.now()){
  await ensureTrackerHealth(db);
  await db.prepare("INSERT INTO d2_external_tracker_health(id,last_contact) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET last_contact=MAX(last_contact,excluded.last_contact)").bind(now).run();
}
export async function readTrackerContact(db:D1Database){
  await ensureTrackerHealth(db);
  const row=await db.prepare("SELECT last_contact FROM d2_external_tracker_health WHERE id=1").first<{last_contact:number}>();
  return {lastContact:row?.last_contact??null};
}
export async function trackerHeartbeat(env:TrackerEnv){
  if(env.DISCORDINY_ENV!=="beta"||!env.ACCESS_DB)return false;
  const setting=await env.ACCESS_DB.prepare("SELECT enabled FROM beta_settings WHERE id=1").first<{enabled:number}>();
  if(setting?.enabled!==1)return false;
  await recordTrackerContact(env.DB);
  return true;
}

const initialized=new WeakSet<D1Database>();
export async function ensureTrackerTables(db:D1Database){
  if(initialized.has(db))return;
  // Share the existing account history tables; no destructive migration.
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS d2_tracker_reports (membership TEXT, instance TEXT, character TEXT, mode INTEGER, period TEXT, completed INTEGER, PRIMARY KEY(membership,instance,character))"),
    db.prepare("CREATE TABLE IF NOT EXISTS d2_tracker_sync (membership TEXT PRIMARY KEY, attempted INTEGER NOT NULL DEFAULT 0, synced INTEGER, characters INTEGER DEFAULT 0, error TEXT)"),
    db.prepare("CREATE TABLE IF NOT EXISTS d2_tracker_match_details (membership TEXT, instance TEXT, character TEXT, mode INTEGER, outcome TEXT, PRIMARY KEY(membership,instance,character))"),
    db.prepare("CREATE TABLE IF NOT EXISTS d2_tracker_activity_names (hash TEXT PRIMARY KEY, name TEXT NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS d2_tracker_activity_refs (membership TEXT, instance TEXT, hash TEXT, PRIMARY KEY(membership,instance))"),
    db.prepare(`CREATE TABLE IF NOT EXISTS d2_external_tracker_accounts (
      membership TEXT PRIMARY KEY, version TEXT NOT NULL, eligible_from TEXT NOT NULL,
      attempted INTEGER, synced INTEGER, characters INTEGER NOT NULL DEFAULT 0, error TEXT)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS d2_external_tracker_evidence (
      membership TEXT NOT NULL, instance TEXT NOT NULL, character TEXT NOT NULL, version TEXT NOT NULL,
      period TEXT NOT NULL, eligible_from TEXT NOT NULL, completed INTEGER NOT NULL, fresh INTEGER,
      reference_hash TEXT NOT NULL, director_hash TEXT NOT NULL, mode INTEGER NOT NULL, tier INTEGER,
      display_mode INTEGER NOT NULL, outcome TEXT, name_hash TEXT, activity_name TEXT, received_at TEXT NOT NULL,
      PRIMARY KEY(membership,instance)) WITHOUT ROWID`),
    db.prepare("CREATE INDEX IF NOT EXISTS d2_external_tracker_latest ON d2_external_tracker_evidence(received_at DESC)"),
    db.prepare("CREATE INDEX IF NOT EXISTS d2_external_tracker_played ON d2_external_tracker_evidence(period DESC,received_at DESC,instance DESC)"),
    db.prepare("CREATE INDEX IF NOT EXISTS d2_external_tracker_instance ON d2_external_tracker_evidence(instance)"),
    db.prepare("CREATE INDEX IF NOT EXISTS d2_external_tracker_signature ON d2_external_tracker_evidence(reference_hash,director_hash,mode,tier)"),
    // This table is deliberately separate from verified grouped signatures.
    // A missing-tier preview association is never a reward eligibility rule.
    db.prepare(`CREATE TABLE IF NOT EXISTS d2_external_tracker_preview_links (
      reference_hash TEXT NOT NULL,director_hash TEXT NOT NULL,mode INTEGER NOT NULL,
      rule_id TEXT NOT NULL,source_instance TEXT NOT NULL,updated_at TEXT NOT NULL,
      PRIMARY KEY(reference_hash,director_hash,mode),
      FOREIGN KEY(rule_id) REFERENCES d2_grouped_reward_rules(id) ON DELETE CASCADE
    ) WITHOUT ROWID`),
    // A tierless observation is audit/provenance only. It never enters the
    // numeric signature table or authorizes a real payout.
    db.prepare(`CREATE TABLE IF NOT EXISTS d2_grouped_reward_tierless_observations (
      reference_hash TEXT NOT NULL,director_hash TEXT NOT NULL,mode INTEGER NOT NULL,
      name_hash TEXT NOT NULL,activity_name TEXT NOT NULL,basis TEXT NOT NULL CHECK(basis IN ('manifest','lowest')),
      rule_id TEXT NOT NULL,difficulty TEXT NOT NULL,source_instance TEXT NOT NULL,source_membership TEXT NOT NULL,observed_at TEXT NOT NULL,
      PRIMARY KEY(reference_hash,director_hash,mode,name_hash,activity_name,basis,rule_id,difficulty)) WITHOUT ROWID`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS d2_external_tracker_history AFTER INSERT ON d2_external_tracker_evidence BEGIN
      INSERT INTO d2_tracker_reports(membership,instance,character,mode,period,completed)
        VALUES(NEW.membership,NEW.instance,NEW.character,NEW.display_mode,NEW.period,NEW.completed)
        ON CONFLICT(membership,instance,character) DO UPDATE SET mode=excluded.mode,period=excluded.period,completed=excluded.completed;
      INSERT INTO d2_tracker_match_details(membership,instance,character,mode,outcome)
        VALUES(NEW.membership,NEW.instance,NEW.character,NEW.display_mode,NEW.outcome)
        ON CONFLICT(membership,instance,character) DO UPDATE SET mode=excluded.mode,outcome=excluded.outcome;
      INSERT OR IGNORE INTO d2_tracker_activity_names(hash,name)
        SELECT NEW.name_hash,NEW.activity_name WHERE NEW.name_hash IS NOT NULL AND NEW.activity_name IS NOT NULL;
      INSERT INTO d2_tracker_activity_refs(membership,instance,hash)
        SELECT NEW.membership,NEW.instance,NEW.name_hash WHERE NEW.name_hash IS NOT NULL AND NEW.activity_name IS NOT NULL
        ON CONFLICT(membership,instance) DO UPDATE SET hash=excluded.hash;
    END`),
  ]);
  initialized.add(db);
}

// Access is derived from the production invitation registry but only Beta's
// D1 receives writes. OAuth access tokens, Discord IDs and names never leave the Worker.
export async function eligibleTrackerAccounts(env:TrackerEnv):Promise<TrackerAccount[]|null>{
  if(env.DISCORDINY_ENV!=="beta"||!env.ACCESS_DB)return null;
  const registry=env.ACCESS_DB;
  const setting=await registry.prepare("SELECT enabled FROM beta_settings WHERE id=1").first<{enabled:number}>();
  if(setting?.enabled!==1)return null;
  // Start with the small invitation registry rather than scanning all production
  // Bungie links. Read only the corresponding Beta users and enrollments.
  const {results}=await registry.prepare(`WITH allowed AS (
    SELECT u.id,u.discord_id,(SELECT MAX(i.redeemed_at) FROM beta_invites i WHERE i.redeemed_by_discord_id=u.discord_id) AS redeemed_at
      FROM users u WHERE u.id=1
    UNION ALL
    SELECT u.id,u.discord_id,MAX(i.redeemed_at) FROM beta_invites i JOIN users u ON u.discord_id=i.redeemed_by_discord_id
      WHERE u.id<>1 GROUP BY u.id,u.discord_id
  ) SELECT CAST(b.membership_id AS TEXT) AS membership_id,b.membership_type,a.discord_id,b.updated_at,a.redeemed_at
    FROM allowed a JOIN bungie_accounts b ON b.user_id=a.id`).all<Eligible>();
  const db=env.DB;
  await ensureTrackerTables(db);
  const candidates=results.filter(a=>id(a.membership_id)&&int(a.membership_type,99)&&a.membership_type>0);
  const wanted=[...new Set(candidates.map(a=>a.discord_id))];
  const localIds=new Set<string>();
  for(let i=0;i<wanted.length;i+=90){
    const chunk=wanted.slice(i,i+90);
    for(const row of (await db.prepare("SELECT discord_id FROM users WHERE discord_id IN ("+chunk.map(()=>"?").join(",")+")").bind(...chunk).all<{discord_id:string}>()).results)localIds.add(row.discord_id);
  }
  const eligible=candidates.filter(a=>localIds.has(a.discord_id));
  const membershipKeys=[...new Set(eligible.map(a=>a.membership_type+":"+a.membership_id))];
  const existing=new Map<string,Enrollment>();
  for(let i=0;i<membershipKeys.length;i+=90){
    const chunk=membershipKeys.slice(i,i+90);
    for(const row of (await db.prepare("SELECT membership,version,eligible_from FROM d2_external_tracker_accounts WHERE membership IN ("+chunk.map(()=>"?").join(",")+")").bind(...chunk).all<Enrollment>()).results)existing.set(row.membership,row);
  }
  const now=new Date().toISOString();
  const accounts:TrackerAccount[]=[];
  for(const a of eligible){
    const membership=a.membership_type+":"+a.membership_id;
    const v=await digest(JSON.stringify([membership,a.discord_id,a.updated_at,a.redeemed_at]));
    let enrollment=existing.get(membership);
    if(enrollment?.version!==v){
      // A new enrollment or re-link starts a new prospective eligibility window.
      // Concurrent first polls cannot move that window forward.
      await db.prepare(`INSERT INTO d2_external_tracker_accounts(membership,version,eligible_from) VALUES(?,?,?)
        ON CONFLICT(membership) DO UPDATE SET version=excluded.version,eligible_from=excluded.eligible_from,
        attempted=NULL,synced=NULL,characters=0,error=NULL WHERE version<>excluded.version`).bind(membership,v,now).run();
      enrollment=await db.prepare("SELECT membership,version,eligible_from FROM d2_external_tracker_accounts WHERE membership=?").bind(membership).first<Enrollment>()??undefined;
    }
    if(enrollment?.version===v)accounts.push({membership,membership_id:a.membership_id,membership_type:a.membership_type,version:v,eligible_from:enrollment.eligible_from});
  }
  return accounts;
}

export type Evidence = {membership:string;version:string;instance:string;character:string;period:string;completed:boolean;fresh:boolean|null;
  reference_hash:string;director_hash:string;mode:number;tier:number|null;display_mode:number;outcome:"Victory"|"Defeat"|null;name_hash:string|null;activity_name:string|null};
export type SyncStatus = {membership:string;version:string;characters:number;success:boolean;error:string|null};
export function parseEvidence(v:unknown):Evidence|null{
  if(!record(v)||!member(v.membership)||!version(v.version)||!id(v.instance)||!id(v.character)||
    typeof v.period!=="string"||!/^\d{4}-\d{2}-\d{2}T/.test(v.period)||!Number.isFinite(Date.parse(v.period))||Date.parse(v.period)>Date.now()+300000||
    typeof v.completed!=="boolean"||(v.fresh!==null&&typeof v.fresh!=="boolean")||
    !hash(v.reference_hash)||!hash(v.director_hash)||!int(v.mode)||!(v.tier===null||int(v.tier))||!int(v.display_mode)||
    !(v.outcome===null||v.outcome==="Victory"||v.outcome==="Defeat")||
    !(v.name_hash===null||(hash(v.name_hash)&&v.name_hash!==""&&v.name_hash!=="0"&&[v.reference_hash,v.director_hash].includes(v.name_hash)))||
    !(v.activity_name===null||(typeof v.activity_name==="string"&&v.activity_name.trim().length>0&&v.activity_name.length<=300))||
    (v.name_hash===null)!==(v.activity_name===null))return null;
  return {...v,period:new Date(v.period).toISOString()} as Evidence;
}
export function parseSync(v:unknown):SyncStatus|null{
  if(!record(v)||!member(v.membership)||!version(v.version)||!int(v.characters,20)||typeof v.success!=="boolean"||
    !(v.error===null||(typeof v.error==="string"&&v.error.length<=300)))return null;
  return v as SyncStatus;
}

export async function ingestTracker(env:TrackerEnv,reports:Evidence[],statuses:SyncStatus[]){
  const accounts=await eligibleTrackerAccounts(env);
  if(!accounts)return null;
  const allowed=new Map(accounts.map(a=>[a.membership,a]));
  const writes:D1PreparedStatement[]=[];
  const now=Date.now(),received=new Date(now).toISOString();
  const keys:string[]=[];
  const rejected:string[]=[];
  for(const r of reports){
    const key=r.membership+":"+r.instance;
    const a=allowed.get(r.membership);
    if(a?.version!==r.version){rejected.push(key);continue;}
    keys.push(key);
    // The trigger populates legacy account history once per membership/PGCR.
    // The unique key also makes retries after a lost response harmless.
    writes.push(env.DB.prepare(`INSERT OR IGNORE INTO d2_external_tracker_evidence
      (membership,instance,character,version,period,eligible_from,completed,fresh,reference_hash,director_hash,mode,tier,display_mode,outcome,name_hash,activity_name,received_at)
      SELECT ?,?,?,?,?,eligible_from,?,?,?,?,?,?,?,?,?,?,? FROM d2_external_tracker_accounts
      WHERE membership=? AND version=?`)
      .bind(r.membership,r.instance,r.character,r.version,r.period,r.completed?1:0,r.fresh===null?null:r.fresh?1:0,
        r.reference_hash,r.director_hash,r.mode,r.tier,r.display_mode,r.outcome,r.name_hash,r.activity_name,received,r.membership,r.version));
  }
  for(const s of statuses){
    if(allowed.get(s.membership)?.version!==s.version)continue;
    writes.push(env.DB.prepare(`UPDATE d2_external_tracker_accounts SET attempted=?,synced=CASE WHEN ?=1 THEN ? ELSE synced END,
      characters=?,error=? WHERE membership=? AND version=?`).bind(now,s.success?1:0,now,s.characters,s.error,s.membership,s.version));
  }
  if(writes.length)await env.DB.batch(writes);
  return {accepted:keys,rejected,payoutsEnabled:false};
}

type ActivityKey={reference_hash:string;director_hash:string;mode:number};
type RuleFields={rule_id:string;rule_name:string;difficulty:string;category:string;activity_id:string|null;multiplier:number;rolls:number;requires_fresh:number};
type CandidateHit=RuleFields & {wanted_reference:string;wanted_director:string;wanted_mode:number;reference_hash:string;director_hash:string;tier:number};
type Candidate=RuleFields & {target_name:string|null;tiers:number[]};
type ConfiguredRule=RuleFields & {target_name:string|null;signature_count:number};
type SavedSetting=ConfiguredRule & {name_basis:"activity"|"target"};
type RecentEvidence=ActivityKey & {
  membership:string;instance:string;period:string;activity_name:string|null;name_hash:string|null;tier:number|null;completed:number;fresh:number|null;
  received_at:string;historical:number;owner_observed:number;preview_rule_id:string|null;rule_id:string|null;rule_name:string|null;difficulty:string|null;category:string|null;
  activity_id:string|null;multiplier:number|null;rolls:number|null;requires_fresh:number|null;review:string;
};
const activityKey=(r:ActivityKey)=>JSON.stringify([r.reference_hash,r.director_hash,r.mode]);
const targetName=(category:string|null,activityId:string|null)=>
  activityId&&isLinkCategory(category)?LINK_TARGETS[category].find(t=>t.id===activityId)?.name??activityId:null;

// Find exact activity pairs and related identifiers for unmatched reports. Only
// the full pair (plus mode) can establish a group for automatic rewards.
async function candidateRules(db:D1Database,recent:Pick<RecentEvidence,"rule_id"|"reference_hash"|"director_hash"|"mode">[]){
  const wanted=[...new Map(recent.filter(r=>r.rule_id===null)
    .map(r=>[activityKey(r),{reference_hash:r.reference_hash,director_hash:r.director_hash,mode:r.mode}])).values()];
  const matches=new Map<string,{pair:Map<string,Candidate>;related:Map<string,Candidate>}>();
  if(!wanted.length)return matches;
  // 30 visible reports => at most 90 bound values (below D1's 100 limit).
  const values=wanted.map(()=>"(?,?,?)").join(",");
  const {results}=await db.prepare(`WITH wanted(ref,dir,mode) AS (VALUES ${values}), hits AS (
    SELECT w.ref AS wanted_reference,w.dir AS wanted_director,w.mode AS wanted_mode,
      s.reference_hash,s.director_hash,s.tier,s.rule_id
    FROM wanted w JOIN d2_grouped_reward_signatures s ON s.reference_hash=w.ref AND s.mode=w.mode
    WHERE w.ref NOT IN ('','0')
    UNION
    SELECT w.ref,w.dir,w.mode,s.reference_hash,s.director_hash,s.tier,s.rule_id
    FROM wanted w JOIN d2_grouped_reward_signatures s ON s.director_hash=w.dir AND s.mode=w.mode
    WHERE w.dir NOT IN ('','0')
  )
  SELECT h.*,r.name AS rule_name,r.difficulty,r.category,r.activity_id,r.multiplier,r.rolls,r.fresh AS requires_fresh
  FROM hits h JOIN d2_grouped_reward_rules r ON r.id=h.rule_id
  ORDER BY r.name,r.difficulty,h.tier,h.rule_id`).bind(...wanted.flatMap(r=>[r.reference_hash,r.director_hash,r.mode])).all<CandidateHit>();
  for(const hit of results){
    const key=activityKey({reference_hash:hit.wanted_reference,director_hash:hit.wanted_director,mode:hit.wanted_mode});
    const group=matches.get(key)??{pair:new Map<string,Candidate>(),related:new Map<string,Candidate>()};
    const target=hit.reference_hash===hit.wanted_reference&&hit.director_hash===hit.wanted_director?group.pair:group.related;
    const candidate=target.get(hit.rule_id)??{
      rule_id:hit.rule_id,rule_name:hit.rule_name,difficulty:hit.difficulty,category:hit.category,activity_id:hit.activity_id,
      multiplier:hit.multiplier,rolls:hit.rolls,requires_fresh:hit.requires_fresh,target_name:targetName(hit.category,hit.activity_id),tiers:[],
    };
    if(!candidate.tiers.includes(hit.tier))candidate.tiers.push(hit.tier);
    target.set(hit.rule_id,candidate);matches.set(key,group);
  }
  return matches;
}

// Mirror the catalogue's parent-name grouping. A submitted name alone is
// never proof: payouts based on the name independently verify the Manifest.
function baseActivityName(name:string|null){
  let base=(name??"").trim(),previous="";
  while(previous!==base){
    previous=base;
    base=base.replace(/(?:\s*[:–—-]\s*|\s*\()(?:customize|matchmade|normal|advanced|expert|master|grandmaster|legend|legendary|hero|adept|ultimate|standard|challenging|contest|easy)(?: difficulty| mode)?\)?\s*$/i,"").trim();
  }
  return base.replace(/\s+/g," ");
}
function normalizedActivityName(name:string|null){
  const base=baseActivityName(name).toLowerCase();
  return /^(?:unknown(?: activity)?|activity|customize|matchmade|raid|dungeon|strike|patrol|standard|normal|advanced|expert|master|grandmaster|legend|legendary|ultimate|contest|(?:solo|fireteam|arena|pinnacle|crucible) ops|all pve|all pvp|story|nightfall)$/.test(base)?"":base;
}

// The manifest's activity display name can explicitly distinguish launch
// variants even when Bungie omits the numeric PGCR tier. An unsuffixed
// title is not detected evidence; the explicit lowest-rule policy below is
// kept separate from observed difficulty.
const explicitDifficultySuffix=/(?:\s*[:–—-]\s*|\s*\()(standard|normal|advanced|expert|master|grandmaster|legend|legendary|hero|adept|ultimate|contest|challenging|easy)(?: difficulty| mode)?\)?\s*$/i;
type NamedActivity=ActivityKey & {activity_name:string|null;name_hash:string|null};
function hasNameEvidence(report:NamedActivity){
  return !!report.name_hash&&hash(report.name_hash)&&report.name_hash!=="0"&&
    [report.reference_hash,report.director_hash].includes(report.name_hash)&&!!normalizedActivityName(report.activity_name);
}
function isCustomize(report:NamedActivity){
  return hasNameEvidence(report)&&/(?:\s*[:–—-]\s*|\s*\()customize\)?\s*$/i.test(report.activity_name??"");
}
export function reportedDifficulty(report:NamedActivity):string|null{
  // Names in tracker evidence come from the definition of one of this PGCR's
  // actual hashes. Generic or missing identifiers cannot establish a label.
  if(!hasNameEvidence(report))return null;
  const title=report.activity_name?.trim()??"";
  const match=explicitDifficultySuffix.exec(title);
  if(!match||!normalizedActivityName(title))return null;
  const label=match[1].toLowerCase();
  return label[0].toUpperCase()+label.slice(1);
}
function normalizedDifficulty(value:string){
  return normalizedDifficultyLabel(value);
}
export function difficultyMatches(a:string,b:string,category:string){
  const normalize=(value:string)=>{
    const label=normalizedDifficulty(value);
    // Match the catalogue's existing endgame naming convention. Do not
    // conflate Standard and Normal for unrelated activity categories.
    return (category==="raid"||category==="dungeon")&&label==="normal"?"standard":label;
  };
  return normalize(a)===normalize(b);
}

// The owner's lowest-difficulty policy ranks labels, NOT reward multipliers.
// Equivalent ranks or an unrecognized custom label cannot silently win a tie.
const difficultyRanks:Record<string,number>={
  trivial:0,easy:1,adept:2,normal:3,standard:3,hero:4,advanced:5,challenging:5,
  expert:6,legend:6,legendary:6,master:7,contest:8,grandmaster:9,ultimate:10,
};
const rewardGroupKey=(rule:RuleFields)=>JSON.stringify([rule.rule_name,rule.category,rule.activity_id]);
function groupRulesFor(pair:Candidate[],named:SavedSetting[],groups:Map<string,ConfiguredRule[]>){
  const hashGroups=new Set(pair.map(rewardGroupKey));
  const nameGroups=new Set(named.filter(rule=>rule.name_basis==="activity").map(rewardGroupKey));
  // A unique exact hash pair can resolve a duplicate name, but different
  // hash-vs-name groups are a conflict (never choose arbitrarily).
  const common=[...hashGroups].filter(key=>nameGroups.has(key));
  const keys=common.length?common:[...new Set([...hashGroups,...nameGroups])];
  return {keys,rules:keys.flatMap(key=>groups.get(key)??[])};
}
function rulesForDetectedDifficulty(rules:ConfiguredRule[],label:string,tier:number|null){
  if(difficultyForTier(tier)){
    const compatible=rules.filter(rule=>difficultyMatchesTier(rule.difficulty,tier));
    const exact=compatible.filter(rule=>normalizedDifficultyLabel(rule.difficulty)===label.toLowerCase());
    // Existing Normal rules may stand in for Standard, but a separately
    // configured Standard rule takes priority when the owner saved both.
    return exact.length?exact:compatible;
  }
  return rules.filter(rule=>difficultyMatches(rule.difficulty,label,rule.category));
}
function lowestConfigured(rules:ConfiguredRule[]){
  if(rules.length<=1)return rules;
  const ranks=rules.map(rule=>{const label=normalizedDifficulty(rule.difficulty);return Object.hasOwn(difficultyRanks,label)?difficultyRanks[label]:undefined;});
  if(!ranks.every((rank):rank is number=>rank!==undefined))return rules;
  const low=Math.min(...ranks);
  return rules.filter((_,i)=>ranks[i]===low);
}

// A Customize activity can share its hashes across distinct chosen tiers.
// Match a PGCR's numeric tier to observed assignments in the same activity
// group and mode only for tiers outside the confirmed 6–11 mapping.
async function configuredTiers(db:D1Database,reports:RecentEvidence[]){
  const wanted=[...new Map(reports.filter(r=>r.rule_id===null&&r.tier!==null&&!difficultyForTier(r.tier))
    .map(r=>[JSON.stringify([r.mode,r.tier]),[r.mode,r.tier]])).values()];
  const result=new Map<string,Set<string>>();
  if(!wanted.length)return result;
  const {results}=await db.prepare(`WITH wanted(mode,tier) AS (VALUES ${wanted.map(()=>"(?,?)").join(",")})
    SELECT DISTINCT s.rule_id,s.mode,s.tier FROM wanted w JOIN d2_grouped_reward_signatures s ON s.mode=w.mode AND s.tier=w.tier`)
    .bind(...wanted.flat()).all<{rule_id:string;mode:number;tier:number}>();
  for(const row of results){
    const key=JSON.stringify([row.mode,row.tier]);
    const set=result.get(key)??new Set<string>();set.add(row.rule_id);result.set(key,set);
  }
  return result;
}

async function configuredTrackerRules(db:D1Database):Promise<ConfiguredRule[]>{
  const {results}=await db.prepare(`SELECT r.id AS rule_id,r.name AS rule_name,r.difficulty,r.category,r.activity_id,
    r.multiplier,r.rolls,r.fresh AS requires_fresh,
    (SELECT COUNT(*) FROM d2_grouped_reward_signatures s WHERE s.rule_id=r.id) AS signature_count
    FROM d2_grouped_reward_rules r ORDER BY r.name,r.difficulty,r.id`).all<RuleFields & {signature_count:number}>();
  return results.map(rule=>({...rule,target_name:targetName(rule.category,rule.activity_id)}));
}

function savedSettingsByName(rules:ConfiguredRule[],recent:Pick<RecentEvidence,"rule_id"|"activity_name">[]){
  const wanted=new Set(recent.filter(r=>r.rule_id===null).map(r=>normalizedActivityName(r.activity_name)).filter(Boolean));
  const result=new Map<string,SavedSetting[]>();
  if(!wanted.size)return result;
  for(const rule of rules){
    const activity=normalizedActivityName(rule.rule_name),target=normalizedActivityName(rule.target_name);
    for(const name of new Set([activity,target])){
      if(!wanted.has(name))continue;
      const list=result.get(name)??[];
      list.push({...rule,name_basis:name===activity?"activity":"target"});
      result.set(name,list);
    }
  }
  return result;
}

type TierlessReport=NamedActivity & {membership:string;instance:string;tier:number|null;rule_id:string|null};
type TierlessMatch={
  match_status:"named_difficulty"|"difficulty_unmapped"|"difficulty_ambiguous"|"lowest_difficulty"|"default_ambiguous"|"customize_unknown";
  detected_difficulty:string|null;automatic_preview:ConfiguredRule|null;difficulty_options:ConfiguredRule[];
};
type MappedTierBasis="mapped_tier_pair"|"mapped_tier_manifest";
type MappedTierMatch={
  match_status:"mapped_tier"|"difficulty_unmapped"|"difficulty_ambiguous";
  detected_difficulty:string;automatic_preview:ConfiguredRule|null;difficulty_options:ConfiguredRule[];
  mapped_basis:MappedTierBasis|null;
};
export type RewardMatch=TierlessMatch|MappedTierMatch;
export function mappedTierBasis(match:RewardMatch|null|undefined):MappedTierBasis|null{
  return match?.match_status==="mapped_tier"&&match.automatic_preview?match.mapped_basis:null;
}
const tierlessKey=(r:Pick<TierlessReport,"membership"|"instance">)=>JSON.stringify([r.membership,r.instance]);
const observationName=(name:string)=>name.trim().toLowerCase().replace(/\s+/g," ");
type TierlessBasis="manifest"|"lowest";
export function tierlessBasis(match:RewardMatch|null|undefined):TierlessBasis|null{
  return match?.automatic_preview?(match.match_status==="named_difficulty"?"manifest":match.match_status==="lowest_difficulty"?"lowest":null):null;
}

// The same resolver drives both the owner preview and the dry-run ledger.
// Name evidence must come from an actual PGCR hash. A name of a Discordiny
// reward target alone, related hashes, and arbitrary manual links are not
// sufficient. Customize without a named difficulty never receives a default.
function resolveTierless(report:TierlessReport,pair:Candidate[],named:SavedSetting[],groups:Map<string,ConfiguredRule[]>):TierlessMatch|null{
  if(report.tier!==null||!hasNameEvidence(report))return null;
  const detected=reportedDifficulty(report);
  const activity=groupRulesFor(pair,named,groups);
  if(detected){
    // For Manifest-only reports preserve the conservative identity check:
    // disagreement or multiple independent groups require review even when
    // only one has a saved difficulty with this label.
    const keys=new Set([...pair,...named.filter(r=>r.name_basis==="activity")].map(rewardGroupKey));
    const options=rulesForDetectedDifficulty([...keys].flatMap(k=>groups.get(k)??[]),detected,null);
    const automatic_preview=keys.size===1&&options.length===1?options[0]:null;
    return {match_status:automatic_preview?"named_difficulty":keys.size>1||options.length>1?"difficulty_ambiguous":"difficulty_unmapped",
      detected_difficulty:detected,automatic_preview,difficulty_options:options};
  }
  if(isCustomize(report))return {match_status:"customize_unknown",detected_difficulty:null,automatic_preview:null,difficulty_options:[]};
  if(!activity.keys.length)return null;
  const options=activity.keys.length===1?lowestConfigured(activity.rules):activity.rules;
  const automatic_preview=activity.keys.length===1&&options.length===1?options[0]:null;
  return {match_status:automatic_preview?"lowest_difficulty":"default_ambiguous",detected_difficulty:null,automatic_preview,difficulty_options:options};
}

// The owner-confirmed 6–11 PGCR tiers are authoritative. Resolve the saved
// activity group independently of difficulty, then select its existing rule.
// Related hashes and reward-target aliases alone cannot identify a group.
function resolveMappedTier(report:TierlessReport,pair:Candidate[],named:SavedSetting[],groups:Map<string,ConfiguredRule[]>):MappedTierMatch|null{
  const detected=difficultyForTier(report.tier);
  if(!detected||report.rule_id!==null)return null;
  if(!validSignature(report))return {match_status:"difficulty_unmapped",detected_difficulty:detected,automatic_preview:null,difficulty_options:[],mapped_basis:null};
  const activity=groupRulesFor(pair,hasNameEvidence(report)?named:[],groups);
  const options=rulesForDetectedDifficulty(activity.rules,detected,report.tier);
  const automatic_preview=activity.keys.length===1&&options.length===1?options[0]:null;
  const pairGroups=new Set(pair.map(rewardGroupKey));
  // Name-based matches (including names resolving a shared hash pair) must
  // be revalidated against Bungie's actual activity definition before credit.
  const mapped_basis=automatic_preview
    ?pairGroups.size===1&&pairGroups.has(rewardGroupKey(automatic_preview))?"mapped_tier_pair":"mapped_tier_manifest"
    :null;
  return {match_status:automatic_preview?"mapped_tier":activity.keys.length>1||options.length>1?"difficulty_ambiguous":"difficulty_unmapped",
    detected_difficulty:detected,automatic_preview,difficulty_options:options,mapped_basis};
}

export async function resolveRewardMatches(db:D1Database,reports:TierlessReport[]){
  const matches=new Map<string,RewardMatch|null>();
  const wanted=reports.filter(r=>r.tier===null?hasNameEvidence(r):r.rule_id===null&&!!difficultyForTier(r.tier));
  if(!wanted.length)return matches;
  const [possible,rules]=await Promise.all([candidateRules(db,wanted),configuredTrackerRules(db)]);
  const settings=savedSettingsByName(rules,wanted),groups=new Map<string,ConfiguredRule[]>();
  for(const rule of rules){const key=rewardGroupKey(rule),list=groups.get(key)??[];list.push(rule);groups.set(key,list);}
  for(const r of wanted){
    const pair=[...(possible.get(activityKey(r))?.pair.values()??[])],named=settings.get(normalizedActivityName(r.activity_name))??[];
    matches.set(tierlessKey(r),resolveMappedTier(r,pair,named,groups)??resolveTierless(r,pair,named,groups));
  }
  return matches;
}
export function rewardMatchFor(matches:Map<string,RewardMatch|null>,report:Pick<TierlessReport,"membership"|"instance">){
  return matches.get(tierlessKey(report))??null;
}
export async function recordTierlessObservation(db:D1Database,report:TierlessReport,match:RewardMatch){
  const basis=tierlessBasis(match),rule=match.automatic_preview;
  if(!basis||!rule||report.tier!==null||!hasNameEvidence(report))throw Error("Invalid tierless observation");
  await db.prepare(`INSERT OR IGNORE INTO d2_grouped_reward_tierless_observations
    (reference_hash,director_hash,mode,name_hash,activity_name,basis,rule_id,difficulty,source_instance,source_membership,observed_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).bind(report.reference_hash,report.director_hash,report.mode,report.name_hash,observationName(report.activity_name!),basis,
      rule.rule_id,rule.difficulty,report.instance,report.membership,new Date().toISOString()).run();
}
type TierlessObservationKey=ActivityKey & {name_hash:string;activity_name:string;basis:TierlessBasis;rule_id:string;difficulty:string};
const tierlessObservationKey=(r:TierlessObservationKey)=>JSON.stringify([r.reference_hash,r.director_hash,r.mode,r.name_hash,r.activity_name,r.basis,r.rule_id,r.difficulty]);
async function registeredTierless(db:D1Database,reports:RecentEvidence[]){
  const wanted=[...new Map(reports.filter(r=>r.tier===null&&hasNameEvidence(r)).map(r=>[activityKey(r),[r.reference_hash,r.director_hash,r.mode]])).values()];
  if(!wanted.length)return new Set<string>();
  const rows=await db.prepare(`WITH wanted(ref,dir,mode) AS (VALUES ${wanted.map(()=>"(?,?,?)").join(",")})
    SELECT o.reference_hash,o.director_hash,o.mode,o.name_hash,o.activity_name,o.basis,o.rule_id,o.difficulty
    FROM wanted w JOIN d2_grouped_reward_tierless_observations o ON o.reference_hash=w.ref AND o.director_hash=w.dir AND o.mode=w.mode`)
    .bind(...wanted.flat()).all<TierlessObservationKey>();
  return new Set(rows.results.map(tierlessObservationKey));
}

// Owner chooses a saved difficulty for simulation only. The client supplies
// the stored PGCR key, not arbitrary hashes; a known tier is never overridden.
export async function updateTrackerPreviewLink(env:TrackerEnv,body:unknown){
  if(env.DISCORDINY_ENV!=="beta")return {status:403,error:"Beta only"} as const;
  if(!record(body)||!member(body.membership)||!id(body.instance)||
    typeof body.ruleId!=="string"||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(body.ruleId)||
    (body.action!=="link"&&body.action!=="unlink"))return {status:400,error:"Invalid preview link request"} as const;
  const db=env.DB;
  await ensureTrackerTables(db);await ensureRules(db);
  const evidence=await db.prepare(`SELECT reference_hash,director_hash,mode,tier,activity_name,name_hash FROM d2_external_tracker_evidence
    WHERE membership=? AND instance=?`).bind(body.membership,body.instance).first<ActivityKey & {tier:number|null;activity_name:string|null;name_hash:string|null}>();
  if(!evidence)return {status:404,error:"PGCR evidence not found"} as const;
  if(evidence.tier!==null||!hash(evidence.reference_hash)||!hash(evidence.director_hash)||
    (!/^[1-9]\d*$/.test(evidence.reference_hash)&&!/^[1-9]\d*$/.test(evidence.director_hash)))
    return {status:409,error:"Only reports with a missing tier and usable activity identifiers can use a preview link."} as const;
  if(body.action==="link"&&(reportedDifficulty(evidence)||isCustomize(evidence)))return {status:409,error:"This activity states its difficulty or uses Customize. Review the actual difficulty evidence instead."} as const;
  const key=[evidence.reference_hash,evidence.director_hash,evidence.mode];
  if(body.action==="link"){
    // Use SELECT from the rule table so a concurrent deletion cannot create
    // an orphan. Never silently replace a different owner's chosen rule.
    await db.prepare(`INSERT INTO d2_external_tracker_preview_links(reference_hash,director_hash,mode,rule_id,source_instance,updated_at)
      SELECT ?,?,?,id,?,? FROM d2_grouped_reward_rules WHERE id=?
      ON CONFLICT(reference_hash,director_hash,mode) DO NOTHING`)
      .bind(...key,body.instance,new Date().toISOString(),body.ruleId).run();
  }else{
    await db.prepare("DELETE FROM d2_external_tracker_preview_links WHERE reference_hash=? AND director_hash=? AND mode=? AND rule_id=?")
      .bind(...key,body.ruleId).run();
  }
  const link=await db.prepare("SELECT rule_id FROM d2_external_tracker_preview_links WHERE reference_hash=? AND director_hash=? AND mode=?")
    .bind(...key).first<{rule_id:string}>();
  if(body.action==="link"&&link?.rule_id!==body.ruleId)
    return {status:409,error:link?"A different preview rule is already linked. Refresh, remove the old preview link, then choose again.":"Saved reward rule not found."} as const;
  if(body.action==="unlink"&&link)return {status:409,error:"A different preview link exists. Refresh and review it."} as const;
  return {status:200,payoutsEnabled:false} as const;
}

// Assign the exact numeric tier actually received from the machine tracker.
// The owner confirms the human-friendly difficulty label; no universal
// mapping from tier 9 (or any other index) to Master is inferred.
export async function assignTrackerSignature(env:TrackerEnv,body:unknown){
  if(env.DISCORDINY_ENV!=="beta")return {status:403,error:"Beta only"} as const;
  if(!record(body)||!member(body.membership)||!id(body.instance)||
    typeof body.ruleId!=="string"||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(body.ruleId))
    return {status:400,error:"Invalid signature assignment"} as const;
  const db=env.DB;
  await ensureTrackerTables(db);await ensureRules(db);
  const evidence=await db.prepare(`SELECT reference_hash,director_hash,mode,tier,activity_name,name_hash
    FROM d2_external_tracker_evidence WHERE membership=? AND instance=?`)
    .bind(body.membership,body.instance).first<NamedActivity & {tier:number|null}>();
  if(!evidence)return {status:404,error:"PGCR evidence not found"} as const;
  if(evidence.tier===null){
    const report={...evidence,membership:body.membership,instance:body.instance,rule_id:null};
    const match=rewardMatchFor(await resolveRewardMatches(db,[report]),report);
    if(!match||!tierlessBasis(match)||match.automatic_preview?.rule_id!==body.ruleId)
      return {status:409,error:"Tierless registration requires a unique matching named or default difficulty. Review the saved activity."} as const;
    await recordTierlessObservation(db,report,match);
    return {status:200,payoutsEnabled:false} as const;
  }
  if(!validSignature(evidence))return {status:409,error:"A usable PGCR signature with an actual numeric tier is required."} as const;
  const rule=await db.prepare(`SELECT id AS rule_id,name AS rule_name,difficulty,category,activity_id,multiplier,rolls,fresh AS requires_fresh
    FROM d2_grouped_reward_rules WHERE id=?`).bind(body.ruleId).first<RuleFields>();
  if(!rule)return {status:404,error:"Saved difficulty rule not found. Configure the activity first."} as const;
  const tierLabel=difficultyForTier(evidence.tier),label=tierLabel??reportedDifficulty(evidence),key=[evidence.reference_hash,evidence.director_hash,evidence.mode,evidence.tier];
  const parent=normalizedActivityName(rule.rule_name);
  const sameName=hasNameEvidence(evidence)&&parent===normalizedActivityName(evidence.activity_name);
  const linkedGroup=await db.prepare(`SELECT 1 AS found FROM d2_grouped_reward_signatures s JOIN d2_grouped_reward_rules r ON r.id=s.rule_id
    WHERE s.reference_hash=? AND s.director_hash=? AND s.mode=? AND r.name=? AND r.category=? AND r.activity_id IS ? LIMIT 1`)
    .bind(...key.slice(0,3),rule.rule_name,rule.category,rule.activity_id).first();
  if(!sameName&&!linkedGroup)return {status:409,error:"Choose a saved difficulty belonging to this Bungie activity."} as const;
  if(label&&!(tierLabel?difficultyMatchesTier(rule.difficulty,evidence.tier):difficultyMatches(rule.difficulty,label,rule.category)))
    return {status:409,error:"The selected difficulty conflicts with the detected PGCR difficulty."} as const;

  // D1 executes the assignment and its provenance atomically. Preserve
  // existing assignments; an owner may move a conflicting signature in the
  // normal activity editor, not silently overwrite it here.
  const now=new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO d2_grouped_reward_signatures(reference_hash,director_hash,mode,tier,rule_id)
      SELECT ?,?,?,?,r.id FROM d2_grouped_reward_rules r WHERE r.id=? AND r.name=? AND r.category=? AND r.activity_id IS ? AND r.difficulty=?
      AND (SELECT COUNT(*) FROM d2_grouped_reward_signatures s JOIN d2_grouped_reward_rules g ON g.id=s.rule_id
        WHERE g.name=r.name AND g.category=r.category AND g.activity_id IS r.activity_id)<60
      ON CONFLICT(reference_hash,director_hash,mode,tier) DO NOTHING`)
      .bind(...key,rule.rule_id,rule.rule_name,rule.category,rule.activity_id,rule.difficulty),
    db.prepare(`INSERT INTO d2_grouped_reward_tracker_observations(reference_hash,director_hash,mode,tier,source_instance,source_membership,observed_at)
      SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM d2_grouped_reward_signatures WHERE reference_hash=? AND director_hash=? AND mode=? AND tier=? AND rule_id=?)
      ON CONFLICT(reference_hash,director_hash,mode,tier) DO NOTHING`)
      .bind(...key,body.instance,body.membership,now,...key,rule.rule_id),
  ]);
  const saved=await db.prepare("SELECT rule_id FROM d2_grouped_reward_signatures WHERE reference_hash=? AND director_hash=? AND mode=? AND tier=?")
    .bind(...key).first<{rule_id:string}>();
  if(saved?.rule_id!==rule.rule_id)return {status:409,error:saved?"This signature is already assigned to another difficulty. Review the saved activity.":"The activity changed or has reached the 60-signature limit. Refresh and review it."} as const;
  return {status:200,payoutsEnabled:false} as const;
}

export async function trackerStatus(env:TrackerEnv,instance?:string){
  await ensureTrackerTables(env.DB);
  await ensureRules(env.DB);
  const accounts=await env.DB.prepare("SELECT membership,eligible_from,attempted,synced,characters,error FROM d2_external_tracker_accounts ORDER BY attempted DESC LIMIT 100").all();
  // Sort by actual activity time so newly played reports stay visible during
  // a historical backfill. Owner can inspect any indexed PGCR by its ID.
  const recentQuery=env.DB.prepare(`SELECT e.membership,e.instance,e.period,e.activity_name,e.name_hash,e.mode,e.tier,e.completed,e.fresh,e.received_at,
    e.reference_hash,e.director_hash,(e.period<e.eligible_from) AS historical,p.rule_id AS preview_rule_id,CASE WHEN o.source_instance IS NOT NULL AND r.id IS NOT NULL THEN 1 ELSE 0 END AS owner_observed,
    r.id AS rule_id,r.name AS rule_name,r.difficulty,r.category,r.activity_id,r.multiplier,r.rolls,r.fresh AS requires_fresh,
    CASE WHEN e.period<e.eligible_from THEN 'history_only'
      WHEN e.completed<>1 THEN 'incomplete'
      WHEN e.tier IS NULL THEN 'unknown_difficulty'
      WHEN r.id IS NULL THEN 'unmapped'
      WHEN r.fresh=1 AND e.fresh IS NULL THEN 'fresh_unknown'
      WHEN r.fresh=1 AND e.fresh<>1 THEN 'checkpoint'
      ELSE 'eligible_preview' END AS review
    FROM d2_external_tracker_evidence e
    LEFT JOIN d2_grouped_reward_signatures s ON s.reference_hash=e.reference_hash AND s.director_hash=e.director_hash AND s.mode=e.mode AND s.tier=e.tier
    LEFT JOIN d2_grouped_reward_rules r ON r.id=s.rule_id
    LEFT JOIN d2_grouped_reward_tracker_observations o ON o.reference_hash=e.reference_hash AND o.director_hash=e.director_hash AND o.mode=e.mode AND o.tier=e.tier
    LEFT JOIN d2_external_tracker_preview_links p ON e.tier IS NULL AND p.reference_hash=e.reference_hash AND p.director_hash=e.director_hash AND p.mode=e.mode
    ${instance?"WHERE e.instance=?":""}
    ORDER BY e.period DESC,e.received_at DESC,e.instance DESC LIMIT 30`);
  const recent=await (instance?recentQuery.bind(instance):recentQuery).all<RecentEvidence>();
  const [possible,configuredRules,observedTiers,tierlessRegistered]=await Promise.all([candidateRules(env.DB,recent.results),configuredTrackerRules(env.DB),configuredTiers(env.DB,recent.results),registeredTierless(env.DB,recent.results)]);
  const settings=savedSettingsByName(configuredRules,recent.results);
  const byRule=new Map(configuredRules.map(rule=>[rule.rule_id,rule]));
  const groups=new Map<string,ConfiguredRule[]>();
  for(const rule of configuredRules){
    const key=rewardGroupKey(rule),list=groups.get(key)??[];list.push(rule);groups.set(key,list);
  }
  const matchedEvidence=recent.results.map(r=>{
    const group=possible.get(activityKey(r));
    const exact=r.rule_id!==null;
    const pair=!exact?[...(group?.pair.values()??[])]:[];
    const related=!exact&&!pair.length?[...(group?.related.values()??[])]:[];
    const tierLabel=difficultyForTier(r.tier);
    const detected_difficulty=tierLabel??reportedDifficulty(r);
    const named=exact?[]:(settings.get(normalizedActivityName(r.activity_name))??[]);
    const priorManual=r.preview_rule_id?byRule.get(r.preview_rule_id)??null:null;
    const tierless=resolveTierless(r,pair,named,groups);
    if(tierless){
      const basis=tierlessBasis(tierless);
      const registered=!!basis&&!!tierless.automatic_preview&&tierlessRegistered.has(tierlessObservationKey({
        ...r,name_hash:r.name_hash!,activity_name:observationName(r.activity_name!),basis,rule_id:tierless.automatic_preview.rule_id,difficulty:tierless.automatic_preview.difficulty}));
      return {...r,...tierless,tierless_basis:basis,tierless_registered:registered,
        manual_preview:null,ignored_manual_preview:priorManual,candidates:[],saved_settings:[],target_name:targetName(r.category,r.activity_id)};
    }
    if(exact&&detected_difficulty&&r.difficulty&&r.category&&!(tierLabel?difficultyMatchesTier(r.difficulty,r.tier):difficultyMatches(r.difficulty,detected_difficulty,r.category))){
      return {...r,match_status:"difficulty_conflict",review:r.review==="eligible_preview"?"difficulty_conflict":r.review,
        detected_difficulty,automatic_preview:null,difficulty_options:[],manual_preview:null,ignored_manual_preview:null,
        candidates:[],saved_settings:[],target_name:targetName(r.category,r.activity_id)};
    }


    const mapped=resolveMappedTier(r,pair,named,groups);
    if(mapped){
      const rule=mapped.automatic_preview;
      const review=rule&&r.review==="unmapped"
        ?rule.requires_fresh===1&&r.fresh!==1?(r.fresh===null?"fresh_unknown":"checkpoint"):"eligible_preview"
        :r.review;
      return {...r,...mapped,review,manual_preview:null,ignored_manual_preview:priorManual,candidates:[],saved_settings:[],
        target_name:rule?.target_name??targetName(r.category,r.activity_id)};
    }

    // Exact known-tier signature wins. Otherwise, a difficulty explicitly
    // named by a PGCR's manifest definition narrows the preview to the
    // owner's corresponding difficulty. Require the exact hash pair or the
    // same Bungie parent activity name; a target-only name is not enough.
    // These are preview matches, not new verified payout signatures.
    if(!exact&&detected_difficulty){
      // Preserve the conservative Manifest-only candidate matching behavior.
      const sourceRules=[...new Map([
        ...pair.map(c=>byRule.get(c.rule_id)).filter((rule):rule is ConfiguredRule=>!!rule),
        ...named.filter(rule=>rule.name_basis==="activity"),
      ].map(rule=>[rule.rule_id,rule])).values()];
      const difficultyMatchesList=rulesForDetectedDifficulty(sourceRules,detected_difficulty,r.tier);
      const automatic_preview=difficultyMatchesList.length===1?difficultyMatchesList[0]:null;
      // Do not display a prior tier-less manual mapping or unrelated
      // difficulty once the actual activity definition states a label.
      return {...r,match_status:automatic_preview?"named_difficulty":difficultyMatchesList.length?"difficulty_ambiguous":"difficulty_unmapped",
        detected_difficulty,automatic_preview,difficulty_options:difficultyMatchesList,
        manual_preview:null,ignored_manual_preview:priorManual,candidates:[],saved_settings:[],
        target_name:targetName(r.category,r.activity_id)};
    }

    // Lower-priority policy for activities without a named difficulty.
    // Prefer a reported numeric tier when present, and never default a
    // Customize variant. Otherwise use the lowest saved difficulty across
    // the entire identified activity group, even if it is still a draft.
    if(!exact&&!detected_difficulty&&hasNameEvidence(r)){
      const custom=isCustomize(r);
      const activityGroup=groupRulesFor(pair,named,groups);
      const tierRules=r.tier!==null?observedTiers.get(JSON.stringify([r.mode,r.tier])):undefined;
      const options=r.tier!==null?activityGroup.rules.filter(rule=>tierRules?.has(rule.rule_id)):
        custom?[]:activityGroup.keys.length===1?lowestConfigured(activityGroup.rules):activityGroup.rules;
      // Matching a real tier can resolve a duplicate group only if there is
      // exactly one observed assigned rule. Unsuffixed defaults require a
      // single activity group and a unique lowest difficulty.
      const automatic_preview=options.length===1&&(r.tier!==null||activityGroup.keys.length===1)?options[0]:null;
      if(custom||activityGroup.keys.length){
        const match_status=r.tier!==null
          ?automatic_preview?"group_tier":options.length?"group_tier_ambiguous":"group_tier_unmapped"
          :custom?"customize_unknown":automatic_preview?"lowest_difficulty":"default_ambiguous";
        return {...r,match_status,detected_difficulty,automatic_preview,difficulty_options:options,
          manual_preview:null,ignored_manual_preview:priorManual,candidates:[],saved_settings:[],
          target_name:targetName(r.category,r.activity_id)};
      }
    }

    const match_status=exact?"exact":pair.length&&r.tier!==null?"tier_mismatch":pair.length===1?"possible":pair.length>1?"ambiguous":related.length?"related":"unmapped";
    const candidates=pair.length?pair:related;
    const candidateIds=new Set(candidates.map(c=>c.rule_id));
    const saved_settings=named.filter(rule=>!candidateIds.has(rule.rule_id));
    return {...r,match_status,candidates,saved_settings,detected_difficulty,automatic_preview:null,difficulty_options:[],
      manual_preview:priorManual,ignored_manual_preview:null,target_name:targetName(r.category,r.activity_id)};
  });
  const evidence=matchedEvidence.map(r=>{
    const usable=validSignature(r),can_assign=usable&&r.rule_id===null;
    const named=can_assign&&hasNameEvidence(r)?(settings.get(normalizedActivityName(r.activity_name))??[]):[];
    const pair=can_assign?[...(possible.get(activityKey(r))?.pair.values()??[])]:[];
    const activity=groupRulesFor(pair,named,groups);
    const assignment_options=can_assign&&(!difficultyForTier(r.tier)||activity.keys.length===1)?(r.detected_difficulty?rulesForDetectedDifficulty(activity.rules,r.detected_difficulty,r.tier):activity.rules):[];
    return {...r,can_assign,assignment_options,difficulty_source:difficultyForTier(r.tier)?"tier":r.detected_difficulty?"manifest":null,activity_group_name:hasNameEvidence(r)?baseActivityName(r.activity_name):null};
  });
  return {configured:!!env.DESTINY_TRACKER_TOKEN&&env.DESTINY_TRACKER_TOKEN.length>=32,
    externalOnly:env.DESTINY_TRACKER_EXTERNAL==="1",payoutsEnabled:false,health:await readTrackerContact(env.DB).catch(()=>({lastContact:null})),previewLinksEnabled:true,signatureAssignmentEnabled:true,previewRules:configuredRules,accounts:accounts.results,recent:evidence};
}
