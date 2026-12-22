import type {CrateKind,CrateRarity,OrbitId} from "../../shared/orbit-concept";

export const EXPLORATION_ICON_BASE="https://assets.discordiny.com/icons/exploration/";
export const EXPLORATION_CRATE_NAMES:Record<CrateKind,string>={
  weapon:"Weapon Material Crate",
  currency:"Currency Crate",
  armor:"Armor Material Crate",
  random:"Random Material Crate",
};
const icon=(name:string)=>EXPLORATION_ICON_BASE+encodeURIComponent(name+".png");
export const getExplorationCrateIcon=(rarity:CrateRarity,kind:CrateKind)=>icon(rarity.toUpperCase()+" "+EXPLORATION_CRATE_NAMES[kind]);
export const getExplorationEngramIcon=(id:OrbitId)=>icon(id[0].toUpperCase()+id.slice(1)+" Engram");

// A bulk claim opens one representative item of the best rarity actually
// collected instead of playing thousands of identical animations.
export function getExplorationOpeningVisual(stock:import("../../shared/orbit-concept").OrbitStock){
  for(const rarity of ["legendary","rare","uncommon"] as const){
    const kinds=["weapon","currency","armor","random"] as const;
    const kind=kinds.reduce((best,candidate)=>stock.crates[rarity][candidate]>stock.crates[rarity][best]?candidate:best);
    if(stock.crates[rarity][kind]>0)return {type:"crate" as const,tone:rarity,url:getExplorationCrateIcon(rarity,kind)};
  }
  for(const id of ["outer","central","inner"] as const){
    if(stock.engrams[id]>0)return {type:"engram" as const,tone:id,url:getExplorationEngramIcon(id)};
  }
  return {type:"token" as const,tone:"token",url:null};
}
