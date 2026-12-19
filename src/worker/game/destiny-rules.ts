import { difficultyForTier,difficultyMatchesTier } from "../../shared/destiny-tier.ts";
import { readDestinyLinks, validHash, validTier, validRewards, validTarget, type LinkCategory, type LinkRewards } from "./destiny-links";
import { globalChecklistTables } from "../bungie-detections";

export type Signature = {reference_hash:string;director_hash:string;mode:number;tier:number};
export type Rule = LinkRewards & {id:string;name:string;difficulty:string;category:LinkCategory;activityId:string|null;signatures:Signature[]};
export const signatureKey=(s:Signature)=>JSON.stringify([s.reference_hash,s.director_hash,s.mode,s.tier]);
const isRecord=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const validPart=(v:unknown):v is string=>v===""||v==="0"||validHash(v);
export function validSignature(v:unknown):v is Signature{
  return isRecord(v)&&validPart(v.reference_hash)&&validPart(v.director_hash)&&
    (validHash(v.reference_hash)||validHash(v.director_hash))&&typeof v.mode==="number"&&Number.isInteger(v.mode)&&v.mode>=0&&v.mode<=2147483647&&v.tier!==null&&validTier(v.tier);
}
const validId=(id:unknown):id is string=>typeof id==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id);
export function parseRule(body:unknown):Rule|null{
  if(!isRecord(body))return null;
  const {id,name,difficulty,activityId,signatures}=body;
  const rewards={category:body.category,multiplier:body.multiplier,rolls:body.rolls,fresh:body.fresh};
  if((id!==null&&!validId(id))||typeof name!=="string"||!name.trim()||name.length>300||
    typeof difficulty!=="string"||!difficulty.trim()||difficulty.length>100||
    !validRewards(rewards)||!validTarget(rewards.category,activityId)||!Array.isArray(signatures)||signatures.length>60||
    !signatures.every(validSignature)||new Set(signatures.map(signatureKey)).size!==signatures.length)return null;
  return {id:id??crypto.randomUUID(),name:name.trim(),difficulty:difficulty.trim(),category:rewards.category,activityId,multiplier:rewards.multiplier,rolls:rewards.rolls,fresh:rewards.fresh,signatures};
}
const ready=new WeakSet<D1Database>();
export async function ensureRules(db:D1Database){
  if(ready.has(db))return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS d2_grouped_reward_rules (
      id TEXT PRIMARY KEY,name TEXT NOT NULL,difficulty TEXT NOT NULL,category TEXT NOT NULL,
      activity_id TEXT,multiplier REAL NOT NULL,rolls INTEGER NOT NULL,fresh INTEGER NOT NULL,updated_at TEXT NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS d2_grouped_reward_signatures (
      reference_hash TEXT NOT NULL,director_hash TEXT NOT NULL,mode INTEGER NOT NULL,tier INTEGER NOT NULL,rule_id TEXT NOT NULL,
      PRIMARY KEY(reference_hash,director_hash,mode,tier)
    ) WITHOUT ROWID`),
    // Owner-reviewed actual tracker evidence is a separate provenance source.
    // It supports editing/reassigning the exact observed four-part signature
    // without waiting for the global sampling scanner to find it.
    db.prepare(`CREATE TABLE IF NOT EXISTS d2_grouped_reward_tracker_observations (
      reference_hash TEXT NOT NULL,director_hash TEXT NOT NULL,mode INTEGER NOT NULL,tier INTEGER NOT NULL,
      source_instance TEXT NOT NULL,source_membership TEXT NOT NULL,observed_at TEXT NOT NULL,
      PRIMARY KEY(reference_hash,director_hash,mode,tier)
    ) WITHOUT ROWID`),
    db.prepare("CREATE INDEX IF NOT EXISTS d2_grouped_reward_signature_rule ON d2_grouped_reward_signatures(rule_id)"),
    db.prepare("CREATE INDEX IF NOT EXISTS d2_grouped_reward_signature_director ON d2_grouped_reward_signatures(director_hash,mode)"),
    db.prepare("CREATE INDEX IF NOT EXISTS d2_grouped_reward_signature_mode_tier ON d2_grouped_reward_signatures(mode,tier,rule_id)")
  ]);
  ready.add(db);
}
export async function readGroupedRules(db:D1Database){
  await ensureRules(db);
  const legacy=await readDestinyLinks(db);
  const rules=await db.prepare("SELECT id,name,difficulty,category,activity_id,multiplier,rolls,fresh FROM d2_grouped_reward_rules ORDER BY name,difficulty").all<{id:string;name:string;difficulty:string;category:LinkCategory;activity_id:string|null;multiplier:number;rolls:number;fresh:number}>();
  const signatures=await db.prepare("SELECT reference_hash,director_hash,mode,tier,rule_id FROM d2_grouped_reward_signatures").all<Signature & {rule_id:string}>();
  const byRule=new Map<string,Signature[]>();
  for(const {rule_id,...signature} of signatures.results){const list=byRule.get(rule_id)??[];list.push(signature);byRule.set(rule_id,list);}
  return {targets:legacy.targets,legacyMappings:legacy.mappings,rules:rules.results.map(r=>({id:r.id,name:r.name,difficulty:r.difficulty,category:r.category,activityId:r.activity_id,multiplier:r.multiplier,rolls:r.rolls,fresh:r.fresh===1,signatures:byRule.get(r.id)??[]})),payoutsEnabled:false};
}
// Saving a parent activity updates all its difficulty rules atomically.
// Existing rule IDs are retained so adding a new difficulty cannot erase another.
export async function saveGroupedRules(db:D1Database,rules:Rule[]){
  if(!rules.length||rules.length>15)throw new Error("Invalid activity group size.");
  const ids=new Set(rules.map(r=>r.id));
  const signatures=rules.flatMap(r=>r.signatures);
  if(ids.size!==rules.length||new Set(signatures.map(signatureKey)).size!==signatures.length||signatures.length>60)
    throw new Error("Duplicate or too many activity signatures.");
  for(const rule of rules)for(const signature of rule.signatures){
    const mapped=difficultyForTier(signature.tier);
    if(mapped&&!difficultyMatchesTier(rule.difficulty,signature.tier))
      throw new Error("Unverified difficulty signature; tier "+signature.tier+" is "+mapped+". Move it to the correct saved difficulty.");
  }
  await ensureRules(db);
  await globalChecklistTables(db);
  const writes:D1PreparedStatement[]=[];
  if(signatures.length){
    // New-rule creation from a tracked PGCR must also work before the global
    // sampler sees that variant. Only an actually stored known-tier signature
    // (not a client-invented value) can be selected in the owner editor.
    const trackerExists=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='d2_external_tracker_evidence'").first();
    const checks=await db.batch(signatures.map(s=>{
      const key=[s.reference_hash,s.director_hash,s.mode,s.tier];
      return db.prepare(`SELECT 1 AS verified,NULL AS source_instance,NULL AS source_membership FROM d2_global_difficulty_variants
        WHERE reference_hash=? AND director_hash=? AND mode=? AND tier=?
        UNION ALL SELECT 1,NULL,NULL FROM d2_grouped_reward_tracker_observations
        WHERE reference_hash=? AND director_hash=? AND mode=? AND tier=?
        ${trackerExists?"UNION ALL SELECT 1,instance,membership FROM d2_external_tracker_evidence WHERE reference_hash=? AND director_hash=? AND mode=? AND tier=?":""} LIMIT 1`)
        .bind(...key,...key,...(trackerExists?key:[]));
    }));
    if(checks.some(r=>!r.results.length))throw new Error("Unverified difficulty signature; refresh the catalogue.");
    for(let i=0;i<signatures.length;i++){
      const source=checks[i].results[0] as {source_instance:string|null;source_membership:string|null};
      if(source.source_instance&&source.source_membership){
        const s=signatures[i];
        writes.push(db.prepare(`INSERT OR IGNORE INTO d2_grouped_reward_tracker_observations
          (reference_hash,director_hash,mode,tier,source_instance,source_membership,observed_at) VALUES(?,?,?,?,?,?,?)`)
          .bind(s.reference_hash,s.director_hash,s.mode,s.tier,source.source_instance,source.source_membership,new Date().toISOString()));
      }
    }
  }
  for(const rule of rules){
    writes.push(db.prepare(`INSERT INTO d2_grouped_reward_rules(id,name,difficulty,category,activity_id,multiplier,rolls,fresh,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,difficulty=excluded.difficulty,category=excluded.category,activity_id=excluded.activity_id,multiplier=excluded.multiplier,rolls=excluded.rolls,fresh=excluded.fresh,updated_at=excluded.updated_at`)
      .bind(rule.id,rule.name,rule.difficulty,rule.category,rule.activityId,rule.multiplier,rule.rolls,rule.fresh?1:0,new Date().toISOString()));
    writes.push(db.prepare("DELETE FROM d2_grouped_reward_signatures WHERE rule_id=?").bind(rule.id));
  }
  // Delete old assignments for every edited row before inserting new ones so
  // a signature can be moved between difficulties of this same parent safely.
  for(const rule of rules)for(const s of rule.signatures)writes.push(db.prepare("INSERT INTO d2_grouped_reward_signatures(reference_hash,director_hash,mode,tier,rule_id) VALUES(?,?,?,?,?)").bind(s.reference_hash,s.director_hash,s.mode,s.tier,rule.id));
  await db.batch(writes);
}
export async function saveGroupedRule(db:D1Database, rule:Rule){await saveGroupedRules(db,[rule]);}
export async function removeGroupedRule(db:D1Database,id:unknown){
  if(!validId(id))return false;
  await ensureRules(db);
  await db.batch([db.prepare("DELETE FROM d2_grouped_reward_signatures WHERE rule_id=?").bind(id),db.prepare("DELETE FROM d2_grouped_reward_rules WHERE id=?").bind(id)]);
  return true;
}
