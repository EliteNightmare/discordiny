import type {Context,Hono} from "hono";
import {VAULT_CATEGORIES} from "../shared/vault-categories.ts";
import type {OrbitBaseReward,OrbitConceptData,OrbitDefinition,OrbitId} from "../shared/orbit-concept.ts";
import {calculateLevel} from "./game/level.ts";

const destinationCatalog=VAULT_CATEGORIES.find(category=>category.slug==="destinations")?.activities??[];
function orbit(id:OrbitId,name:string,level:number,sources:string[],materialMultiplier:number,weaponRollsPerInterval:number):OrbitDefinition{
  return {id,name,level,destinations:sources.map(source=>{
    const destination=destinationCatalog.find(activity=>activity.weaponSource===source);
    if(!destination)throw Error("Unknown orbit concept destination: "+source);
    return {name:destination.name,source};
  }),materialMultiplier,weaponRollsPerInterval};
}
// The orbits are progressive upgrades to one timer and one combined pool.
// Illustrative values preserve the original material gates and XP rate.
const ORBITS:OrbitDefinition[]=[
  orbit("inner","Inner Orbit",1,["cosmodrome","edz","moon","plaguelands"],1,1),
  orbit("central","Central Orbit",25,["nessus","dreaming city","europa"],1.5,2),
  orbit("outer","Outer Orbit",50,["neomuna","throne world","pale heart"],2,3),
];
const BASE_REWARDS:OrbitBaseReward[]=[
  {name:"Glimmer",maximum:250000,minLevel:1},
  {name:"Enhancement Core",maximum:1000,minLevel:1},
  {name:"Enhancement Prism",maximum:750,minLevel:15},
  {name:"Ascendant Shard",maximum:500,minLevel:25},
  {name:"Ascendant Alloy",maximum:500,minLevel:35},
  {name:"XP",maximum:150000,minLevel:1},
];
const privateHeaders={"Cache-Control":"private, no-store","Vary":"Cookie","X-Robots-Tag":"noindex, nofollow"};

export function registerOrbitConceptRoutes(app:Hono<{Bindings:Env}>,ownerUser:(request:Request)=>number|null){
  // The callback is populated ONLY after the production Discord owner
  // identity passes the existing Beta invitation/session middleware.
  app.get("/api/dev/orbit-concept",async c=>{
    c.header("Cache-Control",privateHeaders["Cache-Control"]);c.header("Vary","Cookie");
    if(c.env.DISCORDINY_ENV!=="beta")return c.json({error:"Unavailable"},404);
    const user=ownerUser(c.req.raw);
    if(user===null)return c.json({error:"Owner access required"},403);
    const profile=await c.env.DB.prepare("SELECT exp FROM player_profiles WHERE user_id=? LIMIT 1").bind(user).first<{exp:number}>();
    return c.json({level:calculateLevel(Number(profile?.exp)||0),orbits:ORBITS,baseRewards:BASE_REWARDS,capHours:24,weaponHours:8,tokenHours:4} satisfies OrbitConceptData);
  });
  const page=async(c:Context<{Bindings:Env}>)=>{
    const status=c.env.DISCORDINY_ENV!=="beta"?404:ownerUser(c.req.raw)===null?403:200;
    if(status!==200)return new Response("This page is unavailable.",{status,headers:privateHeaders});
    if(!c.env.ASSETS)return new Response("Preview assets unavailable.",{status:503,headers:privateHeaders});
    // Serve the SPA shell from the asset binding only after checking owner.
    const response=await c.env.ASSETS.fetch(new Request(new URL("/",c.req.url),{headers:{Accept:"text/html"}}));
    const headers=new Headers(response.headers);
    for(const [name,value] of Object.entries(privateHeaders))headers.set(name,value);
    return new Response(response.body,{status:response.status,headers});
  };
  app.get("/activities/orbits",page);
  app.get("/activities/orbits/",page);
}
