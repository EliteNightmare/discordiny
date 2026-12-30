import { runEndgameActivity, type EndgameActivity, type EndgamePlayer, type EndgameRunResult, type EndgameWeaponResult } from "./endgame.ts";
import {endgameFeaturedMaterial} from "../../shared/activity-reward-preview.ts";
import { betaEndgameCompletionBudget } from "./beta-rewards.ts";
import { appendCacheClear } from "./pinnacle-caches.ts";
import { dailyResetIndex } from "../../shared/daily-reset.ts";

type LiveRunOptions = {
  db: D1Database;
  user: number;
  activity: EndgameActivity;
  phase: "start" | "advance" | "finish";
  requestedStart?: number;
  now: number;
  loadPlayer: () => Promise<EndgamePlayer>;
  loadWeapon: () => Promise<EndgameWeaponResult>;
  isFeatured: (startedAt: number) => boolean;
};
type Plan = { outcome: EndgameRunResult; featured: boolean; interval: number; names: string[] };
type Stored = { plan: string; result: string | null };
type LiveResponse = { status: 200 | 400 | 409 | 503; payload: Record<string, unknown> };
const initialized = new WeakSet<D1Database>();
async function ensureTables(db: D1Database) {
  if (initialized.has(db)) return;
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS endgame_live_runs_v1(user_id INTEGER NOT NULL, activity_id TEXT NOT NULL, started_at INTEGER NOT NULL, plan TEXT NOT NULL, result TEXT, PRIMARY KEY(user_id,activity_id,started_at)) WITHOUT ROWID"),
    db.prepare("CREATE TABLE IF NOT EXISTS endgame_run_receipts_v1(user_id INTEGER NOT NULL, activity_id TEXT NOT NULL, started_at INTEGER NOT NULL, PRIMARY KEY(user_id,activity_id,started_at))"),
  ]);
  initialized.add(db);
}
function makePlan(activity: EndgameActivity, player: EndgamePlayer, featured: boolean): Plan {
  // Lock the encounter outcomes and starting power once. Weapons are rolled
  // only at a full clear, against the player's then-current weapon ownership.
  const outcome = runEndgameActivity(activity, player, [], true, false);
  const budget = betaEndgameCompletionBudget(activity.type,featured,activity.encounters.length);
  const featuredMaterial=endgameFeaturedMaterial(activity.type,featured);
  outcome.rewards = {};
  for (const encounter of outcome.encounters) {
    encounter.rewards = {};
    encounter.partialRewards = false;
    for (const [key,total] of Object.entries(budget.rewards)) {
      const n = Math.max(1,outcome.totalEncounters);
      const portion = Math.floor(total*.6*(encounter.index+1)/n)-Math.floor(total*.6*encounter.index/n);
      const amount = (featuredMaterial&&key===featuredMaterial.name ? (encounter.cleared?featuredMaterial.amount:0) : ((encounter.cleared?portion:0)+(outcome.fullClear && encounter.index===n-1?total-Math.floor(total*.6):0))) * (featured?2:1);
      if (amount>0) {
        encounter.rewards[key]=amount;
        outcome.rewards[key]=(outcome.rewards[key]??0)+amount;
      }
    }
  }
  outcome.xp=outcome.fullClear?budget.xp:0;
  return {outcome,featured,interval:activity.type==="raid"?20:10,names:[...activity.encounters]};
}
const ok = (payload: Record<string, unknown>): LiveResponse => ({status:200,payload:{success:true,...payload}});
const fail = (status: 400|409|503,error:string):LiveResponse => ({status,payload:{success:false,error}});
function completed(startedAt: number, plan: Plan, result: EndgameRunResult) {
  return ok({startedAt,encounters:plan.names,resolvedEncounters:result.encounters.map(({name,cleared})=>({name,cleared})),featured:plan.featured,nextEncounterSeconds:0,remainingSeconds:0,result});
}

export async function runLiveEndgame({db,user,activity,phase,requestedStart,now,loadPlayer,loadWeapon,isFeatured}:LiveRunOptions):Promise<LiveResponse> {
  if (phase==="advance" && (requestedStart===undefined||!Number.isSafeInteger(requestedStart)||requestedStart<=0)) return fail(400,"Missing run identifier.");
  if (requestedStart!==undefined && (!Number.isSafeInteger(requestedStart)||requestedStart<=0)) return fail(400,"Invalid run identifier.");
  await ensureTables(db);
  const prefix=`__endgame_v4_${activity.type}_`, key=prefix+activity.id;
  const readStored=(startedAt:number)=>db.prepare("SELECT plan,result FROM endgame_live_runs_v1 WHERE user_id=? AND activity_id=? AND started_at=?").bind(user,activity.id,startedAt).first<Stored>();
  const requested=phase!=="start" && requestedStart!==undefined?await readStored(requestedStart):null;
  if(requested?.result) return completed(requestedStart!,JSON.parse(requested.plan),JSON.parse(requested.result));
  if (phase==="start") {
    await db.batch([
      db.prepare("DELETE FROM player_cooldowns WHERE user_id=? AND activity GLOB ? AND timestamp<?").bind(user,prefix+"*",now-86460),
      db.prepare("INSERT INTO player_cooldowns(user_id,activity,timestamp) SELECT ?,?,? WHERE (SELECT COUNT(*) FROM player_cooldowns WHERE user_id=? AND activity GLOB ?)<2 ON CONFLICT(user_id,activity) DO NOTHING").bind(user,key,now,user,prefix+"*"),
    ]);
  }
  const pending=await db.prepare("SELECT timestamp FROM player_cooldowns WHERE user_id=? AND activity=? LIMIT 1").bind(user,key).first<{timestamp:number}>();
  const startedAt=Number(pending?.timestamp??0);
  if (!startedAt || (phase!=="start" && requestedStart!==undefined && startedAt!==requestedStart)) {
    // Another tab may have committed between the first receipt read and this read.
    if(requestedStart!==undefined){
      const stored=await readStored(requestedStart);
      if(stored?.result)return completed(requestedStart,JSON.parse(stored.plan),JSON.parse(stored.result));
    }
    return fail(409,phase==="start"?"All slots for this activity type are occupied.":"This activity is no longer active.");
  }

  let stored=requested??await readStored(startedAt);
  if (!stored) {
    const plan=makePlan(activity,await loadPlayer(),isFeatured(startedAt));
    // First write wins even when two tabs simultaneously resume the same slot.
    await db.prepare("INSERT OR IGNORE INTO endgame_live_runs_v1(user_id,activity_id,started_at,plan) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM player_cooldowns WHERE user_id=? AND activity=? AND timestamp=?)").bind(user,activity.id,startedAt,JSON.stringify(plan),user,key,startedAt).run();
    stored=await readStored(startedAt);
  }
  if(!stored)return fail(409,"This activity is no longer active.");
  const plan=JSON.parse(stored.plan) as Plan;
  if(stored.result)return completed(startedAt,plan,JSON.parse(stored.result));
  const result=plan.outcome, durationSeconds=plan.names.length*plan.interval;
  const elapsed=Math.max(0,now-startedAt);
  const resolvedCount=Math.min(result.encounters.length,Math.floor(elapsed/plan.interval));
  const resolvedEncounters=result.encounters.slice(0,resolvedCount).map(({name,cleared})=>({name,cleared}));
  // Do not reveal future successes or the wipe time. A run ends on the
  // boundary of its actual last encounter, not the nominal full-clear timer.
  const nextEncounterSeconds=Math.max(0,(resolvedCount+1)*plan.interval-elapsed);
  if(resolvedCount<result.encounters.length){
    if(phase==="finish")return {status:409,payload:{success:false,error:"Activity is still in progress.",remainingSeconds:nextEncounterSeconds}};
    return ok({startedAt,encounters:plan.names,featured:plan.featured,resolvedEncounters,durationSeconds,remainingSeconds:Math.max(0,durationSeconds-elapsed),nextEncounterSeconds});
  }

  // Commit rewards only at the actual terminal encounter. A receipt and a
  // matching pending reservation gate the same atomic batch as every award.
  try{
    if(result.fullClear)result.weapon=await loadWeapon();
    const writes=[
      db.prepare("INSERT INTO endgame_run_receipts_v1(user_id,activity_id,started_at) VALUES(?,?,(SELECT timestamp FROM player_cooldowns WHERE user_id=? AND activity=? AND timestamp=?))").bind(user,activity.id,user,key,startedAt),
    ];
    const completedAt=(startedAt+result.encounters.length*plan.interval)*1000;
    if(result.fullClear)await appendCacheClear(db,writes,user,dailyResetIndex(Math.floor(completedAt/1000)),activity.type,activity.id,completedAt);
    const currencies=new Set(["Glimmer","Lumia Leaves","Spoils of Conquest","Synthweave","Armor Plating"]);
    const materials=new Set(["Enhancement Core","Enhancement Prism","Ascendant Shard","Ascendant Alloy"]);
    for(const [name,amount] of Object.entries(result.rewards)){
      if(!Number.isFinite(amount)||amount<=0)continue;
      if(currencies.has(name))writes.push(db.prepare("INSERT INTO player_currencies(user_id,currency_name,amount) VALUES(?,?,?) ON CONFLICT(user_id,currency_name) DO UPDATE SET amount=amount+excluded.amount").bind(user,name,amount));
      if(materials.has(name))writes.push(db.prepare("INSERT INTO player_upgrade_materials(user_id,material_name,amount) VALUES(?,?,?) ON CONFLICT(user_id,material_name) DO UPDATE SET amount=amount+excluded.amount").bind(user,name,amount));
    }
    if(result.xp>0)writes.push(db.prepare("UPDATE player_profiles SET exp=exp+?,updated_at=CURRENT_TIMESTAMP WHERE user_id=?").bind(result.xp,user));
    // A competing activity that acquired this weapon first makes this batch
    // retry against fresh ownership instead of announcing a duplicate drop.
    if(result.weapon.dropped&&result.weapon.name)writes.push(db.prepare("INSERT INTO player_weapons(user_id,weapon_name,masterwork) VALUES(?,?,0)").bind(user,result.weapon.name));
    writes.push(
      db.prepare("INSERT INTO global_activity_feed(user_id,activity_name,activity_type,result,weapon_name,weapon_adept) VALUES(?,?,?,?,?,?)").bind(user,activity.name,activity.type,result.fullClear?"CLEAR":"WIPE",result.weapon.dropped?result.weapon.name:null,result.weapon.adept?1:0),
      db.prepare("DELETE FROM player_cooldowns WHERE user_id=? AND activity=? AND timestamp=?").bind(user,key,startedAt),
      db.prepare("UPDATE endgame_live_runs_v1 SET result=? WHERE user_id=? AND activity_id=? AND started_at=?").bind(JSON.stringify(result),user,activity.id,startedAt),
    );
    await db.batch(writes);
    return completed(startedAt,plan,result);
  }catch(error){
    const committed=await readStored(startedAt);
    if(committed?.result)return completed(startedAt,JSON.parse(committed.plan),JSON.parse(committed.result));
    console.warn("Endgame completion will retry",error);
    return fail(503,"Activity reward settlement temporarily unavailable. Retrying…");
  }
}
