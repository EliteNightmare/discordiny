import {WEAPON_TOKEN,WEAPON_TOKEN_COST} from "../../shared/weapon-tokens.ts";
import {CACHE_KINDS} from "../../shared/pinnacle-caches.ts";
import {cacheWeaponSources} from "./pinnacle-caches.ts";
import {cacheWeaponPool,cacheOwnershipGuard,type CacheCatalogRow} from "./cache-weapons.ts";

const eligibleSources=new Set(CACHE_KINDS.flatMap(cacheWeaponSources).filter(Boolean));
export function isTokenWeaponSource(source:string){return eligibleSources.has(source);}

const initialized=new WeakSet<D1Database>();
// A database-wide migration credits every previously earned, unredeemed
// weekly choice exactly once, including choices from older weeks.
export async function ensureWeaponTokenMigration(db:D1Database) {
  if(initialized.has(db))return;
  try {
    if(await db.prepare("SELECT 1 FROM weapon_token_migrations WHERE id='weekly_choices_v1'").first()){
      initialized.add(db);return;
    }
  }catch{/* fresh database */}
  const run=crypto.randomUUID();
  const guard="EXISTS(SELECT 1 FROM weapon_token_migrations WHERE id='weekly_choices_v1' AND run=?)";
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS weekly_cache_claims (
      user_id INTEGER NOT NULL,week_start INTEGER NOT NULL,kind TEXT NOT NULL,token TEXT NOT NULL UNIQUE,
      receipt TEXT NOT NULL,choice_token TEXT UNIQUE,choice_receipt TEXT,
      PRIMARY KEY(user_id,week_start,kind))`),
    db.prepare("CREATE TABLE IF NOT EXISTS weapon_token_migrations(id TEXT PRIMARY KEY,run TEXT NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS weapon_token_purchases(id TEXT PRIMARY KEY,user_id INTEGER NOT NULL,weapon_name TEXT NOT NULL,cost INTEGER NOT NULL)"),
    db.prepare("INSERT OR IGNORE INTO weapon_token_migrations VALUES('weekly_choices_v1',?)").bind(run),
    db.prepare(`INSERT INTO player_currencies(user_id,currency_name,amount)
      SELECT user_id,?,COUNT(*)*8 FROM weekly_cache_claims WHERE choice_token IS NULL AND ${guard} GROUP BY user_id
      ON CONFLICT(user_id,currency_name) DO UPDATE SET amount=amount+excluded.amount`).bind(WEAPON_TOKEN,run),
    db.prepare("UPDATE weekly_cache_claims SET choice_token='weapon-token-conversion:'||token,choice_receipt=? WHERE choice_token IS NULL AND "+guard)
      .bind(JSON.stringify({label:"Converted legacy selection",rewards:{[WEAPON_TOKEN]:8},weapons:[]}),run),
  ]);
  initialized.add(db);
}
export async function weaponTokenBalance(db:D1Database,user:number) {
  await ensureWeaponTokenMigration(db);
  return Number((await db.prepare("SELECT amount FROM player_currencies WHERE user_id=? AND currency_name=?").bind(user,WEAPON_TOKEN).first<{amount:number}>())?.amount??0);
}

export async function purchaseTokenWeapon(db:D1Database,user:number,source:string,name:string) {
  if(!isTokenWeaponSource(source))return {error:"This activity pool is not eligible for Weapon Tokens.",status:400} as const;
  await ensureWeaponTokenMigration(db);
  const catalog=await db.prepare("SELECT name,source,rarity FROM weapons WHERE source=? ORDER BY name").bind(source).all<CacheCatalogRow>();
  const weapon=cacheWeaponPool(catalog.results??[]).find(w=>w.name===name);
  if(!weapon)return {error:"This weapon is not available for Weapon Tokens.",status:400} as const;
  const cost=WEAPON_TOKEN_COST[weapon.adept?"adept":"normal"],id=crypto.randomUUID();
  const ownership=cacheOwnershipGuard(user,[weapon]);
  const guard="EXISTS(SELECT 1 FROM weapon_token_purchases WHERE id=?)";
  const results=await db.batch([
    db.prepare("INSERT INTO weapon_token_purchases(id,user_id,weapon_name,cost) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM player_currencies WHERE user_id=? AND currency_name=? AND amount>=?)"+ownership.sql)
      .bind(id,user,weapon.name,cost,user,WEAPON_TOKEN,cost,...ownership.params),
    db.prepare("UPDATE player_currencies SET amount=amount-? WHERE user_id=? AND currency_name=? AND "+guard).bind(cost,user,WEAPON_TOKEN,id),
    db.prepare("INSERT INTO player_weapons(user_id,weapon_name,masterwork) SELECT ?,?,0 WHERE "+guard).bind(user,weapon.name,id),
    db.prepare("SELECT amount FROM player_currencies WHERE user_id=? AND currency_name=?").bind(user,WEAPON_TOKEN),
  ]);
  const balance=Number((results[3].results?.[0] as {amount?:number}|undefined)?.amount??0);
  if(!results[0].meta.changes)return {error:balance<cost?"Not enough Weapon Tokens.":"Weapon already owned.",status:409,balance} as const;
  return {success:true,weapon:weapon.name,cost,balance} as const;
}
