import type {Hono} from "hono";
import {bodyLimit} from "hono/body-limit";

type Attachment={key:string;type:string};
type MessageRow={id:number;message:string;attachments:string;created_at:string};
const MAX_IMAGE_BYTES=5*1024*1024;
const MAX_IMAGES=4;
const PAGE_SIZE=20;
const PREFIX="beta-patchnotes/";
const keyPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:png|jpg|webp|gif)$/;
const imageTypes:Record<string,string>={png:"image/png",jpg:"image/jpeg",webp:"image/webp",gif:"image/gif"};
const ready=new WeakSet<D1Database>();
async function ensurePatchnotes(db:D1Database){
  if(ready.has(db))return;
  await db.prepare("CREATE TABLE IF NOT EXISTS beta_patchnote_messages(id INTEGER PRIMARY KEY AUTOINCREMENT,message TEXT NOT NULL,attachments TEXT NOT NULL,created_at TEXT NOT NULL)").run();
  ready.add(db);
}
function storedAttachments(row:MessageRow):Attachment[]{
  try{return (JSON.parse(row.attachments) as Attachment[]).filter(a=>keyPattern.test(a.key)&&Object.values(imageTypes).includes(a.type));}catch{return [];}
}
function messageFromRow(row:MessageRow){
  return {id:row.id,message:row.message,createdAt:row.created_at,images:storedAttachments(row).map(a=>"/api/beta/patchnotes/images/"+a.key)};
}
function identifyImage(bytes:Uint8Array):keyof typeof imageTypes|null{
  const starts=(signature:number[],offset=0)=>signature.every((n,i)=>bytes[offset+i]===n);
  if(starts([137,80,78,71,13,10,26,10]))return "png";
  if(starts([255,216,255]))return "jpg";
  if(starts([82,73,70,70])&&starts([87,69,66,80],8))return "webp";
  if(starts([71,73,70,56,55,97])||starts([71,73,70,56,57,97]))return "gif";
  return null;
}
export function registerBetaPatchnoteRoutes(app:Hono<{Bindings:Env}>,hasBetaAccess:(request:Request)=>boolean,isOwner:(request:Request)=>boolean){
  // The callbacks are backed by the invitation middleware and production
  // Discord account #1 identity, never Beta user IDs or client claims.
  app.use("/api/beta/patchnotes/*",async(c,next)=>{
    if(c.env.DISCORDINY_ENV!=="beta")return c.json({error:"Unavailable"},404);
    if(!hasBetaAccess(c.req.raw))return c.json({error:"Beta access required"},403);
    c.header("Cache-Control","no-store");
    if(c.req.method!=="GET"&&c.req.method!=="HEAD"){
      if(!isOwner(c.req.raw))return c.json({error:"Owner access required"},403);
      if(c.req.header("Origin")!==new URL(c.req.url).origin)return c.json({error:"Invalid request origin"},403);
    }
    await next();
  });
  app.get("/api/beta/patchnotes/messages",async c=>{
    const before=c.req.query("before");
    if(before!==undefined&&(!/^\d+$/.test(before)||!Number.isSafeInteger(Number(before))||Number(before)<1))return c.json({error:"Invalid page"},400);
    await ensurePatchnotes(c.env.DB);
    const query=c.env.DB.prepare(`SELECT id,message,attachments,created_at FROM beta_patchnote_messages ${before!==undefined?"WHERE id<?":""} ORDER BY id DESC LIMIT ${PAGE_SIZE+1}`);
    const rows=(await (before===undefined?query:query.bind(Number(before))).all<MessageRow>()).results;
    const visible=rows.slice(0,PAGE_SIZE);
    return c.json({canPost:isOwner(c.req.raw),messages:visible.map(messageFromRow),nextBefore:rows.length>PAGE_SIZE?visible.at(-1)?.id??null:null});
  });
  app.post("/api/beta/patchnotes/messages",bodyLimit({maxSize:MAX_IMAGE_BYTES*MAX_IMAGES+128*1024,onError:c=>c.json({error:"Attachments are too large"},413)}),async c=>{
    const form=await c.req.formData().catch(()=>null);
    if(!form)return c.json({error:"Invalid message"},400);
    const rawMessage=form.get("message");
    const message=typeof rawMessage==="string"?rawMessage.replace(/\r\n?/g,"\n").trim():null;
    const files=form.getAll("images");
    if(message===null||message.length>8000||files.length>MAX_IMAGES||(!message&&!files.length))return c.json({error:"Enter a message or attach up to four images"},400);
    const validated:{file:File;extension:string}[]=[];
    for(const file of files){
      if(typeof file==="string"||file.size<12||file.size>MAX_IMAGE_BYTES)return c.json({error:"Each image must be 5 MB or less"},400);
      const extension=identifyImage(new Uint8Array(await file.slice(0,12).arrayBuffer()));
      if(!extension||file.type!==imageTypes[extension])return c.json({error:"Only PNG, JPEG, WebP and GIF images are supported"},400);
      validated.push({file,extension});
    }
    await ensurePatchnotes(c.env.DB);
    const attachments:Attachment[]=[];
    try{
      for(const {file,extension} of validated){
        const key=crypto.randomUUID()+"."+extension,type=imageTypes[extension];
        await c.env.ASSETS_BUCKET.put(PREFIX+key,await file.arrayBuffer(),{httpMetadata:{contentType:type}});
        attachments.push({key,type});
      }
      const row=await c.env.DB.prepare("INSERT INTO beta_patchnote_messages(message,attachments,created_at) VALUES(?,?,?) RETURNING id,message,attachments,created_at")
        .bind(message,JSON.stringify(attachments),new Date().toISOString()).first<MessageRow>();
      if(!row)throw Error("Message was not saved");
      return c.json({message:messageFromRow(row)},201);
    }catch{
      if(attachments.length)await Promise.allSettled(attachments.map(a=>c.env.ASSETS_BUCKET.delete(PREFIX+a.key)));
      return c.json({error:"Unable to publish update. Please retry."},500);
    }
  });
  app.get("/api/beta/patchnotes/images/:key",async c=>{
    const key=c.req.param("key");
    if(!keyPattern.test(key))return c.notFound();
    const object=await c.env.ASSETS_BUCKET.get(PREFIX+key);
    if(!object)return c.notFound();
    const extension=key.split(".").at(-1)!;
    return new Response(object.body,{headers:{"Content-Type":imageTypes[extension],"Cache-Control":"private, max-age=3600","X-Content-Type-Options":"nosniff"}});
  });
  app.delete("/api/beta/patchnotes/messages/:id",async c=>{
    const id=Number(c.req.param("id"));
    if(!Number.isSafeInteger(id)||id<1)return c.json({error:"Invalid message"},400);
    await ensurePatchnotes(c.env.DB);
    const row=await c.env.DB.prepare("DELETE FROM beta_patchnote_messages WHERE id=? RETURNING id,message,attachments,created_at").bind(id).first<MessageRow>();
    if(!row)return c.notFound();
    await Promise.allSettled(storedAttachments(row).map(a=>c.env.ASSETS_BUCKET.delete(PREFIX+a.key)));
    return c.json({ok:true});
  });
}
