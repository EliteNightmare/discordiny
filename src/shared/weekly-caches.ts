import { CACHE_DEFINITIONS, type CacheKind, type CacheObjectiveKey } from "./pinnacle-caches.ts";
export const WEEK_MS=7*86400000;
const RESET_ANCHOR=Date.UTC(1970,0,6,17);
export function weeklyCacheStart(now:number) {
  return RESET_ANCHOR+Math.floor((now-RESET_ANCHOR)/WEEK_MS)*WEEK_MS;
}
export const BETA_TRACKER_NOTICE="Beta: Destiny 2 tracker availability is not confirmed. Weekly caches may not be fully completable while tracking is unavailable.";
export const WEEKLY_ADEPT_CHANCE=.25;
export const WEEKLY_WEAPON_COUNT=3;
export const WEEKLY_REWARD_MULTIPLIER=5;
export type WeeklyObjectiveKey=CacheObjectiveKey|"daily_showdown";
type WebsiteObjective={key:WeeklyObjectiveKey;label:string;required:number;count:"total"|"unique"};
type GameObjective={key:string;categories:string[];label:string;required:number};
type WeeklyDefinition={name:string;icon:string;website:WebsiteObjective[];game:GameObjective[]};
export const WEEKLY_DEFINITIONS:Record<CacheKind,WeeklyDefinition>={
  raid:{name:"Weekly Raid Cache",icon:"RaidCacheBundle.png",website:[
    {key:"raid",label:"Raid clears",required:7,count:"total"},
    {key:"raid",label:"Different raids",required:5,count:"unique"},
  ],game:[{key:"raid",categories:["raid"],label:"Destiny 2 raid clear",required:1}]},
  dungeon:{name:"Weekly Dungeon Cache",icon:"DungeonCacheBundle.png",website:[
    {key:"dungeon",label:"Dungeon clears",required:12,count:"total"},
    {key:"dungeon",label:"Different dungeons",required:7,count:"unique"},
  ],game:[{key:"dungeon",categories:["dungeon"],label:"Destiny 2 dungeon clear",required:1}]},
  vanguard:{name:"Weekly Vanguard Cache",icon:"VanguardCacheBundle.png",website:[
    {key:"solo_ops",label:"Solo Ops clears",required:10,count:"total"},
    {key:"fireteam_ops",label:"Fireteam Ops clears",required:15,count:"total"},
    {key:"arena_ops",label:"Arena Ops clears",required:8,count:"total"},
  ],game:[
    {key:"vanguard",categories:["solo_ops","fireteam_ops","arena_ops"],label:"Destiny 2 Vanguard Ops clears",required:10},
  ]},
  pinnacle:{name:"Weekly Pinnacle Cache",icon:"PinnacleCacheBundle.png",website:[
    {key:"infiltration",label:"Infiltration clears",required:10,count:"total"},
    {key:"showdown",label:"Regular Pinnacle Showdown clears",required:7,count:"total"},
    {key:"daily_showdown",label:"Daily Showdown clears",required:2,count:"total"},
    {key:"crawl_secret",label:"Successful Crawl secrets",required:15,count:"total"},
  ],game:[{key:"pinnacle",categories:["infiltration","showdown","daily_showdown","crawl"],label:"Destiny 2 Pinnacle clears",required:7}]},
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
export type WeeklyEligibleActivity={name:string;category:string;difficulties:string[]};
export type WeeklyProgress={
  kind:CacheKind;weekStart:number;website:{key:WeeklyObjectiveKey;count:"total"|"unique";label:string;required:number;completed:number;completedActivities?:string[]}[];
  inGame:{key:string;label:string;required:number;completed:number;eligibleActivities:WeeklyEligibleActivity[]}[];ready:boolean;
  receipt:WeeklyReward|null;choice:WeeklyChoice|null;choiceReceipt:WeeklyChoiceReceipt|null;
};
// Lightweight current-week objective snapshot, without expensive reward
// receipts, pending choices or weapon ownership/catalogue reads.
export type WeeklyPinnedProgress=Pick<WeeklyProgress,"kind"|"weekStart"|"website"|"inGame"|"ready">&{opened:boolean;choiceRedeemed:boolean};
export type WeeklyPending={kind:CacheKind;weekStart:number;receipt:WeeklyReward;choice:WeeklyChoice};
export type WeeklyStatus={weekStart:number;resetAt:number;trackerAvailable:boolean;caches:WeeklyProgress[];pending:WeeklyPending[]};
export function weeklyRewardRanges(kind:CacheKind) {
  const d=CACHE_DEFINITIONS[kind];
  return { "Lumia Leaves":[d.leaves*WEEKLY_REWARD_MULTIPLIER,d.leaves*WEEKLY_REWARD_MULTIPLIER], ...Object.fromEntries(Object.entries({...d.currencies,...d.upgrades,XP:d.xp}).map(([name,[min,max]])=>[name,[min*WEEKLY_REWARD_MULTIPLIER,max*WEEKLY_REWARD_MULTIPLIER]])) } as Record<string,[number,number]>;
}
