import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { eligibleTrackerAccounts, ingestTracker, parseEvidence, parseSync, trackerAuthorized, TRACKER_BATCH_LIMIT } from "./game/external-tracker";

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
    return c.json({accounts,payoutsEnabled:false});
  });
  app.post("/api/tracker/v1/ingest",bodyLimit({maxSize:65536,onError:c=>c.json({error:"Request too large"},413)}),async c=>{
    const body=await c.req.json<Record<string,unknown>>().catch(()=>null);
    if(!body||!Array.isArray(body.reports)||!Array.isArray(body.statuses)||body.reports.length+body.statuses.length>TRACKER_BATCH_LIMIT)
      return c.json({error:"Invalid batch (maximum 20 records)"},400);
    const reports=body.reports.map(parseEvidence),statuses=body.statuses.map(parseSync);
    if(!reports.every(r=>r!==null)||!statuses.every(s=>s!==null))return c.json({error:"Invalid report or sync status"},400);
    const result=await ingestTracker(c.env,reports,statuses);
    if(result===null)return c.json({error:"Beta access disabled or unavailable"},403);
    return c.json(result);
  });
}
