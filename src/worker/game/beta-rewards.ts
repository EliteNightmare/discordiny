import { rollVanguardRewards, type VanguardActivityType } from "./vanguard.ts";

// Shared by the Beta completion route and the tracker sandbox. Production
// retains its original reward engine.
export function rollBetaVanguardRewards(type:VanguardActivityType){
  const result=rollVanguardRewards(type);
  const rewards=result.rewards;
  delete rewards["Lumia Leaves"];
  if(type==="solo_ops"){
    rewards["Enhancement Core"]*=2;
    delete rewards["Enhancement Prism"];
  }else if(type==="fireteam_ops"){
    rewards["Enhancement Prism"]*=4;
    delete rewards["Ascendant Alloy"];
  }else{
    delete rewards["Synthweave"];
    delete rewards["Spoils of Conquest"];
    rewards["Enhancement Prism"]=50;
  }
  return result;
}

export function betaEndgameCompletionBudget(type:"raid"|"dungeon"):{
  rewards:Record<string,number>;xp:number
}{
  return type==="raid"
    ? {rewards:{"Glimmer":25000,"Synthweave":1000,"Spoils of Conquest":10000,"Enhancement Core":75,"Enhancement Prism":50},xp:75000}
    : {rewards:{"Glimmer":40000,"Armor Plating":6000,"Synthweave":8000,"Enhancement Core":50,"Enhancement Prism":25},xp:30000};
}
