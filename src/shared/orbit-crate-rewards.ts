// Crate opening balance. Crates contribute tiny fixed-value material credits;
// bulk opening rounds the aggregate once, with unbiased fractional rounding.
import {CRATE_KINDS,CRATE_RARITIES,ORBIT_IDS,orbitUnlocks,type CrateKind,type CrateRarity,type OrbitConceptData,type OrbitId,type OrbitPreviewState,type OrbitStock} from "./orbit-concept.ts";
import {EXPLORE_MAX_SECONDS,explorationWeaponTokens} from "./exploration-rewards.ts";

export const CRATE_VALUE_MULTIPLIERS:Record<CrateRarity,number>={uncommon:1,rare:1.5,legendary:2.5};
export const CURRENCY_TOKEN_CHANCE=0.00025;
export const ENGRAM_WEAPON_CHANCE=0.35;
export const ENGRAM_TOKEN_REWARDS=[{amount:1,chance:0.70},{amount:2,chance:0.25},{amount:3,chance:0.05}] as const;
export function rollEngramTokenReward(random:()=>number):1|2|3{
  const roll=random();
  if(roll<ENGRAM_TOKEN_REWARDS[0].chance)return 1;
  if(roll<ENGRAM_TOKEN_REWARDS[0].chance+ENGRAM_TOKEN_REWARDS[1].chance)return 2;
  return 3;
}
export const CRATE_BASE_CREDITS={
  weapon:{"Enhancement Core":0.16,"Enhancement Prism":0.12,"Ascendant Shard":0.08,"Ascendant Alloy":0.08},
  currency:{Glimmer:40,"Lumia Leaves":0.025},
  armor:{"Armor Plating":1,Synthweave:1.2},
} as const;
const materialLevels:Record<string,number>={"Enhancement Prism":15,"Ascendant Shard":25,"Ascendant Alloy":35};
export type OrbitCatalogWeapon={name:string;source:string;rarity:string|null;owned:boolean};
export type OrbitWeaponDrop={name:string;source:string;orbit:OrbitId;adept:boolean};
export type OrbitClaimResult={
  stock:OrbitStock;elapsedSeconds:number;level:number;rewards:Record<string,number>;
  guaranteedTokens:number;crateTokens:number;engramTokens:number;
  weapons:OrbitWeaponDrop[];unopened:Record<OrbitId,number>;
  original:Record<string,number>;originalGuaranteedWeapons:number;
};
const clampElapsed=(seconds:number)=>Math.max(0,Math.min(EXPLORE_MAX_SECONDS,Math.floor(Number.isFinite(seconds)?seconds:0)));
const scale=(max:number,seconds:number)=>Math.floor(max*clampElapsed(seconds)/EXPLORE_MAX_SECONDS);
export function originalOrbitClaim(level:number,seconds:number):Record<string,number>{
  return {Glimmer:scale(250000,seconds),"Enhancement Core":scale(1000,seconds),"Enhancement Prism":level>=15?scale(750,seconds):0,"Ascendant Shard":level>=25?scale(500,seconds):0,"Ascendant Alloy":level>=35?scale(500,seconds):0,XP:scale(150000,seconds),"Weapon Token":explorationWeaponTokens(seconds)};
}
export function expectedCrateContents(rarity:CrateRarity,kind:CrateKind,level:number):Record<string,number>{
  const weight=CRATE_VALUE_MULTIPLIERS[rarity],results:Record<string,number>={};
  const choices=kind==="random"?["weapon","currency","armor"] as const:[kind];
  for(const choice of choices){
    for(const [name,value] of Object.entries(CRATE_BASE_CREDITS[choice])){
      if(level<(materialLevels[name]??0))continue;
      results[name]=(results[name]??0)+value*weight/choices.length;
    }
  }
  if(kind==="currency"||kind==="random")results["Weapon Token"]=CURRENCY_TOKEN_CHANCE*weight/choices.length;
  return results;
}
export function simulateOrbitClaim(data:OrbitConceptData,state:OrbitPreviewState,ownedNames:readonly string[]):OrbitClaimResult{
  const result:OrbitClaimResult={stock:state.stock,elapsedSeconds:state.elapsedSeconds,level:state.level,rewards:{},guaranteedTokens:state.stock.tokens,crateTokens:0,engramTokens:0,weapons:[],unopened:{inner:0,central:0,outer:0},original:originalOrbitClaim(state.level,state.elapsedSeconds),originalGuaranteedWeapons:Math.floor(clampElapsed(state.elapsedSeconds)/(8*3600))};
  // Separate deterministic opening stream: render/claim partitioning cannot
  // re-roll the displayed stock or change future drop RNG.
  let seed=(state.seed^0x6a09e667)>>>0;
  const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  const credits:Record<string,number>={};
  for(const rarity of CRATE_RARITIES)for(const kind of CRATE_KINDS){
    for(let i=0;i<state.stock.crates[rarity][kind];i++){
      const selected=kind==="random"?(["weapon","currency","armor"] as const)[Math.floor(random()*3)]:kind;
      const weight=CRATE_VALUE_MULTIPLIERS[rarity];
      // Small variation around the target mean, no empty-box or duplicate
      // rounding penalties when a large cargo of fractional credits is opened.
      const variation=0.8+random()*0.4;
      for(const [name,base] of Object.entries(CRATE_BASE_CREDITS[selected])){
        if(state.level<(materialLevels[name]??0))continue;
        credits[name]=(credits[name]??0)+base*weight*variation;
      }
      if(selected==="currency"&&random()<CURRENCY_TOKEN_CHANCE*weight)result.crateTokens++;
    }
  }
  for(const [name,credit] of Object.entries(credits)){
    const whole=Math.floor(credit),amount=whole+(random()<credit-whole?1:0);
    if(amount>0)result.rewards[name]=amount;
  }
  const key=(name:string)=>name.trim().toLowerCase();
  const owned=new Set(ownedNames.map(key));
  const isAdept=(weapon:OrbitCatalogWeapon)=>weapon.rarity?.toLowerCase()==="adept"||/\(adept\)\s*$/i.test(weapon.name);
  // Engram pools are the complete named orbit, never mixed with previous
  // or later orbits. A destination unlock contributes production; the first
  // destination in an orbit unlocks its whole engram catalog.
  const unlockedOrbits=new Set(orbitUnlocks(data,state).active.map(group=>group.orbit.id));
  for(const id of ORBIT_IDS){
    // Defensive guard: even stale or malformed stored cargo cannot pay a locked tier.
    if(!unlockedOrbits.has(id)){result.unopened[id]=state.stock.engrams[id];continue;}
    const sources=new Set(data.orbits.find(orbit=>orbit.id===id)?.destinations.map(d=>d.source)??[]);
    const pool=[...new Map((data.weapons??[]).filter(w=>sources.has(w.source)).map(w=>[key(w.name),w])).values()];
    for(let i=0;i<state.stock.engrams[id];i++){
      if(!pool.length){result.unopened[id]++;continue;} // An absent catalog is not a completed collection.
      const available=pool.filter(w=>!owned.has(key(w.name)));
      // A completed collection still guarantees exactly one token. Otherwise
      // roll 35% weapon / 65% tokens, then roll the token quantity separately.
      if(!available.length){result.engramTokens++;continue;}
      if(random()>=ENGRAM_WEAPON_CHANCE){result.engramTokens+=rollEngramTokenReward(random);continue;}
      const normal=available.filter(w=>!isAdept(w)),adept=available.filter(isAdept);
      const candidates=!normal.length?adept:adept.length&&random()<0.10?adept:normal;
      const weapon=candidates[Math.floor(random()*candidates.length)];
      result.weapons.push({name:weapon.name,source:weapon.source,orbit:id,adept:isAdept(weapon)});
      owned.add(key(weapon.name));
    }
  }
  const xp=scale(150000,state.elapsedSeconds);
  if(xp)result.rewards.XP=xp;
  const tokens=result.guaranteedTokens+result.crateTokens+result.engramTokens;
  if(tokens)result.rewards["Weapon Token"]=tokens;
  return result;
}
