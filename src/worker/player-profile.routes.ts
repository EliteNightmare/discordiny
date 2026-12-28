import type {Hono,Context} from "hono";
import {getLevelProgress} from "./game/level.ts";
import {calculateArmorPower,calculateArtifactPower,calculateLevelPower} from "./game/power.ts";
import {readWeaponSummary} from "./game/weapon-summary.ts";
import {readOrbitProfileProgress} from "./game/orbit-exploration.ts";
import {readProfileActivityStats} from "./game/profile-activity-stats.ts";
import type {PlayerDirectoryEntry,PlayerProfile,PlayerSearchResponse} from "../shared/player-profile.ts";

type Bindings={DB:D1Database;ACCESS_DB?:D1Database;DISCORDINY_ENV?:string};
type IdentityRow={id:number;username:string;global_name:string|null;discord_id:string;avatar:string|null};
const columns="u.id,u.username,u.global_name,u.discord_id,u.avatar";
const indexes={username:"idx_player_directory_username_v1",global_name:"idx_player_directory_display_v1"} as const;
const RESULT_LIMIT=16,SEARCH_WINDOW=24;
const escapeLike=(value:string)=>value.replace(/[\\%_]/g,ch=>"\\"+ch);
function playerId(raw:string|undefined){
  const n=Number(raw);
  return typeof raw==="string"&&/^\d+$/.test(raw)&&Number.isSafeInteger(n)&&n>0?n:null;
}

// Search only the local gameplay database and only initialized players.
// A bounded, case-insensitive prefix seek avoids full-table substring scans.
async function searchLocal(db:D1Database,query:string):Promise<IdentityRow[]>{
  const pattern=escapeLike(query)+"%";
  const branch=(field:keyof typeof indexes)=>`SELECT ${columns} FROM users u INDEXED BY ${indexes[field]}
    CROSS JOIN player_profiles p ON p.user_id=u.id
    WHERE u.${field} LIKE ? ESCAPE '\\'
    ORDER BY u.${field} COLLATE NOCASE,u.id LIMIT ${SEARCH_WINDOW}`;
  const sql=`WITH matches AS (SELECT * FROM (${branch("username")}) UNION SELECT * FROM (${branch("global_name")}))
    SELECT id,username,global_name,discord_id,avatar FROM matches
    ORDER BY COALESCE(NULLIF(global_name,''),username) COLLATE NOCASE,id LIMIT ${SEARCH_WINDOW}`;
  const read=()=>db.prepare(sql).bind(pattern,pattern).all<IdentityRow>();
  try{return (await read()).results??[];}
  catch(error){
    if(!Object.values(indexes).some(index=>String(error).includes("no such index: "+index)))throw error;
    await db.batch(Object.entries(indexes).map(([field,index])=>db.prepare(`CREATE INDEX IF NOT EXISTS ${index} ON users(${field} COLLATE NOCASE,id)`)));
    return (await read()).results??[];
  }
}
// Access is checked against the production registry using immutable Discord IDs.
// It is used solely to filter local Beta players, never to read their production profile.
async function allowedPlayers(registry:D1Database,rows:readonly IdentityRow[]):Promise<Set<string>>{
  if(!rows.length)return new Set();
  const ids=[...new Set(rows.map(row=>row.discord_id))],slots=ids.map(()=>"?").join(",");
  const result=await registry.prepare(`SELECT discord_id FROM users WHERE id=1 AND discord_id IN (${slots})
    UNION SELECT redeemed_by_discord_id AS discord_id FROM beta_invites WHERE redeemed_by_discord_id IN (${slots})`)
    .bind(...ids,...ids).all<{discord_id:string}>();
  return new Set(result.results.map(row=>row.discord_id));
}

export function registerPlayerProfileRoutes<T extends Bindings>(
  app:Hono<{Bindings:T}>,isAuthorized:(request:Request)=>boolean,maxMasterwork:number,
  avatarUrl:(discordId:string,avatar:string|null)=>string,
  totalWeapons:(c:Context<{Bindings:T}>)=>Promise<number>,
){
  const base="/api/game/players";
  const publicIdentity=(row:IdentityRow):PlayerDirectoryEntry=>({
    id:row.id,name:row.global_name||row.username,username:row.username,avatarUrl:avatarUrl(row.discord_id,row.avatar),
  });
  const authorize=(c:Context<{Bindings:T}>)=>{
    c.header("Cache-Control","private, no-store");c.header("Vary","Cookie");
    c.header("X-Robots-Tag","noindex, nofollow");
    if(c.env.DISCORDINY_ENV!=="beta")return c.json({error:"Unavailable"},404);
    if(!isAuthorized(c.req.raw))return c.json({error:"Beta access required"},403);
    if(!c.env.ACCESS_DB)return c.json({error:"Beta access registry unavailable"},503);
    return null;
  };
  app.get(base+"/search",async c=>{
    const denied=authorize(c);if(denied)return denied;
    const q=(c.req.query("q")??"").trim();
    if(q.length<2||q.length>80)return c.json({error:"Enter between 2 and 80 characters"},400);
    const rows=await searchLocal(c.env.DB,q),allowed=await allowedPlayers(c.env.ACCESS_DB!,rows);
    return c.json({players:rows.filter(r=>allowed.has(r.discord_id)).slice(0,RESULT_LIMIT).map(publicIdentity)} satisfies PlayerSearchResponse);
  });
  app.get(base+"/:id",async c=>{
    const denied=authorize(c);if(denied)return denied;
    const id=playerId(c.req.param("id"));if(id===null)return c.json({error:"Invalid player"},400);
    const db=c.env.DB;
    const row=await db.prepare(`SELECT ${columns},p.exp FROM users u JOIN player_profiles p ON p.user_id=u.id WHERE u.id=? LIMIT 1`)
      .bind(id).first<IdentityRow&{exp:number}>();
    if(!row||!(await allowedPlayers(c.env.ACCESS_DB!,[row])).has(row.discord_id))return c.json({error:"Player profile unavailable"},404);
    const xp=getLevelProgress(Number(row.exp)||0);
    const [summary,total,armor,artifacts,orbitProgress,activityStats]=await Promise.all([
      readWeaponSummary(db,id,maxMasterwork),totalWeapons(c),
      db.prepare("SELECT helmet,arms,chest,legs FROM player_armor WHERE user_id=? LIMIT 1").bind(id).first<{helmet:string;arms:string;chest:string;legs:string}>(),
      db.prepare("SELECT artifact_name,level FROM player_artifacts WHERE user_id=?").bind(id).all<{artifact_name:string;level:number}>(),
      readOrbitProfileProgress(db,id,xp.level),readProfileActivityStats(db,id),
    ]);
    const breakdown={weapons:Number(summary.power??0),armor:calculateArmorPower(armor),artifacts:calculateArtifactPower(artifacts.results??[]),level:calculateLevelPower(xp.level)};
    return c.json({
      player:publicIdentity(row),level:{current:xp.level,totalXp:xp.totalXp,currentXp:xp.currentXp,nextXp:xp.nextXp,percentage:xp.percentage},
      power:{total:Object.values(breakdown).reduce((a,b)=>a+b,0),breakdown},
      weapons:{owned:Number(summary.owned??0),masterworked:Number(summary.masterworked??0),total},
      orbitProgress,activityStats,
    } satisfies PlayerProfile);
  });
}
