// Display potential Beta reward types, not rolled quantities. Weapon rewards
// remain conditional on a populated pool, ownership and the actual roll.
const rewards:Record<string,readonly string[]>={
  solo_ops:["Glimmer","Enhancement Core","XP","Weapon"],
  fireteam_ops:["Glimmer","Armor Plating","Enhancement Core","Enhancement Prism","XP","Weapon"],
  arena_ops:["Enhancement Prism","Ascendant Shard","Ascendant Alloy","XP","Weapon"],
  infiltration:["Glimmer","Pinnacle Cipher","Ascendant Alloy","XP","Weapon"],
  showdown:["Glimmer","Pinnacle Cipher","Enhancement Prism","Ascendant Shard","XP","Weapon"],
  daily_showdown:["Glimmer","Pinnacle Cipher","Enhancement Prism","Ascendant Shard","XP","Weapon"],
  crawl:["Glimmer","Pinnacle Cipher","Armor Plating","Ascendant Shard","Ascendant Alloy","XP","Weapon"],
  exploration:["Glimmer","Enhancement Core","Enhancement Prism","Ascendant Shard","Ascendant Alloy","XP","Weapon"],
};
// Base budget: featured runs double all materials, but not XP.
export function endgameFeaturedMaterial(type:"raid"|"dungeon",featured=false){
  return !featured?null:type==="raid"?{name:"Ascendant Alloy",amount:15}:{name:"Ascendant Shard",amount:10};
}
export function betaEndgameCompletionBudget(type:"raid"|"dungeon",featured=false,encounters=1):{rewards:Record<string,number>;xp:number}{
  const material=endgameFeaturedMaterial(type,featured);
  const bonus=material?{[material.name]:material.amount*encounters}:{};
  return type==="raid"
    ? {rewards:{"Glimmer":25000,...bonus,"Spoils of Conquest":10000,"Enhancement Core":75,"Enhancement Prism":50},xp:75000}
    : {rewards:{"Glimmer":40000,"Armor Plating":6000,"Synthweave":8000,"Enhancement Core":50,"Enhancement Prism":25,...bonus},xp:30000};
}
export function activityRewardNames(type:string,featured=false):readonly string[]{
  if(type==="raid"||type==="dungeon")return [...Object.keys(betaEndgameCompletionBudget(type,featured).rewards),"XP","Weapon"];
  return Object.prototype.hasOwnProperty.call(rewards,type)?rewards[type]:[];
}
