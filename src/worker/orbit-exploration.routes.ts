import type {Hono} from "hono";
import {mutateLiveOrbit,readLiveOrbit,type OrbitAction} from "./game/orbit-exploration.ts";

export function registerOrbitExplorationRoutes(app:Hono<{Bindings:Env}>,betaUser:(request:Request)=>number|null){
  app.get("/api/game/orbits",async c=>{
    c.header("Cache-Control","private, no-store");c.header("Vary","Cookie");
    if(c.env.DISCORDINY_ENV!=="beta")return c.json({error:"Unavailable"},404);
    const user=betaUser(c.req.raw);
    if(user===null)return c.json({error:"Beta login required"},401);
    return c.json(await readLiveOrbit(c.env.DB,user));
  });
  app.post("/api/game/orbits/:action",async c=>{
    c.header("Cache-Control","private, no-store");c.header("Vary","Cookie");
    if(c.env.DISCORDINY_ENV!=="beta")return c.json({error:"Unavailable"},404);
    const user=betaUser(c.req.raw);
    if(user===null)return c.json({error:"Beta login required"},401);
    const action=c.req.param("action");
    if(!["claim","unlock","boost","legacy-claim"].includes(action))return c.json({error:"Unavailable"},404);
    const body=await c.req.json().catch(()=>null);
    const result=await mutateLiveOrbit(c.env.DB,user,action as OrbitAction,body);
    if("error" in result)return c.json({error:result.error},result.status);
    return c.json(result);
  });
}
