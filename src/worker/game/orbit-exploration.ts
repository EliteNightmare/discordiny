import {EXPLORATION_TOKEN_INTERVAL_SECONDS,EXPLORE_MAX_SECONDS,activeExplorationDestination} from "../../shared/exploration-rewards.ts";
import {VAULT_CATEGORIES} from "../../shared/vault-categories.ts";
import {advanceOrbitPreview,applyPatrolBoost,claimOrbitPreview,createOrbitPreview,orbitUnlocks,stockTotal,unlockOrbitDestination,emptyOrbitStock,type OrbitConceptData,type OrbitDefinition,type OrbitPreviewState,type CrateRarity,type OrbitId} from "../../shared/orbit-concept.ts";
import {originalOrbitClaim,simulateOrbitClaim,type OrbitClaimResult,type OrbitCatalogWeapon} from "../../shared/orbit-crate-rewards.ts";
import {WEAPON_TOKEN} from "../../shared/weapon-tokens.ts";
import {calculateLevel,totalXpForLevel,getLevelProgress} from "./level.ts";
import {readPatrolCredits} from "./patrol-credit-summary.ts";
import {ensureWeaponTokenMigration} from "./weapon-tokens.ts";
import {cacheOwnershipGuard} from "./cache-weapons.ts";
import {readPoolOwnership} from "./weapon-ownership.ts";
import {explorationFeedType} from "./activity-feed.ts";
import type {LiveOrbitSnapshot,LiveOrbitMutation,OrbitProfileProgress} from "../../shared/live-orbit.ts";

const destinationCatalog=VAULT_CATEGORIES.find(category=>category.slug==="destinations")?.activities??[];
function orbit(id:OrbitId,name:string,sources:[string,number,number,number][],rarityOdds:Record<CrateRarity,number>):OrbitDefinition{
  return {id,name,rarityOdds,destinations:sources.map(([source,level,anyPatrolMinutes,tokenCost])=>{
    const destination=destinationCatalog.find(activity=>activity.weaponSource===source);
    if(!destination)throw Error("Unknown orbit destination: "+source);
    return {name:destination.name,source,level,anyPatrolMinutes,destinationMinutes:10,tokenCost};
  })};
}
export const ORBITS:OrbitDefinition[]=[
  orbit("inner","Inner Orbit",[["cosmodrome",1,10,1],["edz",5,15,2],["moon",10,20,3]],{uncommon:100,rare:0,legendary:0}),
  orbit("central","Central Orbit",[["nessus",25,25,4],["dreaming city",30,30,5],["europa",40,35,6]],{uncommon:100,rare:50,legendary:0}),
  orbit("outer","Outer Orbit",[["neomuna",50,40,7],["throne world",60,45,8],["pale heart",75,50,9]],{uncommon:100,rare:100,legendary:35}),
];
export function orbitData(level:number,tokens:number,patrolCredits:OrbitConceptData["patrolCredits"]=[],weapons:OrbitCatalogWeapon[]=[]):OrbitConceptData{
  return {level,orbits:ORBITS,capHours:24,crateSeconds:120,engramHours:8,tokenHours:EXPLORATION_TOKEN_INTERVAL_SECONDS/3600,bonusEngramChance:0.0005,weapons,patrolCredits,weaponTokens:tokens};
}

// Profile needs only persistent destination unlocks, never the projected cargo
// or patrol history. No initialization, mutation or extra polling is required.
export async function readOrbitProfileProgress(db:D1Database,user:number,level:number):Promise<OrbitProfileProgress>{
  let completed:string[]=[];
  try {
    const row=await db.prepare("SELECT json_extract(state,'$.completed') AS completed FROM orbit_exploration_v1 WHERE user_id=?").bind(user).first<{completed:string|null}>();
    if(row?.completed){
      const values:unknown=JSON.parse(row.completed);
      if(Array.isArray(values))completed=values.filter((value):value is string=>typeof value==="string");
    }
  } catch(error) {
    // A profile may be viewed before any player initializes orbital exploration.
    if(!String(error).includes("no such table: orbit_exploration_v1"))throw error;
  }
  const data=orbitData(level,0);
  const access=orbitUnlocks(data,{...createOrbitPreview(data),completed});
  return {
    currentOrbit:access.orbit?.id??null,
    unlocked:access.destinations.length,
    total:access.groups.reduce((sum,group)=>sum+group.destinations.length,0),
    orbits:access.groups.map(group=>({id:group.orbit.id,name:group.orbit.name,unlocked:group.unlocked.length,total:group.destinations.length})),
    nextDestination:access.nextObjective?.name??null,
  };
}

type PersistedState=Omit<OrbitPreviewState,"level"|"weaponTokens"|"simulatedPatrolSeconds"|"simulatedAnyPatrolSeconds">;
type Row={user_id:number;exp:number;zone:string;wallet:number;version:number|null;updated_at:number|null;state:string|null;legacy_seconds:number;legacy_zone:string|null;op_id:string|null};
type SnapshotInternal={row:Row;data:OrbitConceptData;state:OrbitPreviewState;now:number};
const initialized=new WeakSet<D1Database>();
const epoch=()=>Math.floor(Date.now()/1000);
const seed=()=>crypto.getRandomValues(new Uint32Array(1))[0];
function persist(state:OrbitPreviewState):string{
  const {level:_,weaponTokens:__,simulatedPatrolSeconds:___,simulatedAnyPatrolSeconds:____,...stored}=state;
  return JSON.stringify(stored satisfies PersistedState);
}
async function ensureOrbitTables(db:D1Database,now:number) {
  if(initialized.has(db))return;
  await ensureWeaponTokenMigration(db);
  try{
    if(await db.prepare("SELECT 1 FROM orbit_exploration_settings_v1 WHERE id=1").first()){initialized.add(db);return;}
  }catch(e){if(!String(e).includes("no such table"))throw e;}
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS orbit_exploration_settings_v1(id INTEGER PRIMARY KEY CHECK(id=1),cutover INTEGER NOT NULL)`),
    db.prepare("INSERT OR IGNORE INTO orbit_exploration_settings_v1 VALUES(1,?)").bind(now),
    db.prepare(`CREATE TABLE IF NOT EXISTS orbit_exploration_v1(
      user_id INTEGER PRIMARY KEY,version INTEGER NOT NULL DEFAULT 0,updated_at INTEGER NOT NULL,state TEXT NOT NULL,
      legacy_seconds INTEGER NOT NULL DEFAULT 0,legacy_zone TEXT,op_id TEXT,receipt TEXT
    )`),
  ]);
  initialized.add(db);
}
async function readRow(db:D1Database,user:number):Promise<Row|null>{
  return db.prepare(`SELECT p.user_id,p.exp,p.zone,COALESCE(w.amount,0) AS wallet,
    o.version,o.updated_at,o.state,COALESCE(o.legacy_seconds,0) AS legacy_seconds,o.legacy_zone,o.op_id
    FROM player_profiles p LEFT JOIN orbit_exploration_v1 o ON o.user_id=p.user_id
    LEFT JOIN player_currencies w ON w.user_id=p.user_id AND w.currency_name=?
    WHERE p.user_id=?`).bind(WEAPON_TOKEN,user).first<Row>();
}
async function load(db:D1Database,user:number,now:number):Promise<SnapshotInternal>{
  await ensureOrbitTables(db,now);
  let row=await readRow(db,user);
  if(!row){
    // Identical defaults to /api/game/activities; concurrent visits are safe.
    await db.prepare("INSERT OR IGNORE INTO player_profiles(user_id,level,exp,power,zone) VALUES(?,0,0,0,'Cosmodrome')").bind(user).run();
    row=await readRow(db,user);
  }
  if(!row)throw Error("Player profile unavailable");
  if(row.version===null){
    const initial={...createOrbitPreview(orbitData(calculateLevel(row.exp),row.wallet)),seed:seed()};
    // Freeze accrued legacy time at one database-wide cutoff, not each visit.
    // Newly created accounts don't inherit a timer or free unlock.
    await db.prepare(`INSERT OR IGNORE INTO orbit_exploration_v1(user_id,version,updated_at,state,legacy_seconds,legacy_zone)
      SELECT ?,0,?,?,COALESCE((SELECT CASE WHEN timestamp>=0 AND timestamp<s.cutover
        THEN MIN(?,s.cutover-timestamp) ELSE 0 END FROM player_cooldowns WHERE user_id=? AND activity='explore'),0),?
      FROM orbit_exploration_settings_v1 s WHERE id=1`).bind(user,now,persist(initial),EXPLORE_MAX_SECONDS,user,activeExplorationDestination(row.zone)).run();
    row=await readRow(db,user);
  }
  if(!row||row.version===null||row.state===null||row.updated_at===null)throw Error("Exploration state unavailable");
  const level=calculateLevel(Number(row.exp)||0),tokens=Math.max(0,Math.floor(Number(row.wallet)||0));
  const data=orbitData(level,tokens,await readPatrolCredits(db,user));
  // These values come from the server at every request. Simulator-only
  // counters are never stored, accepted from the client or used for gameplay.
  const stored=JSON.parse(row.state) as PersistedState;
  const state={...stored,level,weaponTokens:tokens,simulatedPatrolSeconds:{},simulatedAnyPatrolSeconds:0};
  return {row,data,state:advanceOrbitPreview(data,state,Math.max(0,now-row.updated_at)),now};
}
function publicSnapshot(snapshot:SnapshotInternal):LiveOrbitSnapshot{
  const {state,data,row,now}=snapshot;
  // Do not leak the random stream or weapon ownership; the client is display-only.
  return {data,state:{...state,seed:0},serverTime:now,version:row.version!,legacySeconds:row.legacy_seconds,legacyZone:row.legacy_zone};
}
export async function readLiveOrbit(db:D1Database,user:number,now=epoch()):Promise<LiveOrbitSnapshot>{
  // Import newly verified patrol cycles on the existing cargo refresh. Keep
  // passive-only reads cheap; write only when credits actually enter cargo.
  // Persist the cargo and its applied-credit cursor together before exposing
  // the new revision, so polling or concurrent tabs cannot re-roll bonuses.
  let snapshot=await load(db,user,now);
  for(let attempt=0;attempt<3;attempt++){
    const {row,data,state}=snapshot;
    const credited=applyPatrolBoost(data,state);
    if(credited===state)return publicSnapshot(snapshot);
    const updatedAt=Math.max(now,row.updated_at!);
    const result=await db.prepare("UPDATE orbit_exploration_v1 SET state=?,updated_at=?,version=version+1 WHERE user_id=? AND version=?")
      .bind(persist(credited),updatedAt,user,row.version).run();
    if(result.meta.changes)return publicSnapshot({...snapshot,state:credited,row:{...row,updated_at:updatedAt,version:row.version!+1}});
    // A claim, unlock, or another refresh won the revision. Re-read its
    // cursor instead of consuming the same historical patrols twice.
    snapshot=await load(db,user,now);
  }
  return publicSnapshot(snapshot);
}

async function catalog(db:D1Database,user:number,sources:readonly string[]):Promise<OrbitCatalogWeapon[]>{
  if(!sources.length)return [];
  const rows=(await db.prepare("SELECT name,lower(trim(source)) AS source,rarity FROM weapons WHERE lower(trim(source)) IN (SELECT value FROM json_each(?)) ORDER BY source,name").bind(JSON.stringify(sources)).all<Omit<OrbitCatalogWeapon,"owned">>()).results;
  // Old destination catalogs can contain only the base weapon; preserve the
  // same synthetic Adept family that the Vault and old exploration support.
  const entries=new Map<string,Omit<OrbitCatalogWeapon,"owned">>();
  for(const w of rows)entries.set(w.name.trim().toLowerCase(),w);
  for(const w of rows)if(!/\(adept\)\s*$/i.test(w.name)&&w.rarity?.toLowerCase()==="legendary"){
    const adept=w.name.trim()+" (Adept)";
    if(!entries.has(adept.toLowerCase()))entries.set(adept.toLowerCase(),{name:adept,source:w.source,rarity:"adept"});
  }
  const pool=[...entries.values()];
  const owned=new Set((await readPoolOwnership(db,user,pool,"catalog")).results.map(w=>w.weapon_name.trim().toLowerCase()));
  return pool.map(w=>({...w,owned:owned.has(w.name.trim().toLowerCase())}));
}
const materialNames=new Set(["Enhancement Core","Enhancement Prism","Ascendant Shard","Ascendant Alloy"]);
const currencyNames=new Set(["Glimmer","Lumia Leaves","Armor Plating","Synthweave",WEAPON_TOKEN]);

// The pre-cutover reward is kept separately from new orbit cargo. This uses
// the original 24h linear material scale and guaranteed 8h weapon intervals,
// including the old fourth-power extra-weapon chance.
function legacyClaim(s:SnapshotInternal,pool:OrbitCatalogWeapon[]):OrbitClaimResult{
  const seconds=s.row.legacy_seconds,zone=activeExplorationDestination(s.row.legacy_zone??s.row.zone).toLowerCase();
  const interval=8*3600,guaranteed=Math.floor(seconds/interval),fraction=(seconds%interval)/interval;
  const rewards=originalOrbitClaim(s.state.level,seconds);
  const orbit=ORBITS.find(o=>o.destinations.some(d=>d.source===zone))!.id;
  const dropPool=pool.filter(w=>w.source===zone&&!w.owned);
  const weapons:OrbitClaimResult["weapons"]=[];
  const selected=new Set<string>();
  for(let i=0;i<Math.min(3,guaranteed+(Math.random()<fraction**4?1:0));i++){
    const base=(n:string)=>n.replace(/\s*\(Adept\)\s*$/i,"").trim().toLowerCase();
    const available=dropPool.filter(w=>!selected.has(base(w.name)));
    const normal=available.filter(w=>! /\(adept\)\s*$/i.test(w.name)),adepts=available.filter(w=>/\(adept\)\s*$/i.test(w.name));
    const choices=!normal.length?adepts:adepts.length&&Math.random()<0.1?adepts:normal;
    if(!choices.length)break;
    const w=choices[Math.floor(Math.random()*choices.length)];
    weapons.push({name:w.name,source:w.source,orbit,adept:/\(adept\)\s*$/i.test(w.name)});selected.add(base(w.name));
  }
  return {stock:emptyOrbitStock(),elapsedSeconds:seconds,level:s.state.level,rewards,guaranteedTokens:rewards[WEAPON_TOKEN]??0,crateTokens:0,engramTokens:0,weapons,unopened:{inner:0,central:0,outer:0},original:rewards,originalGuaranteedWeapons:guaranteed};
}

export type OrbitAction="unlock"|"boost"|"claim"|"legacy-claim";
type ActionFailure={error:string;status:400|409};
export async function mutateLiveOrbit(db:D1Database,user:number,action:OrbitAction,body:unknown,now=epoch()):Promise<LiveOrbitMutation|ActionFailure>{
  const input=body&&typeof body==="object"?body as Record<string,unknown>:{};
  // Every mutation must be based on the displayed revision. Overlapping
  // requests, retries and stale tabs never consume a fresh cargo or payment.
  if(!Number.isSafeInteger(input.version)||Number(input.version)<0)return {error:"Invalid exploration revision.",status:400};
  const s=await load(db,user,now),{row,data}=s;
  if(row.version!==input.version)return {error:"Exploration changed. Refresh and try again.",status:409};
  // Include credits reported since the last visible refresh in a claim. This
  // uses the same revision-guarded transaction as the reward and cursor.
  const state=action==="claim"||action==="legacy-claim"?applyPatrolBoost(data,s.state):s.state;
  let next=state,cost=0,receipt:OrbitClaimResult|undefined,legacySeconds=row.legacy_seconds;
  if(action==="unlock"){
    if(typeof input.source!=="string")return {error:"Choose the next destination.",status:400};
    const objective=orbitUnlocks(data,state).nextObjective;
    if(!objective||objective.source!==input.source||!objective.canUnlock)return {error:"Complete the next destination's level, patrol and token requirements first.",status:409};
    cost=objective.tokenCost;
    // Previously locked destination credits become eligible immediately.
    next=applyPatrolBoost(data,unlockOrbitDestination(data,state,input.source));
  }else if(action==="boost"){
    // Retain the old endpoint for cached clients, without bypassing the cursor.
    next=applyPatrolBoost(data,state);
    if(next===state)return {error:"No eligible patrol bonus cargo is ready.",status:409};
  }else if(action==="claim"||action==="legacy-claim"){
    if(action==="legacy-claim"){
      if(!legacySeconds)return {error:"Legacy exploration already claimed.",status:409};
      // Reject cached clients that used the main cargo button for legacy rewards.
      if(input.legacyConfirmed!==true)return {error:"Legacy rewards must be claimed separately. Refresh the page.",status:409};
      const zone=activeExplorationDestination(row.legacy_zone??row.zone).toLowerCase();
      receipt=legacyClaim(s,await catalog(db,user,[zone]));legacySeconds=0;
    }else{
      if(!stockTotal(state.stock))return {error:"No exploration cargo is ready.",status:409};
      // Read only the weapon pools of unlocked orbits that actually have
      // engrams in this cargo. No legacy or higher-tier pool can enter a roll.
      const engramSources=orbitUnlocks(data,state).active
        .filter(group=>state.stock.engrams[group.orbit.id]>0)
        .flatMap(group=>group.orbit.destinations.map(destination=>destination.source));
      const weapons=await catalog(db,user,engramSources);
      receipt=simulateOrbitClaim({...data,weapons},state,weapons.filter(w=>w.owned).map(w=>w.name));
      const gained=receipt.rewards[WEAPON_TOKEN]??0;
      next={...claimOrbitPreview(state,gained),stock:{...emptyOrbitStock(),engrams:receipt.unopened},seed:seed()};
      if(!receipt.weapons.length&&!Object.values(receipt.rewards).some(v=>v>0)&&stockTotal(next.stock)===stockTotal(state.stock)){
        return {error:"These engrams are waiting for their orbit to unlock or their weapon catalogue.",status:409};
      }
      // Once a full ship is emptied, queued patrol credits enter the new
      // cargo instead of being lost or bypassing the 24-hour capacity rule.
      next=applyPatrolBoost(data,next);
    }
  }else return {error:"Unknown exploration action.",status:400};

  const op=crypto.randomUUID(),guard="EXISTS(SELECT 1 FROM orbit_exploration_v1 WHERE user_id=? AND op_id=?)",args=[user,op] as const;
  const own=cacheOwnershipGuard(user,receipt?.weapons??[]);
  const before=getLevelProgress(row.exp);
  // One version-checked state transition gates every grant. In particular,
  // the wallet is checked inside the transaction, competing with Vault
  // purchases; inventory ownership is rechecked against all other loot.
  const writes=[db.prepare(`UPDATE orbit_exploration_v1 SET state=?,updated_at=?,version=version+1,legacy_seconds=?,op_id=?,receipt=?
    WHERE user_id=? AND version=? AND EXISTS(SELECT 1 FROM player_profiles WHERE user_id=? AND exp>=?)
    ${cost?"AND EXISTS(SELECT 1 FROM player_currencies WHERE user_id=? AND currency_name=? AND amount>=?)":""}${own.sql}`)
    .bind(persist(next),Math.max(now,row.updated_at!),legacySeconds,op,receipt?JSON.stringify(receipt):null,user,row.version,user,totalXpForLevel(state.level),...(cost?[user,WEAPON_TOKEN,cost]:[]),...own.params)];
  if(cost)writes.push(db.prepare("UPDATE player_currencies SET amount=amount-? WHERE user_id=? AND currency_name=? AND "+guard).bind(cost,user,WEAPON_TOKEN,...args));
  if(receipt){
    for(const [name,amount] of Object.entries(receipt.rewards)){
      if(!Number.isSafeInteger(amount)||amount<0)throw Error("Invalid exploration reward");
      if(!amount)continue;
      if(name==="XP"){writes.push(db.prepare("UPDATE player_profiles SET exp=exp+?,updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND "+guard).bind(amount,user,...args));continue;}
      const table=currencyNames.has(name)?"player_currencies":materialNames.has(name)?"player_upgrade_materials":null;
      if(!table)throw Error("Unknown exploration reward");
      const column=table==="player_currencies"?"currency_name":"material_name";
      writes.push(db.prepare(`INSERT INTO ${table}(user_id,${column},amount) SELECT ?,?,? WHERE ${guard}
        ON CONFLICT(user_id,${column}) DO UPDATE SET amount=${table}.amount+excluded.amount`).bind(user,name,amount,...args));
    }
    const activity=action==="legacy-claim"?"Legacy Exploration: "+activeExplorationDestination(row.legacy_zone??row.zone):"Exploration";
    // Bulk insert all drops in two statements, keeping large cargo claims
    // below D1's statement limits and grouping announcements by receipt.
    if(receipt.weapons.length){
      const encoded=JSON.stringify(receipt.weapons);
      writes.push(db.prepare(`INSERT INTO player_weapons(user_id,weapon_name,masterwork)
        SELECT ?,json_extract(value,'$.name'),0 FROM json_each(?) WHERE ${guard}`).bind(user,encoded,...args));
      writes.push(db.prepare(`INSERT INTO global_activity_feed(user_id,activity_name,activity_type,result,weapon_name,weapon_adept)
        SELECT ?,?,?,'DROP',json_extract(value,'$.name'),json_extract(value,'$.adept') FROM json_each(?) WHERE ${guard}`).bind(user,activity,explorationFeedType(op),encoded,...args));
    }
  }
  writes.push(db.prepare("SELECT p.exp,COALESCE(w.amount,0) AS wallet FROM player_profiles p LEFT JOIN player_currencies w ON w.user_id=p.user_id AND w.currency_name=? WHERE p.user_id=?").bind(WEAPON_TOKEN,user));
  const results=await db.batch(writes);
  if(!results[0].meta.changes)return {error:"Exploration, currency or inventory changed. Refresh and try again.",status:409};
  const balances=results[results.length-1].results[0] as {exp:number;wallet:number};
  const level=calculateLevel(Number(balances.exp)||0),weaponTokens=Math.max(0,Math.floor(Number(balances.wallet)||0));
  const snapshot=publicSnapshot({row:{...row,version:row.version!+1,legacy_seconds:legacySeconds},data:{...data,level,weaponTokens},state:{...next,level,weaponTokens},now});
  return {snapshot,receipt,before:receipt?{current:before.level,currentXp:before.currentXp,nextXp:before.nextXp,percentage:before.percentage}:undefined};
}
