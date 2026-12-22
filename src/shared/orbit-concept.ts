// Preview-only types and arithmetic. Never used by the live exploration claim.
export type OrbitId="inner"|"central"|"outer";
export type OrbitDefinition={
  id:OrbitId; name:string; level:number;
  destinations:{name:string;source:string}[];
  dailyRewards:Record<string,number>;
};
export type OrbitConceptData={level:number;orbits:OrbitDefinition[];capHours:number;weaponHours:number;tokenHours:number};
export type OrbitPreviewState={level:number;sharedHours:number;hours:Record<OrbitId,number>};
export type OrbitPreviewReward={resources:Record<string,number>;weaponRolls:number;tokens:number;byOrbit:{id:OrbitId;name:string;rolls:number;bonusChance:number}[]};
export function createOrbitPreview(data:OrbitConceptData,level=data.level,hours=16):OrbitPreviewState{
  const time=Math.max(0,Math.min(data.capHours,hours));
  return {level,sharedHours:time,hours:Object.fromEntries(data.orbits.map(orbit=>[orbit.id,level>=orbit.level?time:0])) as Record<OrbitId,number>};
}
export function changeOrbitPreviewLevel(data:OrbitConceptData,state:OrbitPreviewState,level:number):OrbitPreviewState{
  const nextLevel=Math.max(0,Math.floor(level)||0);
  return {...state,level:nextLevel,hours:Object.fromEntries(data.orbits.map(orbit=>[orbit.id,nextLevel>=orbit.level&&state.level>=orbit.level?state.hours[orbit.id]:0])) as Record<OrbitId,number>};
}
export function advanceOrbitPreview(data:OrbitConceptData,state:OrbitPreviewState,hours:number):OrbitPreviewState{
  const step=Math.max(0,hours);
  return {...state,sharedHours:Math.min(data.capHours,state.sharedHours+step),hours:Object.fromEntries(data.orbits.map(orbit=>[orbit.id,state.level>=orbit.level?Math.min(data.capHours,state.hours[orbit.id]+step):0])) as Record<OrbitId,number>};
}
export function orbitPreviewResources(data:OrbitConceptData,orbit:OrbitDefinition,hours:number):Record<string,number>{
  return Object.fromEntries(Object.entries(orbit.dailyRewards).map(([name,value])=>[name,Math.floor(value*Math.min(data.capHours,Math.max(0,hours))/data.capHours)]));
}
export function summarizeOrbitPreview(data:OrbitConceptData,state:OrbitPreviewState):OrbitPreviewReward{
  const resources:Record<string,number>={};
  const byOrbit=data.orbits.filter(orbit=>state.level>=orbit.level).map(orbit=>{
    const hours=state.hours[orbit.id];
    for(const [name,value] of Object.entries(orbitPreviewResources(data,orbit,hours))){
      if(value>0)resources[name]=(resources[name]??0)+value;
    }
    return {id:orbit.id,name:orbit.name,rolls:Math.floor(hours/data.weaponHours),bonusChance:Math.pow((hours%data.weaponHours)/data.weaponHours,4)};
  });
  return {resources,weaponRolls:byOrbit.reduce((sum,orbit)=>sum+orbit.rolls,0),tokens:Math.floor(state.sharedHours/data.tokenHours),byOrbit};
}
