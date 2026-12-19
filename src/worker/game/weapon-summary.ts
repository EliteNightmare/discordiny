import { MASTERWORK_POWER } from "./power.ts";
export type WeaponSummary = {owned:number;power:number;masterworked:number};

// D1 triggers maintain the aggregate in the same transaction as each inventory mutation.
export async function readWeaponSummary(db:D1Database,userId:number,maxMasterwork:number):Promise<WeaponSummary> {
  try {
    const row=await db.prepare("SELECT owned,power,masterworked FROM player_weapon_summary WHERE user_id=?").bind(userId).first<WeaponSummary>();
    if(row)return row;
  } catch(error) {
    if(!String(error).includes("no such table: player_weapon_summary"))throw error;
  }
  // Existing deployments without the manual SQL, or a brand-new player with no summary, remain compatible.
  return await db.prepare(`SELECT COUNT(*) AS owned,
    COALESCE(SUM(CASE WHEN LOWER(TRIM(COALESCE(w.rarity,'normal')))='adept' THEN 200 ELSE 100 END
      + MAX(0,COALESCE(p.masterwork,0))*${MASTERWORK_POWER}),0) AS power,
    COALESCE(SUM(CASE WHEN p.masterwork>=? THEN 1 ELSE 0 END),0) AS masterworked
    FROM player_weapons p LEFT JOIN weapons w ON w.name=p.weapon_name WHERE p.user_id=?`)
    .bind(maxMasterwork,userId).first<WeaponSummary>()??{owned:0,power:0,masterworked:0};
}
