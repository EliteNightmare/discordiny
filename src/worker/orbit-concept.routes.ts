import type {Context,Hono} from "hono";
import {EXPLORATION_TOKEN_INTERVAL_SECONDS} from "../shared/exploration-rewards.ts";
import {VAULT_CATEGORIES} from "../shared/vault-categories.ts";
import type {OrbitConceptData,OrbitDefinition,OrbitId,CrateRarity} from "../shared/orbit-concept.ts";
import type {OrbitCatalogWeapon} from "../shared/orbit-crate-rewards.ts";
import {readPatrolCredits} from "./game/patrol-credit-summary.ts";
import {WEAPON_TOKEN} from "../shared/weapon-tokens.ts";
import {calculateLevel} from "./game/level.ts";

const destinationCatalog=VAULT_CATEGORIES.find(category=>category.slug==="destinations")?.activities??[];
function orbit(id:OrbitId,name:string,sources:[string,number,number,number][],rarityOdds:Record<CrateRarity,number>):OrbitDefinition{
  return {id,name,rarityOdds,destinations:sources.map(([source,level,anyPatrolMinutes,tokenCost])=>{
    const destination=destinationCatalog.find(activity=>activity.weaponSource===source);
    if(!destination)throw Error("Unknown orbit concept destination: "+source);
    return {name:destination.name,source,level,anyPatrolMinutes,destinationMinutes:10,tokenCost};
  })};
}
// Proposed unlock thresholds: progressively more patrol time and Weapon Tokens.
// These requirements are preview-only and do not spend live currency.
const ORBITS:OrbitDefinition[]=[
  orbit("inner","Inner Orbit",[["cosmodrome",1,10,1],["edz",5,15,2],["moon",10,20,3]],{uncommon:100,rare:0,legendary:0}),
  orbit("central","Central Orbit",[["nessus",25,25,4],["dreaming city",30,30,5],["europa",40,35,6]],{uncommon:100,rare:50,legendary:0}),
  orbit("outer","Outer Orbit",[["neomuna",50,40,7],["throne world",60,45,8],["pale heart",75,50,9]],{uncommon:100,rare:100,legendary:35}),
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
    const sources=ORBITS.flatMap(orbit=>orbit.destinations.map(destination=>destination.source));
    const [profile,catalog,patrolCredits,tokenWallet]=await Promise.all([
      c.env.DB.prepare("SELECT exp FROM player_profiles WHERE user_id=? LIMIT 1").bind(user).first<{exp:number}>(),
      c.env.DB.prepare("SELECT w.name,lower(trim(w.source)) AS source,w.rarity,CASE WHEN p.weapon_name IS NULL THEN 0 ELSE 1 END AS owned FROM weapons w LEFT JOIN player_weapons p ON p.weapon_name=w.name AND p.user_id=? WHERE lower(trim(w.source)) IN ("+sources.map(()=>"?").join(",")+") ORDER BY w.source,w.name").bind(user,...sources).all<Omit<OrbitCatalogWeapon,"owned">&{owned:number}>(),
      readPatrolCredits(c.env.DB,user),
      c.env.DB.prepare("SELECT amount FROM player_currencies WHERE user_id=? AND currency_name=?").bind(user,WEAPON_TOKEN).first<{amount:number}>(),
    ]);
    const weapons=(catalog.results??[]).map(weapon=>({...weapon,owned:!!weapon.owned}));
    return c.json({level:calculateLevel(Number(profile?.exp)||0),orbits:ORBITS,capHours:24,crateSeconds:120,engramHours:8,tokenHours:EXPLORATION_TOKEN_INTERVAL_SECONDS/3600,bonusEngramChance:0.0005,weapons,patrolCredits,weaponTokens:Math.max(0,Math.floor(Number(tokenWallet?.amount)||0))} satisfies OrbitConceptData);
  });
  app.get("/api/dev/orbit-concept/patrol-credits",async c=>{
    c.header("Cache-Control",privateHeaders["Cache-Control"]);c.header("Vary","Cookie");
    if(c.env.DISCORDINY_ENV!=="beta")return c.json({error:"Unavailable"},404);
    const user=ownerUser(c.req.raw);if(user===null)return c.json({error:"Owner access required"},403);
    return c.json(await readPatrolCredits(c.env.DB,user));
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
