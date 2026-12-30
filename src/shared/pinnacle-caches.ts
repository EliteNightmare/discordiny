import {WEAPON_TOKEN} from "./weapon-tokens.ts";
export const CACHE_KINDS = ["raid", "dungeon", "vanguard", "pinnacle"] as const;
export type CacheKind = typeof CACHE_KINDS[number];
export type CacheObjectiveKey = "raid" | "dungeon" | "solo_ops" | "fireteam_ops" | "arena_ops" | "infiltration" | "showdown" | "crawl_secret";
type Range = readonly [number, number];
type CacheDefinition = {
  name: string;
  icon: string;
  objectives: readonly { key: CacheObjectiveKey; label: string; required: number }[];
  leaves: number;
  weaponCount: number;
  currencies: Record<string, Range>;
  upgrades: Record<string, Range>;
  xp: Range;
};
export const CACHE_DEFINITIONS: Record<CacheKind, CacheDefinition> = {
  raid: {
    name: "Raid Cache", icon: "RaidCache.png",
    objectives: [{ key: "raid", label: "Raids", required: 3 }],
    leaves: 500, weaponCount:1, currencies: {"Spoils of Conquest":[20000,30000], Glimmer:[40000,60000]}, upgrades:{"Ascendant Shard":[1000,1000],"Ascendant Alloy":[1000,1000]}, xp:[120000,180000],
  },
  dungeon: {
    name: "Dungeon Cache", icon: "DungeonCache.png",
    objectives: [{ key: "dungeon", label: "Dungeons", required: 3 }],
    leaves: 250, weaponCount:1, currencies: {"Armor Plating":[12000,18000], Synthweave:[16000,24000], Glimmer:[80000,120000]}, upgrades:{}, xp:[80000,120000],
  },
  vanguard: {
    name: "Vanguard Cache", icon: "VanguardCache.png",
    objectives: [
      {key:"solo_ops",label:"Solo Ops",required:3},
      {key:"fireteam_ops",label:"Fireteam Ops",required:7},
      {key:"arena_ops",label:"Arena Ops",required:3},
    ],
    leaves:500, weaponCount:1, currencies:{Glimmer:[80000,120000]},
    upgrades:{"Enhancement Core":[150,225],"Enhancement Prism":[100,150],"Ascendant Shard":[30,45],"Ascendant Alloy":[50,75]},
    xp:[75000,100000],
  },
  pinnacle: {
    name: "Pinnacle Cache", icon: "PinnacleCache.png",
    objectives: [
      {key:"infiltration",label:"Infiltrations",required:2},
      {key:"showdown",label:"Pinnacle Showdown",required:1},
      {key:"crawl_secret",label:"Crawl Secret",required:1},
    ],
    leaves:350, weaponCount:1, currencies:{Glimmer:[60000,90000],"Pinnacle Cipher":[50,80],"Armor Plating":[6000,9000],Synthweave:[8000,12000]}, upgrades:{}, xp:[75000,100000],
  },
};
export type CacheProgress = {
  day: number;
  kind: CacheKind;
  completed: string[];
  objectives: { key: CacheObjectiveKey; label: string; required: number; completed: { id: string; name: string }[] }[];
  completedCount: number;
  requiredCount: number;
  ready: boolean;
  claimed: boolean;
};
export function isCacheKind(value: unknown): value is CacheKind {
  return typeof value === "string" && (CACHE_KINDS as readonly string[]).includes(value);
}
export function cacheKindFromFeedType(value: string): CacheKind | undefined {
  const kind = value.endsWith("_cache") ? value.slice(0,-6).replace(/^weekly_/,"") : undefined;
  return isCacheKind(kind) ? kind : undefined;
}
export function cacheFeedIsWeekly(value:string):boolean {return value.startsWith("weekly_")&&!!cacheKindFromFeedType(value);}
export function cacheRewardNames(kind: CacheKind): string[] {
  const def = CACHE_DEFINITIONS[kind];
  return ["Lumia Leaves", ...Object.keys(def.currencies), ...Object.keys(def.upgrades), ...(def.xp[1] ? ["XP"] : []), "Weapon", WEAPON_TOKEN];
}
