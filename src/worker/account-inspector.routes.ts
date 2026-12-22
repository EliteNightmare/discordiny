import type {Context,Hono} from "hono";
import {getLevelProgress} from "./game/level.ts";
import {calculateArmorPower,calculateArtifactPower,calculateLevelPower} from "./game/power.ts";
import {readWeaponSummary} from "./game/weapon-summary.ts";
import type {InspectorAccount,InspectorAccounts,InspectorActivities,InspectorActivity,InspectorArmor,InspectorArtifact,InspectorEnvironment,InspectorUser,InspectorWeapon,InspectorWeapons} from "../shared/admin-account-inspector.ts";

type Bindings={DB:D1Database;ACCESS_DB?:D1Database;DISCORDINY_ENV?:string};
type Identity={discord_id:string}|null;
type Access={db:D1Database;registry:D1Database;environment:InspectorEnvironment;ownerDiscordId:string};
const ACCOUNT_PAGE=25,WEAPON_PAGE=36;
const userColumns="id, username, global_name, discord_id, avatar";
function positiveId(raw:string|undefined){
  if(!raw||!/^\d+$/.test(raw))return null;
  const value=Number(raw);
  return Number.isSafeInteger(value)&&value>0?value:null;
}
const escapeLike=(value:string)=>value.replace(/[\\%_]/g,ch=>"\\"+ch);

// No gameplay initialization, mutations, OAuth credentials, session tokens or
// invitation codes. Query a fixed set of fields from one authorized database.
export function registerAccountInspectorRoutes<T extends Bindings>(app:Hono<{Bindings:T}>,getIdentity:(c:Context<{Bindings:T}>)=>Promise<Identity>,maxMasterwork:number){
  async function access(c:Context<{Bindings:T}>,betaRoute:boolean):Promise<Access|Response>{
    c.header("Cache-Control","private, no-store");
    c.header("Vary","Cookie");
    c.header("X-Robots-Tag","noindex, nofollow");
    const beta=c.env.DISCORDINY_ENV==="beta";
    if(betaRoute!==beta)return c.json({error:"Unavailable"},404);
    const identity=await getIdentity(c);
    if(!identity)return c.json({error:"Sign in as the administrator"},401);
    // Fail closed on Beta if the production access registry is missing.
    // Beta-local account #1 must NEVER be treated as the owner.
    const registry=beta?c.env.ACCESS_DB:c.env.DB;
    if(!registry)return c.json({error:"Production access registry unavailable"},503);
    const owner=await registry.prepare("SELECT discord_id FROM users WHERE id = 1").first<{discord_id:string}>();
    if(!owner?.discord_id||owner.discord_id!==identity.discord_id)return c.json({error:"Administrator access required"},403);
    const environment=c.req.query("environment")??(beta?"beta":"main");
    if(environment!=="main"&&environment!=="beta")return c.json({error:"Invalid environment"},400);
    if(environment==="beta"&&!beta)return c.json({error:"Open the Beta admin panel to inspect Beta accounts"},400);
    return {db:environment==="main"?registry:c.env.DB,registry,environment,ownerDiscordId:owner.discord_id};
  }

  for(const betaRoute of [false,true]){
    const base=betaRoute?"/api/beta/admin/account-inspector/accounts":"/api/admin/account-inspector/accounts";
    app.get(base,async c=>{
      const auth=await access(c,betaRoute);if(auth instanceof Response)return auth;
      const raw=c.req.query("before"),before=raw===undefined?null:positiveId(raw);
      if(raw!==undefined&&before===null)return c.json({error:"Invalid account page"},400);
      const q=(c.req.query("q")??"").trim().slice(0,100);
      const params:(number|string|null)[]=[],where:string[]=[];
      if(before!==null){where.push("id < ?");params.push(before);}
      if(/^\d+$/.test(q)){
        where.push("(discord_id = ? OR id = ?)");params.push(q,positiveId(q));
      }else if(q){
        where.push("(username LIKE ? ESCAPE '\\' OR global_name LIKE ? ESCAPE '\\')");
        const pattern="%"+escapeLike(q)+"%";params.push(pattern,pattern);
      }
      const sql="SELECT "+userColumns+" FROM users"+(where.length?" WHERE "+where.join(" AND "):"")+" ORDER BY id DESC LIMIT "+(ACCOUNT_PAGE+1);
      const rows=(await auth.db.prepare(sql).bind(...params).all<InspectorUser>()).results??[];
      const accounts=rows.slice(0,ACCOUNT_PAGE);
      return c.json({environment:auth.environment,accounts,nextBefore:rows.length>ACCOUNT_PAGE?accounts[accounts.length-1].id:null} satisfies InspectorAccounts);
    });

    app.get(base+"/:id",async c=>{
      const auth=await access(c,betaRoute);if(auth instanceof Response)return auth;
      const id=positiveId(c.req.param("id"));if(id===null)return c.json({error:"Invalid account"},400);
      const user=await auth.db.prepare("SELECT "+userColumns+" FROM users WHERE id=? LIMIT 1").bind(id).first<InspectorUser>();
      if(!user)return c.json({error:"Account not found in "+auth.environment},404);
      const db=auth.db;
      const betaAccess=async():Promise<InspectorAccount["betaAccess"]>=>{
        if(user.discord_id===auth.ownerDiscordId)return "owner";
        try{return await auth.registry.prepare("SELECT 1 AS allowed FROM beta_invites WHERE redeemed_by_discord_id=? LIMIT 1").bind(user.discord_id).first()?"invited":"none";}
        catch(error){if(String(error).includes("no such table: beta_invites"))return "unknown";throw error;}
      };
      const [profile,summary,total,armor,artifacts,currencies,materials,invitation]=await Promise.all([
        db.prepare("SELECT exp, zone FROM player_profiles WHERE user_id=? LIMIT 1").bind(id).first<{exp:number;zone:string}>(),
        readWeaponSummary(db,id,maxMasterwork),
        db.prepare("SELECT COUNT(*) AS count FROM weapons").first<{count:number}>(),
        db.prepare("SELECT helmet, arms, chest, legs FROM player_armor WHERE user_id=? LIMIT 1").bind(id).first<InspectorArmor>(),
        db.prepare("SELECT artifact_name, level FROM player_artifacts WHERE user_id=? ORDER BY artifact_name").bind(id).all<InspectorArtifact>(),
        db.prepare("SELECT currency_name, amount FROM player_currencies WHERE user_id=? ORDER BY currency_name").bind(id).all<InspectorAccount["currencies"][number]>(),
        db.prepare("SELECT material_name, amount FROM player_upgrade_materials WHERE user_id=? ORDER BY material_name").bind(id).all<InspectorAccount["materials"][number]>(),
        betaAccess(),
      ]);
      const level=getLevelProgress(Number(profile?.exp)||0);
      const power={weapons:Number(summary.power??0),armor:calculateArmorPower(armor),artifacts:calculateArtifactPower(artifacts.results??[]),level:calculateLevelPower(level.level)};
      return c.json({
        environment:auth.environment,user,betaAccess:invitation,
        profile:profile?{level:level.level,exp:level.totalXp,zone:profile.zone}:null,level,
        power:{...power,total:power.weapons+power.armor+power.artifacts+power.level},
        weapons:{owned:Number(summary.owned??0),total:Number(total?.count??0),masterworked:Number(summary.masterworked??0),maxMasterwork},
        armor,artifacts:artifacts.results??[],currencies:currencies.results??[],materials:materials.results??[],
      } satisfies InspectorAccount);
    });

    app.get(base+"/:id/weapons",async c=>{
      const auth=await access(c,betaRoute);if(auth instanceof Response)return auth;
      const id=positiveId(c.req.param("id"));if(id===null)return c.json({error:"Invalid account"},400);
      const q=(c.req.query("q")??"").trim().slice(0,100),after=c.req.query("after");
      if(after!==undefined&&(!after||after.length>500))return c.json({error:"Invalid weapon page"},400);
      if(!await auth.db.prepare("SELECT id FROM users WHERE id=? LIMIT 1").bind(id).first())return c.json({error:"Account not found in "+auth.environment},404);
      const where=["p.user_id=?"],params:(number|string)[]=[id];
      if(after){where.push("p.weapon_name COLLATE BINARY > ?");params.push(after);}
      if(q){where.push("(p.weapon_name LIKE ? ESCAPE '\\' OR w.source LIKE ? ESCAPE '\\')");const pattern="%"+escapeLike(q)+"%";params.push(pattern,pattern);}
      const sql="SELECT p.weapon_name, p.masterwork, w.source, w.rarity FROM player_weapons p LEFT JOIN weapons w ON w.name=p.weapon_name WHERE "+where.join(" AND ")+" ORDER BY p.weapon_name COLLATE BINARY LIMIT "+(WEAPON_PAGE+1);
      const rows=(await auth.db.prepare(sql).bind(...params).all<InspectorWeapon>()).results??[],weapons=rows.slice(0,WEAPON_PAGE);
      return c.json({environment:auth.environment,userId:id,weapons,nextAfter:rows.length>WEAPON_PAGE?weapons[weapons.length-1].weapon_name:null} satisfies InspectorWeapons);
    });

    app.get(base+"/:id/activity",async c=>{
      const auth=await access(c,betaRoute);if(auth instanceof Response)return auth;
      const id=positiveId(c.req.param("id"));if(id===null)return c.json({error:"Invalid account"},400);
      if(!await auth.db.prepare("SELECT id FROM users WHERE id=? LIMIT 1").bind(id).first())return c.json({error:"Account not found in "+auth.environment},404);
      const rows=await auth.db.prepare("SELECT id, activity_name, activity_type, result, weapon_name, weapon_adept, created_at FROM global_activity_feed WHERE user_id=? ORDER BY id DESC LIMIT 30").bind(id).all<InspectorActivity>();
      return c.json({environment:auth.environment,userId:id,activities:rows.results??[]} satisfies InspectorActivities);
    });
  }
}
