import { CACHE_DEFINITIONS, type CacheKind, type CacheObjectiveKey } from "./pinnacle-caches.ts";
export const WEEK_MS=7*86400000;
const RESET_ANCHOR=Date.UTC(1970,0,6,17);
export function weeklyCacheStart(now:number) {
  return RESET_ANCHOR+Math.floor((now-RESET_ANCHOR)/WEEK_MS)*WEEK_MS;
}
export const WEEKLY_ADEPT_CHANCE=.25;
export const WEEKLY_WEAPON_COUNT=3;
export const WEEKLY_REWARD_MULTIPLIER=5;
type WebsiteObjective={key:CacheObjectiveKey;label:string;required:number;perDay?:boolean};
type WeeklyDefinition={name:string;icon:string;website:WebsiteObjective[];gameCategories:string[];gameLabel:string;gameRequired:number};
export const WEEKLY_DEFINITIONS:Record<CacheKind,WeeklyDefinition>={
  raid:{name:"Weekly Raid Cache",icon:"RaidCacheBundle.png",website:[{key:"raid",label:"Different raids",required:5}],gameCategories:["raid"],gameLabel:"Destiny 2 raids",gameRequired:3},
  dungeon:{name:"Weekly Dungeon Cache",icon:"DungeonCacheBundle.png",website:[{key:"dungeon",label:"Different dungeons",required:5}],gameCategories:["dungeon"],gameLabel:"Destiny 2 dungeons",gameRequired:3},
  vanguard:{name:"Weekly Vanguard Cache",icon:"VanguardCacheBundle.png",website:[{key:"solo_ops",label:"Different Solo Ops",required:7},{key:"fireteam_ops",label:"Different Fireteam Ops",required:14},{key:"arena_ops",label:"Different Arena Ops",required:7}],gameCategories:["solo_ops","fireteam_ops","arena_ops"],gameLabel:"Destiny 2 Vanguard Ops",gameRequired:7},
  pinnacle:{name:"Weekly Pinnacle Cache",icon:"PinnacleCacheBundle.png",website:[{key:"infiltration",label:"Infiltrations (one per activity per day)",required:5,perDay:true},{key:"showdown",label:"Different regular Pinnacle Showdowns",required:3},{key:"crawl_secret",label:"Different successful Crawl secrets",required:3}],gameCategories:["infiltration","showdown","crawl"],gameLabel:"Destiny 2 Pinnacle activities",gameRequired:5},
};
export const WEEKLY_BUNDLES={
  armory:{label:"Armory Bundle",currencies:{"Armor Plating":30000,Synthweave:40000,"Spoils of Conquest":50000},upgrades:{}},
  weapon:{label:"Weapon Bundle",currencies:{},upgrades:{"Enhancement Core":500,"Enhancement Prism":300,"Ascendant Shard":100,"Ascendant Alloy":150}},
  currency:{label:"Currency Bundle",currencies:{Glimmer:250000,"Lumia Leaves":1000,"Pinnacle Cipher":150},upgrades:{}},
} as const;
export type WeeklyBundleKey=keyof typeof WEEKLY_BUNDLES;
export type WeeklyWeapon={name:string;source:string;adept:boolean};
export type WeeklyReward={rewards:Record<string,number>;xp:number;weapons:WeeklyWeapon[]};
export type WeeklyChoice={mode:"adept"|"regular"|"bundle";weapons:WeeklyWeapon[];randomAvailable:boolean};
export type WeeklyChoiceReceipt={label:string;rewards:Record<string,number>;weapons:WeeklyWeapon[]};
export type WeeklyProgress={
  kind:CacheKind;weekStart:number;website:{key:CacheObjectiveKey;label:string;required:number;completed:number}[];
  inGame:{label:string;required:number;completed:number};ready:boolean;
  receipt:WeeklyReward|null;choice:WeeklyChoice|null;choiceReceipt:WeeklyChoiceReceipt|null;
};
export type WeeklyPending={kind:CacheKind;weekStart:number;receipt:WeeklyReward;choice:WeeklyChoice};
export type WeeklyStatus={weekStart:number;resetAt:number;trackerAvailable:boolean;caches:WeeklyProgress[];pending:WeeklyPending[]};
export function weeklyRewardRanges(kind:CacheKind) {
  const d=CACHE_DEFINITIONS[kind];
  return { "Lumia Leaves":[d.leaves*WEEKLY_REWARD_MULTIPLIER,d.leaves*WEEKLY_REWARD_MULTIPLIER], ...Object.fromEntries(Object.entries({...d.currencies,...d.upgrades,XP:d.xp}).map(([name,[min,max]])=>[name,[min*WEEKLY_REWARD_MULTIPLIER,max*WEEKLY_REWARD_MULTIPLIER]])) } as Record<string,[number,number]>;
}
