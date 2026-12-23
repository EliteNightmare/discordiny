import {processPatrolCredits,readPatrolStatus,savePatrolLink} from "./game/patrol-credits.ts";
import {PATROL_MODE} from "../shared/patrol-exploration.ts";
import type { Context,Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { readPayoutStatus,updatePayoutSettings,processTrackerPayouts,claimTrackerLoot,acknowledgeTrackerLoot } from "./game/tracker-payouts.ts";
import { readTrackerSimulations,simulateTrackerBatch } from "./game/tracker-simulation.ts";
import { eligibleTrackerAccounts, ingestTracker, parseEvidence, parseSync, trackerAuthorized, trackerStatus, recordTrackerContact, trackerHeartbeat, updateTrackerPreviewLink, assignTrackerSignature, TRACKER_BATCH_LIMIT } from "./game/external-tracker";

export function registerTrackerRoutes(app:Hono<{Bindings:Env}>){
  app.use("/api/tracker/v1/*",async(c,next)=>{
    c.header("Cache-Control","no-store");
    if(c.env.DISCORDINY_ENV!=="beta")return c.json({error:"Beta only"},404);
    if(!await trackerAuthorized(c.env,c.req.header("Authorization")))return c.json({error:"Tracker authorization required"},401);
    return next();
  });
  app.get("/api/tracker/v1/accounts",async c=>{
    const accounts=await eligibleTrackerAccounts(c.env);
    if(accounts===null)return c.json({error:"Beta access disabled or unavailable"},403);
    await recordTrackerContact(c.env.DB).catch(()=>console.warn("Tracker contact write deferred"));
    return c.json({accounts,payoutsEnabled:false});
  });
  app.post("/api/tracker/v1/heartbeat",bodyLimit({maxSize:128,onError:c=>c.json({error:"Request too large"},413)}),async c=>{
    const body=await c.req.json<{version?:unknown}>().catch(()=>null);
    if(!body||body.version!==1||Object.keys(body).length!==1)return c.json({error:"Invalid heartbeat"},400);
    if(!await trackerHeartbeat(c.env))return c.json({error:"Beta access disabled or unavailable"},403);
    return c.json({ok:true});
  });
  app.post("/api/tracker/v1/ingest",bodyLimit({maxSize:65536,onError:c=>c.json({error:"Request too large"},413)}),async c=>{
    const body=await c.req.json<Record<string,unknown>>().catch(()=>null);
    if(!body||!Array.isArray(body.reports)||!Array.isArray(body.statuses)||body.reports.length+body.statuses.length>TRACKER_BATCH_LIMIT)
      return c.json({error:"Invalid batch (maximum 20 records)"},400);
    const reports=body.reports.map(parseEvidence),statuses=body.statuses.map(parseSync);
    if(!reports.every(r=>r!==null)||!statuses.every(s=>s!==null))return c.json({error:"Invalid report or sync status"},400);
    const result=await ingestTracker(c.env,reports,statuses);
    if(result===null)return c.json({error:"Beta access disabled or unavailable"},403);
    // The local service always gets its normal ingestion acknowledgement.
    // Small background batches simulate newly accepted evidence without
    // affecting tracking if the simulation database or catalogue is unavailable.
    // Status-only batches do not need to rescan payouts: the minute cron
    // already handles retries and the previous backlog.
    if(result.accepted.length){
      try{
        const ctx=c.executionCtx,env=c.env;
        if(reports.some(report=>report.mode===PATROL_MODE)&&env.BUNGIE_API_KEY)ctx.waitUntil(processPatrolCredits(env,undefined,2).catch(()=>console.warn("Patrol credit verification deferred")));
        ctx.waitUntil((async()=>{
          if(result.accepted.length)await simulateTrackerBatch(env,undefined,4).catch(()=>console.warn("Tracker simulation deferred; retry from owner ledger"));
          if(env.BUNGIE_API_KEY)await processTrackerPayouts(env,undefined,2).catch(()=>console.warn("Tracker payout batch deferred"));
        })());
      }catch{/* no execution context: owner ledger can process pending reports */}
    }
    return c.json(result);
  });
}

// These routes are separate from the machine token API and remain owner-only.
export function registerTrackerOwnerRoutes(app:Hono<{Bindings:Env}>,isOwner:(request:Request)=>boolean){
  app.use("/api/dev/destiny-tracker/*",async(c,next)=>{
    c.header("Cache-Control","no-store");
    if(c.env.DISCORDINY_ENV!=="beta"||!isOwner(c.req.raw))return c.json({error:"Developer access required"},403);
    return next();
  });
  app.get("/api/dev/destiny-tracker/patrols",async c=>{
    const instance=c.req.query("instance");
    if(instance!==undefined&&!/^[1-9]\d{0,19}$/.test(instance))return c.json({error:"Enter a valid PGCR ID"},400);
    return c.json(await readPatrolStatus(c.env,instance));
  });
  app.post("/api/dev/destiny-tracker/patrol-link",bodyLimit({maxSize:1024,onError:c=>c.json({error:"Request too large"},413)}),async c=>{
    const result=await savePatrolLink(c.env,await c.req.json().catch(()=>null));
    return "error" in result?c.json(result,400):c.json(result);
  });
  app.post("/api/dev/destiny-tracker/patrol-verify",bodyLimit({maxSize:1024,onError:c=>c.json({error:"Request too large"},413)}),async c=>{
    const body=await c.req.json<{instance?:string}>().catch(()=>null);
    if(!body||typeof body!=="object"||Array.isArray(body)||(body.instance!==undefined&&(typeof body.instance!=="string"||!/^[1-9]\d{0,19}$/.test(body.instance))))return c.json({error:"Invalid PGCR ID"},400);
    return c.json(await processPatrolCredits(c.env,body.instance,3));
  });
  app.get("/api/dev/destiny-tracker/payouts",async c=>{
    const status=await readPayoutStatus(c.env);return status?c.json(status):c.json({error:"Beta access disabled or unavailable"},403);
  });
  app.post("/api/dev/destiny-tracker/payout-settings",bodyLimit({maxSize:1024,onError:c=>c.json({error:"Request too large"},413)}),async c=>{
    const ok=await updatePayoutSettings(c.env,await c.req.json().catch(()=>null));
    return ok?c.json({ok:true}):c.json({error:"Invalid payout setting or access unavailable"},400);
  });
  app.post("/api/dev/destiny-tracker/payouts",bodyLimit({maxSize:1024,onError:c=>c.json({error:"Request too large"},413)}),async c=>{
    const body=await c.req.json<{instance?:string}>().catch(()=>null);
    if(!body||typeof body!=="object"||Array.isArray(body)||(body.instance!==undefined&&(typeof body.instance!=="string"||!/^[1-9]\d{0,19}$/.test(body.instance))))return c.json({error:"Invalid PGCR ID"},400);
    const result=await processTrackerPayouts(c.env,body.instance,3);
    return result?c.json(result):c.json({error:"Beta access disabled or unavailable"},403);
  });
  app.get("/api/dev/destiny-tracker/status",async c=>{
    const instance=c.req.query("instance");
    if(instance!==undefined&&!/^[1-9]\d{0,19}$/.test(instance))return c.json({error:"Enter a valid PGCR ID"},400);
    return c.json(await trackerStatus(c.env,instance));
  });
  app.get("/api/dev/destiny-tracker/simulations",async c=>{
    const instance=c.req.query("instance");
    if(instance!==undefined&&!/^[1-9]\d{0,19}$/.test(instance))return c.json({error:"Enter a valid PGCR ID"},400);
    return c.json(await readTrackerSimulations(c.env,instance));
  });
  app.post("/api/dev/destiny-tracker/simulations",bodyLimit({maxSize:1024,onError:c=>c.json({error:"Request too large"},413)}),async c=>{
    const body=await c.req.json<{instance?:string;recheckTierless?:boolean}>().catch(()=>null);
    if(!body||typeof body!=="object"||Array.isArray(body)||
      (body.instance!==undefined&&(typeof body.instance!=="string"||!/^[1-9]\d{0,19}$/.test(body.instance)))||
      (body.recheckTierless!==undefined&&typeof body.recheckTierless!=="boolean")||(body.instance!==undefined&&body.recheckTierless))return c.json({error:"Invalid simulation request"},400);
    const result=await simulateTrackerBatch(c.env,body.instance,10,body.recheckTierless===true);
    if(result===null)return c.json({error:"Beta access disabled or unavailable"},403);
    return c.json(result);
  });
  app.post("/api/dev/destiny-tracker/assign-signature",bodyLimit({maxSize:4096,onError:c=>c.json({error:"Request too large"},413)}),async c=>{
    const result=await assignTrackerSignature(c.env,await c.req.json().catch(()=>null));
    return "error" in result?c.json({error:result.error},result.status):c.json({payoutsEnabled:false});
  });
  app.post("/api/dev/destiny-tracker/preview-link",bodyLimit({maxSize:4096,onError:c=>c.json({error:"Request too large"},413)}),async c=>{
    const result=await updateTrackerPreviewLink(c.env,await c.req.json().catch(()=>null));
    return "error" in result?c.json({error:result.error},result.status):c.json({payoutsEnabled:false});
  });
}

// Session-authenticated personal delivery inbox. No player or reward amounts
// can be supplied by the browser; it only acknowledges a server-issued lease.
export function registerTrackerLootRoutes(app:Hono<{Bindings:Env}>,getPlayerId:(c:Context<{Bindings:Env}>)=>Promise<number|null>){
  app.post("/api/game/tracker-loot",bodyLimit({maxSize:1024,onError:c=>c.json({error:"Request too large"},413)}),async c=>{
    c.header("Cache-Control","no-store");
    if(c.env.DISCORDINY_ENV!=="beta")return c.json({error:"Beta only"},404);
    const origin=c.req.header("Origin");
    if((origin&&origin!==new URL(c.req.url).origin)||!c.req.header("Content-Type")?.toLowerCase().startsWith("application/json"))return c.json({error:"Invalid request origin or content type"},403);
    const user=await getPlayerId(c);if(user===null)return c.json({error:"Login required"},401);
    const body=await c.req.json<{action?:unknown;lease?:unknown}>().catch(()=>null);
    if(!body||typeof body!=="object"||Array.isArray(body))return c.json({error:"Invalid request"},400);
    if(body.action==="claim")return c.json(await claimTrackerLoot(c.env,user));
    if(body.action==="ack")return await acknowledgeTrackerLoot(c.env,user,body.lease)?c.json({ok:true}):c.json({error:"Invalid lease"},400);
    return c.json({error:"Invalid request"},400);
  });
}
