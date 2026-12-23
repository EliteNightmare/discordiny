import {PATROL_MODE,patrolCycles} from "../../shared/patrol-exploration.ts";
import {VAULT_CATEGORIES} from "../../shared/vault-categories.ts";
import {eligibleTrackerAccounts,ensureTrackerTables} from "./external-tracker.ts";
import {currentUserId,type SimulationEnv} from "./tracker-simulation.ts";
import {fetchTrackerPgcr,PAYOUT_CUTOFF} from "./tracker-payouts.ts";

type PatrolEnv=SimulationEnv&{BUNGIE_API_KEY?:string};
type PatrolEvidence={membership:string;instance:string;character:string;version:string;period:string;reference_hash:string;director_hash:string;mode:number;activity_name:string|null;completed:number};
type LinkedPatrol=PatrolEvidence&{destination:string;link_revision:string};
const destinations=VAULT_CATEGORIES.find(c=>c.slug==="destinations")?.activities??[];
const instanceId=(v:unknown):v is string=>typeof v==="string"&&/^[1-9]\d{0,19}$/.test(v);
const membershipId=(v:unknown):v is string=>typeof v==="string"&&/^[1-9]\d?:[1-9]\d{0,19}$/.test(v);
const hash=(v:unknown)=>typeof v==="number"&&Number.isInteger(v)&&v>=0&&v<=4294967295?String(v):"";
const object=(v:unknown):Record<string,unknown>=>v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:{};
const validPair=(e:PatrolEvidence)=>e.mode===PATROL_MODE&&[e.reference_hash,e.director_hash].some(h=>/^[1-9]\d{0,9}$/.test(h));
const missingTable=(e:unknown)=>String(e).includes("no such table");
const initialized=new WeakSet<D1Database>();

// No tracker-side duration field is trusted. The actual participant's time is
// used (not the whole activity duration), and completion/tier are irrelevant.
export function verifiedPatrolSeconds(report:unknown,e:PatrolEvidence):number|null{
  const p=object(report),d=object(p.activityDetails),period=typeof p.period==="string"?Date.parse(p.period):NaN;
  if(!validPair(e)||e.period<PAYOUT_CUTOFF||String(d.instanceId)!==e.instance||d.mode!==PATROL_MODE||
     !Number.isFinite(period)||new Date(period).toISOString()!==e.period||
     hash(d.referenceId)!==e.reference_hash||hash(d.directorActivityHash)!==e.director_hash)return null;
  const entries=Array.isArray(p.entries)?p.entries:[];
  const matched=entries.filter(raw=>{
    const row=object(raw),info=object(object(row.player).destinyUserInfo);
    return typeof info.membershipId==="string"&&`${info.membershipType}:${info.membershipId}`===e.membership&&String(row.characterId)===e.character;
  });
  if(matched.length!==1)return null;
  const played=object(object(object(object(matched[0]).values).timePlayedSeconds).basic).value;
  return typeof played==="number"&&Number.isSafeInteger(played)&&played>=0?played:null;
}

export async function ensurePatrolTables(db:D1Database){
  if(initialized.has(db))return;
  await ensureTrackerTables(db);
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS d2_patrol_destination_links(
      reference_hash TEXT NOT NULL,director_hash TEXT NOT NULL,destination TEXT NOT NULL,
      activity_name TEXT,source_instance TEXT NOT NULL,revision TEXT NOT NULL,updated_at TEXT NOT NULL,
      PRIMARY KEY(reference_hash,director_hash)) WITHOUT ROWID`),
    db.prepare(`CREATE TABLE IF NOT EXISTS d2_patrol_pending(
      membership TEXT NOT NULL,instance TEXT NOT NULL,reference_hash TEXT NOT NULL,director_hash TEXT NOT NULL,
      available_at TEXT NOT NULL DEFAULT '',reason TEXT,PRIMARY KEY(membership,instance)) WITHOUT ROWID`),
    db.prepare("CREATE INDEX IF NOT EXISTS d2_patrol_pending_due ON d2_patrol_pending(available_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS d2_patrol_pending_instance ON d2_patrol_pending(instance)"),
    db.prepare("CREATE INDEX IF NOT EXISTS d2_patrol_pending_link ON d2_patrol_pending(reference_hash,director_hash)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS d2_patrol_credits(
      membership TEXT NOT NULL,instance TEXT NOT NULL,user_id INTEGER NOT NULL,destination TEXT NOT NULL,
      seconds INTEGER NOT NULL,cycles INTEGER NOT NULL,period TEXT NOT NULL,verified_at TEXT NOT NULL,credit_id TEXT NOT NULL UNIQUE,
      PRIMARY KEY(membership,instance),UNIQUE(user_id,instance)) WITHOUT ROWID`),
    db.prepare(`CREATE TABLE IF NOT EXISTS d2_patrol_credit_totals(
      user_id INTEGER NOT NULL,destination TEXT NOT NULL,seconds INTEGER NOT NULL,cycles INTEGER NOT NULL,reports INTEGER NOT NULL,
      PRIMARY KEY(user_id,destination)) WITHOUT ROWID`),
    db.prepare("CREATE INDEX IF NOT EXISTS d2_patrol_recent ON d2_external_tracker_evidence(period DESC,received_at DESC,instance DESC) WHERE mode=6"),
    // The trigger only fires on new matching patrols; ordinary activities
    // are not scanned, touched, or reconfigured. Incomplete patrols qualify.
    db.prepare(`CREATE TRIGGER IF NOT EXISTS d2_patrol_receive AFTER INSERT ON d2_external_tracker_evidence
      WHEN NEW.mode=6 AND NEW.period>='${PAYOUT_CUTOFF}'
      BEGIN INSERT OR IGNORE INTO d2_patrol_pending(membership,instance,reference_hash,director_hash)
      SELECT NEW.membership,NEW.instance,NEW.reference_hash,NEW.director_hash FROM d2_patrol_destination_links l
      WHERE l.reference_hash=NEW.reference_hash AND l.director_hash=NEW.director_hash
      AND NOT EXISTS(SELECT 1 FROM d2_patrol_credits c WHERE c.membership=NEW.membership AND c.instance=NEW.instance); END`),
  ]);
  initialized.add(db);
}

// Owner-only link creation from stored evidence, not supplied hashes. A pair
// covers every patrol tier; no ordinary grouped reward rules are changed.
export async function savePatrolLink(env:PatrolEnv,body:unknown){
  if(env.DISCORDINY_ENV!=="beta")return {error:"Beta only"};
  const b=object(body);
  if(!instanceId(b.instance)||!membershipId(b.membership)||(b.action!=="link"&&b.action!=="unlink"))return {error:"Invalid patrol link"};
  if(b.action==="link"&&!destinations.some(d=>d.weaponSource===b.destination))return {error:"Choose an active exploration destination"};
  const db=env.DB;await ensurePatrolTables(db);
  const e=await db.prepare("SELECT * FROM d2_external_tracker_evidence WHERE membership=? AND instance=?").bind(b.membership,b.instance).first<PatrolEvidence>();
  if(!e||!validPair(e))return {error:"Only stored Patrol PGCRs (mode 6) can be linked"};
  const key=[e.reference_hash,e.director_hash];
  if(b.action==="unlink"){
    await db.batch([
      db.prepare("DELETE FROM d2_patrol_destination_links WHERE reference_hash=? AND director_hash=?").bind(...key),
      db.prepare("DELETE FROM d2_patrol_pending WHERE reference_hash=? AND director_hash=?").bind(...key),
    ]);
    return {ok:true};
  }
  const now=new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO d2_patrol_destination_links(reference_hash,director_hash,destination,activity_name,source_instance,revision,updated_at)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(reference_hash,director_hash) DO UPDATE SET destination=excluded.destination,activity_name=excluded.activity_name,
      source_instance=excluded.source_instance,revision=excluded.revision,updated_at=excluded.updated_at`)
      .bind(...key,b.destination,e.activity_name,e.instance,crypto.randomUUID(),now),
    // Indexed exact-pair backfill, from midnight Dec 18 Brussels. Previously
    // credited members/instances never get another credit on edits or retries.
    db.prepare(`INSERT OR IGNORE INTO d2_patrol_pending(membership,instance,reference_hash,director_hash)
      SELECT e.membership,e.instance,e.reference_hash,e.director_hash FROM d2_external_tracker_evidence e
      JOIN d2_external_tracker_accounts a ON a.membership=e.membership AND a.version=e.version
      WHERE e.reference_hash=? AND e.director_hash=? AND e.mode=6 AND e.period>=?
      AND NOT EXISTS(SELECT 1 FROM d2_patrol_credits c WHERE c.membership=e.membership AND c.instance=e.instance)`).bind(...key,PAYOUT_CUTOFF),
    db.prepare("UPDATE d2_patrol_pending SET available_at='',reason=NULL WHERE reference_hash=? AND director_hash=?").bind(...key),
  ]);
  return {ok:true};
}
export async function readPatrolStatus(env:PatrolEnv,instance?:string){
  const db=env.DB;await ensurePatrolTables(db);
  const [rows,links]=await Promise.all([
    db.prepare(`SELECT e.membership,e.instance,e.period,e.activity_name,e.reference_hash,e.director_hash,e.completed,
      l.destination,c.destination AS credited_destination,c.seconds,c.cycles,q.reason,q.available_at
      FROM d2_external_tracker_evidence e
      LEFT JOIN d2_patrol_destination_links l ON l.reference_hash=e.reference_hash AND l.director_hash=e.director_hash
      LEFT JOIN d2_patrol_credits c ON c.membership=e.membership AND c.instance=e.instance
      LEFT JOIN d2_patrol_pending q ON q.membership=e.membership AND q.instance=e.instance
      WHERE e.mode=6 ${instance?"AND e.instance=?":""} ORDER BY e.period DESC,e.received_at DESC,e.instance DESC LIMIT 40`)
      .bind(...(instance?[instance]:[])).all(),
    db.prepare("SELECT reference_hash,director_hash,destination,activity_name,source_instance,updated_at FROM d2_patrol_destination_links ORDER BY updated_at DESC LIMIT 100").all(),
  ]);
  return {cutoff:PAYOUT_CUTOFF,destinations:destinations.map(d=>({source:d.weaponSource,name:d.name})),reports:rows.results,links:links.results,verificationConfigured:!!env.BUNGIE_API_KEY};
}

async function creditPatrol(db:D1Database,r:LinkedPatrol,user:number,seconds:number){
  const id=crypto.randomUUID(),cycles=patrolCycles(seconds),now=new Date().toISOString();
  const guard="EXISTS(SELECT 1 FROM d2_patrol_credits WHERE credit_id=?)";
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO d2_patrol_credits(membership,instance,user_id,destination,seconds,cycles,period,verified_at,credit_id)
      SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM d2_patrol_destination_links
        WHERE reference_hash=? AND director_hash=? AND revision=? AND destination=?)
      AND EXISTS(SELECT 1 FROM d2_external_tracker_accounts WHERE membership=? AND version=?)
      AND EXISTS(SELECT 1 FROM player_profiles WHERE user_id=?)`)
      .bind(r.membership,r.instance,user,r.destination,seconds,cycles,r.period,now,id,r.reference_hash,r.director_hash,r.link_revision,r.destination,r.membership,r.version,user),
    db.prepare(`INSERT INTO d2_patrol_credit_totals(user_id,destination,seconds,cycles,reports)
      SELECT ?,?,?,?,1 WHERE ${guard} ON CONFLICT(user_id,destination) DO UPDATE SET
      seconds=seconds+excluded.seconds,cycles=cycles+excluded.cycles,reports=reports+1`).bind(user,r.destination,seconds,cycles,id),
    db.prepare("DELETE FROM d2_patrol_pending WHERE membership=? AND instance=? AND EXISTS(SELECT 1 FROM d2_patrol_credits WHERE user_id=? AND instance=?)")
      .bind(r.membership,r.instance,user,r.instance),
  ]);
  return !!await db.prepare("SELECT 1 FROM d2_patrol_credits WHERE credit_id=?").bind(id).first();
}
async function defer(db:D1Database,r:PatrolEvidence,reason:string){
  await db.prepare("UPDATE d2_patrol_pending SET reason=?,available_at=? WHERE membership=? AND instance=?")
    .bind(reason,new Date(Date.now()+15*60*1000).toISOString(),r.membership,r.instance).run();
}

export async function processPatrolCredits(env:PatrolEnv,instance?:string,limit=2){
  if(env.DISCORDINY_ENV!=="beta"||!env.BUNGIE_API_KEY||!env.ACCESS_DB)return {processed:0,credited:0};
  const db=env.DB;
  // No recurring full evidence scan or schema installation: the owner link
  // tool initializes the indexed queue, and future ingestion fills it.
  let rows:LinkedPatrol[];
  try{rows=(await db.prepare(`SELECT e.*,l.destination,l.revision AS link_revision FROM d2_patrol_pending q INDEXED BY ${instance?"d2_patrol_pending_instance":"d2_patrol_pending_due"}
    CROSS JOIN d2_external_tracker_evidence e ON e.membership=q.membership AND e.instance=q.instance
    JOIN d2_patrol_destination_links l ON l.reference_hash=q.reference_hash AND l.director_hash=q.director_hash
    WHERE e.mode=6 AND e.reference_hash=q.reference_hash AND e.director_hash=q.director_hash AND e.period>=? AND ${instance?"q.instance=?":"q.available_at<=?"}
    ORDER BY q.available_at LIMIT ?`).bind(PAYOUT_CUTOFF,instance??new Date().toISOString(),Math.max(1,Math.min(5,limit))).all<LinkedPatrol>()).results;}
  catch(e){if(missingTable(e))return {processed:0,credited:0};throw e;}
  if(!rows.length)return {processed:0,credited:0};
  const roster=await eligibleTrackerAccounts(env);if(!roster)return {processed:0,credited:0};
  let credited=0;
  for(const r of rows){
    let reason:string|null=null;
    try{
      if(!roster.some(a=>a.membership===r.membership&&a.version===r.version)){reason="inactive_enrollment";}
      else{
        const user=await currentUserId(env,r.membership);
        if(user===null)reason="account_unresolved";
        else if(await db.prepare("SELECT 1 FROM d2_patrol_credits WHERE user_id=? AND instance=?").bind(user,r.instance).first()){
          await db.prepare("DELETE FROM d2_patrol_pending WHERE membership=? AND instance=?").bind(r.membership,r.instance).run();
        }else{
          const pgcr=await fetchTrackerPgcr(env,r.instance),seconds=verifiedPatrolSeconds(pgcr,r);
          if(seconds===null)reason="missing_or_mismatched_patrol_playtime";
          else{
            const fresh=await eligibleTrackerAccounts(env);
            if(!fresh?.some(a=>a.membership===r.membership&&a.version===r.version)||await currentUserId(env,r.membership)!==user)reason="inactive_enrollment";
            else if(await creditPatrol(db,r,user,seconds))credited++;
            else reason="link_changed_or_already_credited";
          }
        }
      }
    }catch{reason="verification_or_database_unavailable";}
    if(reason)await defer(db,r,reason);
  }
  return {processed:rows.length,credited};
}
