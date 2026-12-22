// Preview-only types and arithmetic. Never used by the live exploration claim.
export type OrbitId="inner"|"central"|"outer";
export type OrbitDestination={name:string;source:string};
export type OrbitDefinition={
  id:OrbitId;name:string;level:number;
  destinations:OrbitDestination[];
  materialMultiplier:number;
  weaponRollsPerInterval:number;
};
export type OrbitBaseReward={name:string;maximum:number;minLevel:number};
export type OrbitConceptData={
  level:number;orbits:OrbitDefinition[];baseRewards:OrbitBaseReward[];
  capHours:number;weaponHours:number;tokenHours:number;
};
export type OrbitPreviewState={level:number;elapsedHours:number};
export type OrbitPreviewReward={
  orbit:OrbitDefinition|null;destinations:OrbitDestination[];
  resources:Record<string,number>;weaponRolls:number;tokens:number;bonusChance:number;
};
const boundedHours=(data:OrbitConceptData,hours:number)=>Math.max(0,Math.min(data.capHours,Number.isFinite(hours)?hours:0));
const safeLevel=(level:number)=>Math.max(0,Math.floor(Number.isFinite(level)?level:0));
export function createOrbitPreview(data:OrbitConceptData,level=data.level,hours=16):OrbitPreviewState{
  return {level:safeLevel(level),elapsedHours:boundedHours(data,hours)};
}
export function changeOrbitPreviewLevel(state:OrbitPreviewState,level:number):OrbitPreviewState{
  // Advancing the orbit never resets the shared exploration timer.
  return {...state,level:safeLevel(level)};
}
export function advanceOrbitPreview(data:OrbitConceptData,state:OrbitPreviewState,hours:number):OrbitPreviewState{
  return {...state,elapsedHours:boundedHours(data,state.elapsedHours+Math.max(0,Number.isFinite(hours)?hours:0))};
}
export function summarizeOrbitPreview(data:OrbitConceptData,state:OrbitPreviewState):OrbitPreviewReward{
  const unlocked=data.orbits.filter(orbit=>state.level>=orbit.level);
  const orbit=unlocked[unlocked.length-1]??null;
  const destinations=unlocked.flatMap(tier=>tier.destinations);
  const hours=boundedHours(data,state.elapsedHours);
  const resources:Record<string,number>={};
  if(orbit){
    for(const reward of data.baseRewards){
      if(state.level<reward.minLevel)continue;
      // Preserve the live game's XP rate and material unlock levels in this proposal.
      const multiplier=reward.name==="XP"?1:orbit.materialMultiplier;
      const amount=Math.floor(reward.maximum*multiplier*hours/data.capHours);
      if(amount>0)resources[reward.name]=amount;
    }
  }
  return {
    orbit,destinations,resources,
    weaponRolls:orbit?Math.floor(hours/data.weaponHours)*orbit.weaponRollsPerInterval:0,
    tokens:orbit?Math.floor(hours/data.tokenHours):0,
    bonusChance:orbit&&hours<data.capHours?Math.pow((hours%data.weaponHours)/data.weaponHours,4):0,
  };
}
