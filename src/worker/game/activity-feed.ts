/** One completion event per run, with additional weapon drops as DROP events.
 * Keep completion statistics correct even when a run awards several weapons.
 */
type WeaponDrop = { dropped: boolean; name: string | null; adept: boolean };
type FeedRow = { result: "CLEAR" | "WIPE" | "DROP"; name: string | null; adept: number };

export function activityFeedRows(weapons: readonly WeaponDrop[], result: "CLEAR" | "WIPE" = "CLEAR"): FeedRow[] {
  const drops = weapons.filter(weapon => weapon.dropped && !!weapon.name);
  if (!drops.length) return [{result, name:null, adept:0}];
  return drops.map((weapon,index) => ({
    result:index===0?result:"DROP",
    name:weapon.name,
    adept:weapon.adept?1:0,
  }));
}

const DESTINY_PREFIX="destiny2_";
const EXPLORATION_PREFIX="exploration_claim:";
export const explorationFeedType=(claimId:string)=>EXPLORATION_PREFIX+claimId;
const isExplorationType=(type:string)=>type==="exploration"||type.startsWith(EXPLORATION_PREFIX);
// Preserve category and DROP semantics while identifying origin without a
// schema migration or risking a new D1 dependency in the payout transaction.
export const destinyFeedType=(category:string)=>DESTINY_PREFIX+(category==="daily_showdown"?"showdown":category);
type FeedOriginRow={user_id:number;activity_name:string;activity_type:string;result:string;weapon_name:string|null;created_at:string};
type PaidOrigin={user_id:number;paid_at:string;name:string;category:string;weapon:string};
const timestamp=(value:string)=>Date.parse(value.replace(" ","T")+(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)?"":"Z"));
export function describeFeedOrigin(event:FeedOriginRow,legacy:readonly PaidOrigin[]=[]){
  if(event.activity_type.startsWith(EXPLORATION_PREFIX))return {activityType:"exploration",origin:"discordiny" as const,bundleId:event.activity_type.slice(EXPLORATION_PREFIX.length)};
  if(event.activity_type.startsWith(DESTINY_PREFIX))return {activityType:event.activity_type.slice(DESTINY_PREFIX.length),origin:"destiny2" as const};
  // Compatibility for pre-marker announcements. Require a paid receipt with
  // exactly the same owner, category, activity and weapon near the feed write.
  const matches=event.result==="DROP"&&!!event.weapon_name&&legacy.some(row=>
    row.user_id===event.user_id&&row.name===event.activity_name&&row.weapon===event.weapon_name&&
    (row.category==="daily_showdown"?"showdown":row.category)===event.activity_type&&
    Math.abs(timestamp(row.paid_at)-timestamp(event.created_at))<=10000);
  return {activityType:event.activity_type,origin:matches?"destiny2" as const:"discordiny" as const};
}
export async function recentPaidFeedOrigins(db:D1Database,events:readonly FeedOriginRow[]):Promise<PaidOrigin[]> {
  const ids=[...new Set(events.filter(e=>e.result==="DROP"&&!!e.weapon_name&&!e.activity_type.startsWith(DESTINY_PREFIX)&&!isExplorationType(e.activity_type)).map(e=>e.user_id))];
  if(!ids.length)return [];
  try{
    // Bounded to the users represented by today's public feed. The receipt
    // remains private; only the derived origin is sent in the API response.
    const rows=await db.prepare(`SELECT p.user_id,p.paid_at,p.category,
      json_extract(p.payload,'$.rule.name') AS name,json_extract(d.value,'$.name') AS weapon
      FROM d2_tracker_payouts p JOIN json_each(p.payload,'$.drops') d
      WHERE p.user_id IN (SELECT value FROM json_each(?))
      AND p.paid_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now','start of day','-15 seconds')`)
      .bind(JSON.stringify(ids)).all<PaidOrigin>();
    return rows.results;
  }catch{return [];} // Optional legacy enrichment must not prevent the public feed.
}
