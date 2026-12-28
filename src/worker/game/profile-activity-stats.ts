import type {PlayerActivityStats} from "../../shared/player-profile.ts";

// Use the existing per-day aggregate shared by the private and public profile.
// Legacy installations still compute the same distinct-run statistics.
export async function readProfileActivityStats(db:D1Database,user:number):Promise<PlayerActivityStats|null>{
  try{
    return await db.prepare(`SELECT COALESCE(SUM(runs),0) AS runs,
      COUNT(CASE WHEN day <> '' AND runs > 0 THEN 1 END) AS activeDays,
      COALESCE(SUM(activity_seconds),0) AS activitySeconds
      FROM player_activity_daily_stats WHERE user_id = ?`).bind(user).first<PlayerActivityStats>();
  }catch(error){
    if(!String(error).includes("no such table: player_activity_daily_stats"))throw error;
    return db.prepare(`SELECT COUNT(*) AS runs, COUNT(DISTINCT date(created_at)) AS activeDays,
      COALESCE(SUM(CASE WHEN activity_type='raid' THEN 60 WHEN activity_type='dungeon' THEN 30 ELSE 0 END),0) AS activitySeconds
      FROM (SELECT DISTINCT activity_type,activity_name,result,created_at FROM global_activity_feed
      WHERE user_id=? AND activity_type IN ('raid','dungeon','strike','nightfall','gm','solo_ops','fireteam_ops','arena_ops','infiltration','showdown','crawl','pinnacle')
      AND UPPER(result) IN ('CLEAR','WIPE'))`).bind(user).first<PlayerActivityStats>();
  }
}
