import type {Hono,MiddlewareHandler} from "hono";
import {bodyLimit} from "hono/body-limit";
import {ARMORY_SET_FOLDERS} from "../shared/armory-sets.ts";
import {ARMORY_UNDETERMINED,ARMORY_OBJECTIVE_MAX_LENGTH,ARMORY_SUGGESTION_MAX_LENGTH,type ArmorySuggestion} from "../shared/armory-objectives.ts";

const BASE="/api/game/armory/objectives";
const PAGE_SIZE=20;
const knownSets=new Set<string>(ARMORY_SET_FOLDERS);
const schema=new WeakMap<D1Database,Promise<void>>();
function ensureSchema(db:D1Database){
  let pending=schema.get(db);
  if(!pending){
    pending=(async()=>{
      await db.prepare("CREATE TABLE IF NOT EXISTS armory_planned_objectives_v1(set_id TEXT PRIMARY KEY, objective TEXT NOT NULL, updated_at TEXT NOT NULL)").run();
      await db.prepare("CREATE TABLE IF NOT EXISTS armory_objective_suggestions_v1(id INTEGER PRIMARY KEY AUTOINCREMENT, set_id TEXT NOT NULL, user_id INTEGER NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL)").run();
      await db.prepare("CREATE INDEX IF NOT EXISTS idx_armory_objective_suggestions_set_v1 ON armory_objective_suggestions_v1(set_id,id DESC)").run();
      // Keep directory reads bounded by the number of sets. Backfill existing
      // messages once, then maintain counts atomically alongside each write.
      await db.prepare("CREATE TABLE IF NOT EXISTS armory_suggestion_count_state_v1(id INTEGER PRIMARY KEY CHECK(id=1))").run();
      if(!await db.prepare("SELECT id FROM armory_suggestion_count_state_v1 WHERE id=1").first()){
        await db.batch([
          db.prepare("CREATE TABLE IF NOT EXISTS armory_suggestion_counts_v1(set_id TEXT PRIMARY KEY,total INTEGER NOT NULL CHECK(total>=0))"),
          db.prepare(`CREATE TRIGGER IF NOT EXISTS armory_suggestion_count_insert_v1 AFTER INSERT ON armory_objective_suggestions_v1 BEGIN
            INSERT INTO armory_suggestion_counts_v1(set_id,total) VALUES(NEW.set_id,1) ON CONFLICT(set_id) DO UPDATE SET total=total+1;
          END`),
          db.prepare(`CREATE TRIGGER IF NOT EXISTS armory_suggestion_count_delete_v1 AFTER DELETE ON armory_objective_suggestions_v1 BEGIN
            UPDATE armory_suggestion_counts_v1 SET total=MAX(0,total-1) WHERE set_id=OLD.set_id;
          END`),
          db.prepare(`CREATE TRIGGER IF NOT EXISTS armory_suggestion_count_move_v1 AFTER UPDATE OF set_id ON armory_objective_suggestions_v1 WHEN OLD.set_id<>NEW.set_id BEGIN
            UPDATE armory_suggestion_counts_v1 SET total=MAX(0,total-1) WHERE set_id=OLD.set_id;
            INSERT INTO armory_suggestion_counts_v1(set_id,total) VALUES(NEW.set_id,1) ON CONFLICT(set_id) DO UPDATE SET total=total+1;
          END`),
          db.prepare(`INSERT INTO armory_suggestion_counts_v1(set_id,total)
            SELECT set_id,COUNT(*) FROM armory_objective_suggestions_v1 WHERE NOT EXISTS(SELECT 1 FROM armory_suggestion_count_state_v1 WHERE id=1) GROUP BY set_id
            ON CONFLICT(set_id) DO UPDATE SET total=excluded.total`),
          db.prepare("INSERT OR IGNORE INTO armory_suggestion_count_state_v1(id) VALUES(1)"),
        ]);
      }
    })().catch(error=>{schema.delete(db);throw error;});
    schema.set(db,pending);
  }
  return pending;
}
async function suggestionCount(db:D1Database,setId:string):Promise<number>{
  return (await db.prepare("SELECT total FROM armory_suggestion_counts_v1 WHERE set_id=?").bind(setId).first<{total:number}>())?.total??0;
}
type Row={id:number;user_id:number;message:string;created_at:string;author:string|null};
const messageFromRow=(r:Row,uid:number,admin:boolean):ArmorySuggestion=>({id:r.id,author:r.author||"Guardian",message:r.message,createdAt:r.created_at,canDelete:admin||r.user_id===uid});
function cleanText(value:unknown,max:number){
  if(typeof value!=="string")return null;
  const text=value.replace(/\r\n?/g,"\n").trim();
  return text.length<=max?text:null;
}
export function registerArmoryObjectiveRoutes(app:Hono<{Bindings:Env}>,getPlayer:(request:Request)=>number|null,isOwner:(request:Request)=>boolean){
  // bodyLimit may replace the raw Request when validating streamed bodies.
  const authenticated=new WeakMap<object,{uid:number;owner:boolean}>();
  const gate:MiddlewareHandler<{Bindings:Env}>=async(c,next)=>{
    if(c.env.DISCORDINY_ENV!=="beta")return c.json({error:"Unavailable"},404);
    const uid=getPlayer(c.req.raw);
    if(uid===null)return c.json({error:"Beta access required"},403);
    authenticated.set(c,{uid,owner:isOwner(c.req.raw)});
    c.header("Cache-Control","no-store");
    if(!["GET","HEAD"].includes(c.req.method)&&c.req.header("Origin")!==new URL(c.req.url).origin)return c.json({error:"Invalid request origin"},403);
    await next();
  };
  app.use(BASE,gate);
  app.use(BASE+"/*",gate);
  const limit=bodyLimit({maxSize:16*1024,onError:c=>c.json({error:"Message too large"},413)});
  app.get(BASE,async c=>{
    await ensureSchema(c.env.DB);
    const rows=(await c.env.DB.prepare("SELECT set_id,objective FROM armory_planned_objectives_v1").all<{set_id:string;objective:string}>()).results;
    const objectives:Record<string,string>=Object.fromEntries(ARMORY_SET_FOLDERS.map(id=>[id,ARMORY_UNDETERMINED]));
    for(const row of rows)if(knownSets.has(row.set_id))objectives[row.set_id]=row.objective;
    const suggestionCounts:Record<string,number>={};
    if(c.req.query("counts")!=="0"){
      for(const id of ARMORY_SET_FOLDERS)suggestionCounts[id]=0;
      const counts=(await c.env.DB.prepare("SELECT set_id,total FROM armory_suggestion_counts_v1").all<{set_id:string;total:number}>()).results;
      for(const row of counts)if(knownSets.has(row.set_id))suggestionCounts[row.set_id]=row.total;
    }
    return c.json({canEdit:authenticated.get(c)!.owner,objectives,suggestionCounts});
  });
  app.put(BASE+"/:setId",limit,async c=>{
    if(!authenticated.get(c)!.owner)return c.json({error:"Owner access required"},403);
    const id=(c.req.param("setId")??"");
    if(!knownSets.has(id))return c.json({error:"Unknown armor set"},404);
    const body=await c.req.json().catch(()=>null);
    const objective=cleanText(body?.objective,ARMORY_OBJECTIVE_MAX_LENGTH);
    if(objective===null)return c.json({error:"Invalid objective"},400);
    await ensureSchema(c.env.DB);
    if(!objective||objective.toUpperCase()===ARMORY_UNDETERMINED){
      await c.env.DB.prepare("DELETE FROM armory_planned_objectives_v1 WHERE set_id=?").bind(id).run();
      return c.json({objective:ARMORY_UNDETERMINED});
    }
    await c.env.DB.prepare("INSERT INTO armory_planned_objectives_v1(set_id,objective,updated_at) VALUES(?,?,?) ON CONFLICT(set_id) DO UPDATE SET objective=excluded.objective,updated_at=excluded.updated_at").bind(id,objective,new Date().toISOString()).run();
    return c.json({objective});
  });
  app.get(BASE+"/:setId/suggestions",async c=>{
    const id=(c.req.param("setId")??""),before=c.req.query("before");
    if(!knownSets.has(id))return c.json({error:"Unknown armor set"},404);
    if(before!==undefined&&(!/^\d+$/.test(before)||!Number.isSafeInteger(Number(before))||Number(before)<1))return c.json({error:"Invalid page"},400);
    await ensureSchema(c.env.DB);
    // Limit the indexed thread before joining any author records.
    const query=c.env.DB.prepare(`SELECT s.id,s.user_id,s.message,s.created_at,COALESCE(NULLIF(u.global_name,''),u.username) AS author FROM (SELECT id,user_id,message,created_at FROM armory_objective_suggestions_v1 WHERE set_id=? ${before!==undefined?"AND id<?":""} ORDER BY id DESC LIMIT ${PAGE_SIZE+1}) s LEFT JOIN users u ON u.id=s.user_id ORDER BY s.id DESC`);
    const rows=(await (before===undefined?query.bind(id):query.bind(id,Number(before))).all<Row>()).results;
    const visible=rows.slice(0,PAGE_SIZE);
    return c.json({messages:visible.map(row=>messageFromRow(row,authenticated.get(c)!.uid,authenticated.get(c)!.owner)),nextBefore:rows.length>PAGE_SIZE?visible.at(-1)!.id:null,total:await suggestionCount(c.env.DB,id)});
  });
  app.post(BASE+"/:setId/suggestions",limit,async c=>{
    const id=(c.req.param("setId")??""),uid=authenticated.get(c)!.uid;
    if(!knownSets.has(id))return c.json({error:"Unknown armor set"},404);
    const body=await c.req.json().catch(()=>null);
    const message=cleanText(body?.message,ARMORY_SUGGESTION_MAX_LENGTH);
    if(!message)return c.json({error:"Enter a suggestion (up to 1,500 characters)"},400);
    await ensureSchema(c.env.DB);
    const author=await c.env.DB.prepare("SELECT COALESCE(NULLIF(global_name,''),username) AS author FROM users WHERE id=?").bind(uid).first<{author:string}>();
    if(!author)return c.json({error:"Account not found"},403);
    const row=await c.env.DB.prepare("INSERT INTO armory_objective_suggestions_v1(set_id,user_id,message,created_at) VALUES(?,?,?,?) RETURNING id,user_id,message,created_at").bind(id,uid,message,new Date().toISOString()).first<Omit<Row,"author">>();
    if(!row)return c.json({error:"Could not save suggestion"},500);
    return c.json({message:messageFromRow({...row,author:author.author},uid,authenticated.get(c)!.owner),total:await suggestionCount(c.env.DB,id)},201);
  });
  app.delete(BASE+"/:setId/suggestions/:id",async c=>{
    const setId=(c.req.param("setId")??""),id=Number(c.req.param("id")),uid=authenticated.get(c)!.uid;
    if(!knownSets.has(setId)||!Number.isSafeInteger(id)||id<1)return c.json({error:"Invalid suggestion"},400);
    await ensureSchema(c.env.DB);
    const owner=authenticated.get(c)!.owner;
    const query=c.env.DB.prepare("DELETE FROM armory_objective_suggestions_v1 WHERE set_id=? AND id=?"+(owner?"":" AND user_id=?")+" RETURNING id");
    const row=await (owner?query.bind(setId,id):query.bind(setId,id,uid)).first();
    if(!row)return c.json({error:"Suggestion not found"},404);
    return c.json({ok:true,total:await suggestionCount(c.env.DB,setId)});
  });
}
