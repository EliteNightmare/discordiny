import {CACHE_ADEPT_CHANCE,COMPLETE_NORMAL_ADEPT_CHANCE,EMPTY_WEAPON_SLOT_TOKENS} from "../../shared/weapon-tokens.ts";
import type {WeeklyWeapon} from "../../shared/weekly-caches.ts";
import {OWNED_NAME_SQL,sqliteNameKeys,readPoolOwnership} from "./weapon-ownership.ts";

export type CacheCatalogRow={name:string;source:string|null;rarity:string|null};
const suffix=/\s*\((Adept|Timelost|Harrowed)\)\s*$/i;
const normalize=(name:string)=>name.trim().toLowerCase();

// Mirror the Vault's weapon families, including explicit named raid variants
// and synthetic Adepts for catalogues with only a legendary base weapon.
export function cacheWeaponPool(rows:readonly CacheCatalogRow[]):WeeklyWeapon[] {
  const families=new Map<string,{name:string;source:string;special:string;legendary:boolean}>();
  for(const row of rows){
    if(!row.source?.trim()||!row.name.trim())continue;
    const source=normalize(row.source),raw=row.name.trim(),match=raw.match(suffix);
    if(source==="elivagar")continue;
    const name=raw.replace(suffix,"").trim(),key=source+"\0"+normalize(name);
    if(!name)continue;
    const family=families.get(key)??{name,source,special:"Adept",legendary:false};
    if(!match){family.name=name;family.legendary=normalize(row.rarity??"")==="legendary";}
    else {family.special=match[1][0].toUpperCase()+match[1].slice(1).toLowerCase();}
    families.set(key,family);
  }
  return [...families.values()].filter(f=>f.legendary).flatMap(f=>[
    {name:f.name,source:f.source,adept:false},
    {name:f.name+" ("+f.special+")",source:f.source,adept:true},
  ]);
}
export async function readCacheCollection(db:D1Database,user:number,sources:readonly string[]) {
  const catalog=await db.prepare("SELECT name,source,rarity FROM weapons WHERE source IN (SELECT value FROM json_each(?)) ORDER BY name").bind(JSON.stringify(sources)).all<CacheCatalogRow>();
  const pool=cacheWeaponPool(catalog.results??[]);
  const owned=await readPoolOwnership(db,user,pool,"catalog");
  const seen=new Set(owned.results.map(r=>normalize(r.weapon_name)));
  return pool.filter(w=>{const key=normalize(w.name);if(seen.has(key))return false;seen.add(key);return true;});
}
export function rollCacheWeapons(pool:readonly WeeklyWeapon[],count:number,random=Math.random) {
  let remaining=[...pool];const weapons:WeeklyWeapon[]=[];let bonusTokens=0;
  for(let i=0;i<count;i++){
    const normal=remaining.filter(w=>!w.adept),adepts=remaining.filter(w=>w.adept);
    const eligible=normal.length
      ? (adepts.length&&random()<CACHE_ADEPT_CHANCE?adepts:normal)
      : (adepts.length&&random()<COMPLETE_NORMAL_ADEPT_CHANCE?adepts:[]);
    if(!eligible.length){bonusTokens+=EMPTY_WEAPON_SLOT_TOKENS;continue;}
    const weapon=eligible[Math.floor(random()*eligible.length)];
    weapons.push(weapon);remaining=remaining.filter(w=>normalize(w.name)!==normalize(weapon.name));
  }
  return {weapons,bonusTokens};
}
export function cacheOwnershipGuard(user:number,weapons:readonly WeeklyWeapon[]) {
  const keys=[...new Set(weapons.flatMap(w=>sqliteNameKeys(w.name)))];
  return keys.length?{sql:" AND NOT EXISTS(SELECT 1 FROM player_weapons WHERE user_id=? AND "+OWNED_NAME_SQL+" IN (SELECT value FROM json_each(?)))",params:[user,JSON.stringify(keys)] as (number|string)[]}
    :{sql:"",params:[]};
}
