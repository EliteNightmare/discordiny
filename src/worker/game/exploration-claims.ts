import {explorationFeedType} from "./activity-feed.ts";
import {WEAPON_TOKEN} from "../../shared/weapon-tokens.ts";
import {explorationWeaponTokens} from "../../shared/exploration-rewards.ts";

type ExplorationClaim={
  user:number;lastClaim:number;nowSeconds:number;zone:string;
  currencies:Record<string,number>;upgrades:Record<string,number>;
  xp:number;weapons:readonly {name:string;adept:boolean}[];
  tokenRewardsEnabled:boolean;
};

const initialized=new WeakSet<D1Database>();
async function ensureClaimGuard(db:D1Database){
  if(initialized.has(db))return;
  // Only one guard row per player, rather than a growing claim ledger.
  await db.prepare("CREATE TABLE IF NOT EXISTS exploration_claim_guards_v1(user_id INTEGER PRIMARY KEY,claim_id TEXT NOT NULL)").run();
  initialized.add(db);
}

export async function commitExplorationClaim(db:D1Database,claim:ExplorationClaim){
  const {user,lastClaim,nowSeconds,zone,currencies,upgrades,xp,weapons}=claim;
  if(!Number.isFinite(lastClaim)||lastClaim<0||nowSeconds-lastClaim<300)return false;
  await ensureClaimGuard(db);
  const id=crypto.randomUUID();
  const guard="EXISTS(SELECT 1 FROM exploration_claim_guards_v1 WHERE user_id=? AND claim_id=?)";
  const args=[user,id] as const;
  const writes:D1PreparedStatement[]=[
    db.prepare(`INSERT INTO exploration_claim_guards_v1(user_id,claim_id)
      SELECT ?,? WHERE EXISTS(SELECT 1 FROM player_cooldowns
        WHERE user_id=? AND activity='explore' AND timestamp=?)
      ON CONFLICT(user_id) DO UPDATE SET claim_id=excluded.claim_id`).bind(...args,user,lastClaim),
    db.prepare("UPDATE player_cooldowns SET timestamp=? WHERE user_id=? AND activity='explore' AND timestamp=? AND "+guard).bind(nowSeconds,user,lastClaim,...args),
  ];
  const currencyRewards={...currencies};
  // Derive the token grant from the server-validated elapsed timer, not from
  // a client or other reward calculation. Only Beta has this economy feature.
  delete currencyRewards[WEAPON_TOKEN];
  if(claim.tokenRewardsEnabled){
    const tokens=explorationWeaponTokens(nowSeconds-lastClaim);
    if(tokens>0)currencyRewards[WEAPON_TOKEN]=tokens;
  }
  for(const [name,amount] of Object.entries(currencyRewards)){
    if(amount<=0)continue;
    writes.push(db.prepare(`INSERT INTO player_currencies(user_id,currency_name,amount) SELECT ?,?,? WHERE ${guard}
      ON CONFLICT(user_id,currency_name) DO UPDATE SET amount=player_currencies.amount+excluded.amount`).bind(user,name,amount,...args));
  }
  for(const [name,amount] of Object.entries(upgrades)){
    if(amount<=0)continue;
    writes.push(db.prepare(`INSERT INTO player_upgrade_materials(user_id,material_name,amount) SELECT ?,?,? WHERE ${guard}
      ON CONFLICT(user_id,material_name) DO UPDATE SET amount=player_upgrade_materials.amount+excluded.amount`).bind(user,name,amount,...args));
  }
  if(xp>0)writes.push(db.prepare("UPDATE player_profiles SET exp=exp+?,updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND "+guard).bind(xp,user,...args));
  for(const weapon of weapons){
    writes.push(db.prepare(`INSERT INTO player_weapons(user_id,weapon_name,masterwork) SELECT ?,?,0 WHERE ${guard}
      ON CONFLICT(user_id,weapon_name) DO NOTHING`).bind(user,weapon.name,...args));
    writes.push(db.prepare(`INSERT INTO global_activity_feed(user_id,activity_name,activity_type,result,weapon_name,weapon_adept)
      SELECT ?,?,?,'DROP',?,? WHERE ${guard}`).bind(user,"Exploration: "+zone,explorationFeedType(id),weapon.name,weapon.adept?1:0,...args));
  }
  // The timer reset and all grants share a single transaction. Losing a
  // concurrent claim cannot credit anything, nor can a failed grant reset time.
  const results=await db.batch(writes);
  return results[0].meta.changes===1;
}
