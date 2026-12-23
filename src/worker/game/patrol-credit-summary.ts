import type {PatrolCredit} from "../../shared/patrol-exploration.ts";
// The owner simulator reads at most ten aggregate rows (nine destinations plus general-only time). It never consumes
// real credits or scans individual PGCRs on page load.
export async function readPatrolCredits(db:D1Database,user:number):Promise<PatrolCredit[]>{
  try{return (await db.prepare("SELECT destination,seconds,cycles,reports FROM d2_patrol_credit_totals WHERE user_id=?").bind(user).all<PatrolCredit>()).results;}
  catch(e){if(String(e).includes("no such table"))return [];throw e;}
}
