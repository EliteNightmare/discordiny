import {WEAPON_TOKEN,WEAPON_TOKEN_COST,TOKEN_STORE_OFFERS,type TokenStoreReceipt,type TokenWeaponCategory} from "../../shared/weapon-tokens.ts";
import {VAULT_CATEGORIES} from "../../shared/vault-categories.ts";
import {cacheWeaponPool,cacheOwnershipGuard,type CacheCatalogRow} from "./cache-weapons.ts";

// Use the very same category definitions as the Vault. Only explicitly
// priced categories are eligible; Daily Showdowns are excluded within Pinnacle.
const sourcePrices=new Map<string,typeof WEAPON_TOKEN_COST[TokenWeaponCategory]>();
const excludedSources=new Set<string>();
for(const category of VAULT_CATEGORIES){
  const priced=Object.prototype.hasOwnProperty.call(WEAPON_TOKEN_COST,category.slug);
  const prices=priced?WEAPON_TOKEN_COST[category.slug as TokenWeaponCategory]:undefined;
  const activities=category.activities??[];
  for(const activity of activities){
    if(!prices||activity.group==="Daily Showdowns")excludedSources.add(activity.weaponSource);
    else sourcePrices.set(activity.weaponSource,prices);
  }
  if(category.directSource){
    if(prices)sourcePrices.set(category.directSource,prices);
    else excludedSources.add(category.directSource);
  }
}
for(const source of excludedSources)sourcePrices.delete(source);
export function tokenWeaponPrices(source:string){return sourcePrices.get(source);}
export function isTokenWeaponSource(source:string){return sourcePrices.has(source);}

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
  const prices=tokenWeaponPrices(source);
  if(!prices)return {error:"This activity pool is not eligible for Weapon Tokens.",status:400} as const;
  await ensureWeaponTokenMigration(db);
  const catalog=await db.prepare("SELECT name,source,rarity FROM weapons WHERE source=? ORDER BY name").bind(source).all<CacheCatalogRow>();
  const weapon=cacheWeaponPool(catalog.results??[]).find(w=>w.name===name);
  if(!weapon)return {error:"This weapon is not available for Weapon Tokens.",status:400} as const;
  const cost=prices[weapon.adept?"adept":"normal"],id=crypto.randomUUID();
  const ownership=cacheOwnershipGuard(user,[weapon]);
  const guard="EXISTS(SELECT 1 FROM weapon_token_purchases WHERE id=?)";
  const results=await db.batch([
    db.prepare("INSERT INTO weapon_token_purchases(id,user_id,weapon_name,cost) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM player_currencies WHERE user_id=? AND currency_name=? AND amount>=?)"+ownership.sql)
      .bind(id,user,weapon.name,cost,user,WEAPON_TOKEN,cost,...ownership.params),
    db.prepare("UPDATE player_currencies SET amount=amount-? WHERE user_id=? AND currency_name=? AND "+guard).bind(cost,user,WEAPON_TOKEN,id),
    db.prepare("INSERT INTO player_weapons(user_id,weapon_name,masterwork) SELECT ?,?,0 WHERE "+guard).bind(user,weapon.name,id),
    db.prepare("SELECT amount FROM player_currencies WHERE user_id=? AND currency_name=?").bind(user,WEAPON_TOKEN),
    // Publish only committed purchases, under the same unique guard as payment and ownership.
    db.prepare("INSERT INTO global_activity_feed(user_id,activity_name,activity_type,result,weapon_name,weapon_adept) SELECT ?,'Vault · Weapon Tokens','weapon_purchase','PURCHASE',?,? WHERE "+guard)
      .bind(user,weapon.name,weapon.adept?1:0,id),
  ]);
  const balance=Number((results[3].results?.[0] as {amount?:number}|undefined)?.amount??0);
  if(!results[0].meta.changes)return {error:balance<cost?"Not enough Weapon Tokens.":"Weapon already owned.",status:409,balance} as const;
  return {success:true,weapon:weapon.name,cost,balance} as const;
}

const tokenStoreInitialized=new WeakSet<D1Database>();
async function ensureTokenStore(db:D1Database) {
  await ensureWeaponTokenMigration(db);
  if(tokenStoreInitialized.has(db))return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS weapon_token_material_exchanges (
    id TEXT PRIMARY KEY,user_id INTEGER NOT NULL,material_name TEXT NOT NULL,
    cost INTEGER NOT NULL,amount INTEGER NOT NULL
  )`).run();
  tokenStoreInitialized.add(db);
}

// The offer identifier is the only client input. Prices and quantities
// are resolved from the server's catalogue, not supplied by the browser.
export async function exchangeTokenMaterial(db:D1Database,user:number,offerId:unknown) {
  const offer=TOKEN_STORE_OFFERS.find(item=>item.id===offerId);
  if(!offer)return {error:"Invalid Token Store offer.",status:400} as const;
  await ensureTokenStore(db);
  const id=crypto.randomUUID();
  const guard="EXISTS(SELECT 1 FROM weapon_token_material_exchanges WHERE id=?)";
  // D1 executes the batch as one transaction, including competition with
  // Vault weapon purchases and other simultaneous material exchanges.
  const results=await db.batch([
    db.prepare(`INSERT INTO weapon_token_material_exchanges(id,user_id,material_name,cost,amount)
      SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM player_currencies
      WHERE user_id=? AND currency_name=? AND amount>=?)`)
      .bind(id,user,offer.material,offer.cost,offer.amount,user,WEAPON_TOKEN,offer.cost),
    db.prepare("UPDATE player_currencies SET amount=amount-? WHERE user_id=? AND currency_name=? AND "+guard)
      .bind(offer.cost,user,WEAPON_TOKEN,id),
    db.prepare(`INSERT INTO player_upgrade_materials(user_id,material_name,amount) SELECT ?,?,? WHERE ${guard}
      ON CONFLICT(user_id,material_name) DO UPDATE SET amount=player_upgrade_materials.amount+excluded.amount`)
      .bind(user,offer.material,offer.amount,id),
    db.prepare("SELECT amount FROM player_currencies WHERE user_id=? AND currency_name=?").bind(user,WEAPON_TOKEN),
    db.prepare("SELECT amount FROM player_upgrade_materials WHERE user_id=? AND material_name=?").bind(user,offer.material),
  ]);
  const balance=Number((results[3].results?.[0] as {amount?:number}|undefined)?.amount??0);
  if(!results[0].meta.changes)return {error:"Not enough Weapon Tokens.",status:409,balance} as const;
  const materialBalance=Number((results[4].results?.[0] as {amount?:number}|undefined)?.amount??0);
  return {success:true,offerId:offer.id,material:offer.material,amount:offer.amount,cost:offer.cost,balance,materialBalance} satisfies TokenStoreReceipt;
}
