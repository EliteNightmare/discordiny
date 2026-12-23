import type {PatrolCredit} from "./patrol-exploration.ts";
import type {OrbitCatalogWeapon} from "./orbit-crate-rewards.ts";
// Pure exploration rules shared by the authoritative Beta server and display.
export const ORBIT_IDS=["inner","central","outer"] as const;
export type OrbitId=typeof ORBIT_IDS[number];
export const CRATE_RARITIES=["uncommon","rare","legendary"] as const;
export type CrateRarity=typeof CRATE_RARITIES[number];
export const CRATE_KINDS=["weapon","currency","armor","random"] as const;
export type CrateKind=typeof CRATE_KINDS[number];
export type OrbitDestination={name:string;source:string;level:number;anyPatrolMinutes:number;destinationMinutes:number;tokenCost:number};
export type OrbitDefinition={id:OrbitId;name:string;destinations:OrbitDestination[];rarityOdds:Record<CrateRarity,number>};
export type OrbitConceptData={level:number;orbits:OrbitDefinition[];capHours:number;crateSeconds:number;engramHours:number;tokenHours:number;bonusEngramChance:number;weapons:OrbitCatalogWeapon[];patrolCredits?:PatrolCredit[];weaponTokens:number};
export type CrateCounts=Record<CrateRarity,Record<CrateKind,number>>;
export type OrbitStock={crates:CrateCounts;engrams:Record<OrbitId,number>;tokens:number};
export type OrbitPreviewState={
  level:number;completed:string[];elapsedSeconds:number;crateWork:number;
  engramProgress:Record<OrbitId,number>;seed:number;stock:OrbitStock;patrolApplied:Record<string,number>;simulatedPatrolSeconds:Record<string,number>;simulatedAnyPatrolSeconds:number;weaponTokens:number;
};
const safeLevel=(level:number)=>Math.max(0,Math.floor(Number.isFinite(level)?level:0));
const safeSeconds=(seconds:number)=>Number.isFinite(seconds)?Math.max(0,Math.floor(seconds)):0;
export function emptyOrbitStock():OrbitStock{
  const row=()=>({weapon:0,currency:0,armor:0,random:0});
  return {crates:{uncommon:row(),rare:row(),legendary:row()},engrams:{inner:0,central:0,outer:0},tokens:0};
}
export function createOrbitPreview(data:OrbitConceptData,level=data.level):OrbitPreviewState{
  return {level:safeLevel(level),completed:[],elapsedSeconds:0,crateWork:0,engramProgress:{inner:0,central:0,outer:0},seed:123456789,stock:emptyOrbitStock(),patrolApplied:{},simulatedPatrolSeconds:{},simulatedAnyPatrolSeconds:0,weaponTokens:safeSeconds(data.weaponTokens)};
}
export function changeOrbitPreviewLevel(state:OrbitPreviewState,level:number):OrbitPreviewState{
  return {...state,level:safeLevel(level)};
}
export function changeOrbitPreviewTokens(state:OrbitPreviewState,amount:number):OrbitPreviewState{
  return {...state,weaponTokens:safeSeconds(amount)};
}
// The destination chain is sequential, including within each orbit. Only
// the first incomplete step can be completed; higher level alone cannot skip it.
export function orbitUnlocks(data:OrbitConceptData,state:OrbitPreviewState){
  // All verified seconds, including unattributed (empty destination) patrols,
  // count once toward the cumulative requirement. Local simulated time counts
  // in the prototype only, and never creates crate bonus credits.
  const anyVerifiedSeconds=(data.patrolCredits??[]).reduce((sum,credit)=>sum+safeSeconds(credit.seconds),0);
  const anySimulatedSeconds=Object.values(state.simulatedPatrolSeconds).reduce((sum,seconds)=>sum+safeSeconds(seconds),safeSeconds(state.simulatedAnyPatrolSeconds));
  const anyPatrolSeconds=anyVerifiedSeconds+anySimulatedSeconds;
  let previousComplete=true;
  const groups=data.orbits.map(orbit=>{
    const accessible=previousComplete;
    const destinations=orbit.destinations.slice().sort((a,b)=>a.level-b.level).map(destination=>{
      const levelReady=state.level>=destination.level;
      const objectiveComplete=state.completed.includes(destination.source);
      const available=previousComplete&&levelReady;
      // Objective progress is actual per-destination time, not the rounded
      // two-minute crate cycles. Locked destinations may already have patrols.
      const verifiedSeconds=(data.patrolCredits??[]).filter(credit=>credit.destination===destination.source).reduce((sum,credit)=>sum+safeSeconds(credit.seconds),0);
      const simulatedSeconds=safeSeconds(state.simulatedPatrolSeconds[destination.source]??0);
      const patrolSeconds=verifiedSeconds+simulatedSeconds;
      const patrolReady=patrolSeconds>=destination.destinationMinutes*60;
      const anyPatrolReady=anyPatrolSeconds>=destination.anyPatrolMinutes*60;
      const objectivesReady=patrolReady&&anyPatrolReady;
      const tokenReady=state.weaponTokens>=destination.tokenCost;
      const canUnlock=available&&!objectiveComplete&&objectivesReady&&tokenReady;
      const unlocked=available&&objectiveComplete;
      previousComplete=unlocked;
      return {...destination,levelReady,objectiveComplete,available,unlocked,verifiedSeconds,simulatedSeconds,patrolSeconds,patrolReady,anyVerifiedSeconds,anySimulatedSeconds,anyPatrolSeconds,anyPatrolReady,objectivesReady,tokenReady,canUnlock,orbitId:orbit.id};
    });
    const unlocked=destinations.filter(destination=>destination.unlocked);
    return {orbit,destinations,unlocked,accessible};
  });
  const active=groups.filter(group=>group.unlocked.length>0);
  const nextObjective=groups.flatMap(group=>group.destinations).find(destination=>!destination.unlocked)??null;
  return {groups,active,orbit:active[active.length-1]?.orbit??null,destinations:active.flatMap(group=>group.unlocked),nextObjective};
}
// Owner-only simulator controls can fill the current patrol requirement for
// testing, without fabricating tracker credits or bonus crates.
export function simulateOrbitPatrol(data:OrbitConceptData,state:OrbitPreviewState,source:string,seconds:number,kind:"destination"|"any"="destination"):OrbitPreviewState{
  const next=orbitUnlocks(data,state).nextObjective;
  if(!next||next.source!==source||!next.available||next.objectiveComplete)return state;
  if(kind==="any"){
    const added=Math.min(safeSeconds(seconds),Math.max(0,next.anyPatrolMinutes*60-next.anyPatrolSeconds));
    return added?{...state,simulatedAnyPatrolSeconds:state.simulatedAnyPatrolSeconds+added}:state;
  }
  const added=Math.min(safeSeconds(seconds),Math.max(0,next.destinationMinutes*60-next.patrolSeconds));
  return added?{...state,simulatedPatrolSeconds:{...state.simulatedPatrolSeconds,[source]:next.simulatedSeconds+added}}:state;
}
export function simulateOrbitObjectives(data:OrbitConceptData,state:OrbitPreviewState,source:string):OrbitPreviewState{
  const next=orbitUnlocks(data,state).nextObjective;
  if(!next||next.source!==source||!next.available)return state;
  // Simulate the destination first; those minutes also satisfy the general
  // objective, so only fill any remaining general deficit afterward.
  const withDestination=simulateOrbitPatrol(data,state,source,next.destinationMinutes*60);
  return simulateOrbitPatrol(data,withDestination,source,next.anyPatrolMinutes*60,"any");
}
export function unlockOrbitDestination(data:OrbitConceptData,state:OrbitPreviewState,source:string):OrbitPreviewState{
  const next=orbitUnlocks(data,state).nextObjective;
  if(!next||next.source!==source||!next.canUnlock)return state;
  // Atomic local transition: each upgrade spends exactly once. Subsequent
  // destinations keep the preceding pools; live persistence commits the token spend and unlock together.
  return {...state,completed:[...state.completed,source],weaponTokens:state.weaponTokens-next.tokenCost};
}
export function crateTotal(stock:OrbitStock,rarity?:CrateRarity){
  const rarities:readonly CrateRarity[]=rarity?[rarity]:CRATE_RARITIES;
  return rarities.reduce<number>((sum,key)=>sum+CRATE_KINDS.reduce((n,kind)=>n+stock.crates[key][kind],0),0);
}
export function stockTotal(stock:OrbitStock){
  return crateTotal(stock)+ORBIT_IDS.reduce((sum,id)=>sum+stock.engrams[id],0)+stock.tokens;
}
function copyStock(stock:OrbitStock):OrbitStock{
  return {crates:{uncommon:{...stock.crates.uncommon},rare:{...stock.crates.rare},legendary:{...stock.crates.legendary}},engrams:{...stock.engrams},tokens:stock.tokens};
}
function rollOrbitCycles(data:OrbitConceptData,access:ReturnType<typeof orbitUnlocks>,stock:OrbitStock,initialSeed:number,rolls:number){
  let seed=initialSeed;
  const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  const odds=access.orbit!.rarityOdds;
  for(let i=0;i<rolls;i++){
    // Independent rarity rolls: higher tiers add crates rather than replacing
    // the guaranteed lower rarities. Each awarded crate rolls its own type.
    for(const rarity of CRATE_RARITIES){
      const chance=odds[rarity];
      if(chance<=0||(chance<100&&random()*100>=chance))continue;
      const kind=CRATE_KINDS[Math.floor(random()*CRATE_KINDS.length)];
      stock.crates[rarity][kind]++;
    }
    // Rare bonus engrams are independent of the guaranteed timer.
    for(const group of access.active)if(random()<data.bonusEngramChance)stock.engrams[group.orbit.id]++;
  }
  return seed;
}
// Exactly one cycle per credited 2-minute block, not multiplied by unlocked
// destinations. A locked destination's credits remain available for later.
export function availablePatrolBoost(data:OrbitConceptData,state:OrbitPreviewState){
  const access=orbitUnlocks(data,state),unlocked=new Set(access.destinations.map(d=>d.source));
  return (data.patrolCredits??[]).filter(c=>unlocked.has(c.destination)).map(c=>({...c,available:Math.max(0,c.cycles-(state.patrolApplied[c.destination]??0))})).filter(c=>c.available>0);
}
export function applyPatrolBoost(data:OrbitConceptData,state:OrbitPreviewState){
  const access=orbitUnlocks(data,state);
  if(!access.orbit||state.elapsedSeconds>=data.capHours*3600)return state;
  const available=availablePatrolBoost(data,state);
  if(!available.length)return state;
  const stock=copyStock(state.stock),patrolApplied={...state.patrolApplied};
  // Bound work per bonus import, even for very large historical backfills.
  // Excess credits remain importable; no playtime is discarded.
  let remaining=720,rolls=0;
  for(const entry of available){
    const used=Math.min(remaining,entry.available);
    patrolApplied[entry.destination]=(patrolApplied[entry.destination]??0)+used;
    remaining-=used;rolls+=used;
    if(!remaining)break;
  }
  return {...state,stock,patrolApplied,seed:rollOrbitCycles(data,access,stock,state.seed,rolls)};
}
export function advanceOrbitPreview(data:OrbitConceptData,state:OrbitPreviewState,seconds:number):OrbitPreviewState{
  const access=orbitUnlocks(data,state),count=access.destinations.length;
  const elapsed=Math.min(safeSeconds(seconds),Math.max(0,data.capHours*3600-state.elapsedSeconds));
  if(!access.orbit||!count||!elapsed)return state;
  const stock=copyStock(state.stock),engramProgress={...state.engramProgress};
  // Every unlocked destination contributes two minutes of work per passive cycle.
  const work=state.crateWork+elapsed*count;
  const rolls=Math.floor(work/data.crateSeconds);
  const seed=rollOrbitCycles(data,access,stock,state.seed,rolls);
  const engramInterval=data.engramHours*3600;
  for(const group of access.active){
    const id=group.orbit.id,total=engramProgress[id]+elapsed;
    stock.engrams[id]+=Math.floor(total/engramInterval);
    engramProgress[id]=total%engramInterval;
  }
  const tokenInterval=data.tokenHours*3600;
  stock.tokens+=Math.floor((state.elapsedSeconds+elapsed)/tokenInterval)-Math.floor(state.elapsedSeconds/tokenInterval);
  return {...state,stock,seed,elapsedSeconds:state.elapsedSeconds+elapsed,crateWork:work%data.crateSeconds,engramProgress};
}
export function claimOrbitPreview(state:OrbitPreviewState,gainedTokens=0):OrbitPreviewState{
  return {...state,weaponTokens:state.weaponTokens+safeSeconds(gainedTokens),elapsedSeconds:0,crateWork:0,engramProgress:{inner:0,central:0,outer:0},stock:emptyOrbitStock()};
}
