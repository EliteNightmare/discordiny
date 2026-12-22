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
