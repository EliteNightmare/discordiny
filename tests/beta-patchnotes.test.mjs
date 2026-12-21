import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {Hono} from "hono";
import {readFileSync} from "node:fs";
import {registerBetaPatchnoteRoutes} from "../src/worker/beta-patchnotes.routes.ts";

function fixture(){
  const sql=new DatabaseSync(":memory:"),objects=new Map(),app=new Hono();
  const DB={prepare(query){let args=[];return{bind(...values){args=values;return this;},async run(){return sql.prepare(query).run(...args);},async all(){return {results:sql.prepare(query).all(...args)};},async first(){return sql.prepare(query).get(...args)??null;}};}};
  const ASSETS_BUCKET={async put(key,data,options){objects.set(key,{data,options});},async get(key){const object=objects.get(key);return object?{body:object.data}:null;},async delete(key){objects.delete(key);}};
  const allowed=new WeakSet(),owner=new WeakSet();
  app.use("*",async(c,next)=>{const access=c.req.header("X-Test-Access");if(access==="member"||access==="owner")allowed.add(c.req.raw);if(access==="owner")owner.add(c.req.raw);await next();});
  registerBetaPatchnoteRoutes(app,request=>allowed.has(request),request=>owner.has(request));
  const request=(path,access="member",opts={},env="beta")=>app.request("https://beta.discordiny.com/api/beta/patchnotes/"+path,{...opts,headers:{"X-Test-Access":access,Origin:"https://beta.discordiny.com",...opts.headers}},{DB,ASSETS_BUCKET,DISCORDINY_ENV:env});
  return {sql,objects,request};
}
const png=new File([Uint8Array.of(137,80,78,71,13,10,26,10,0,0,0,0)],"pasted.png",{type:"image/png"});
function form(text,file){const result=new FormData();result.set("message",text);if(file)result.append("images",file);return result;}
test("Beta-only feed uses authoritative owner access for writes and Beta membership for reads, including images",async()=>{
 const {sql,objects,request}=fixture();
 assert.equal((await request("messages","owner",{},"production")).status,404);
 assert.equal((await request("messages","none")).status,403);
 assert.equal((await request("messages","member",{method:"POST",body:form("Not owner",png)})).status,403);
 assert.equal((await request("messages","owner",{method:"POST",body:form("Cross origin",png),headers:{Origin:"https://example.com"}})).status,403);
 assert.equal(objects.size,0);
 const member=await (await request("messages")).json();assert.deepEqual(member,{canPost:false,messages:[],nextBefore:null});
 const res=await request("messages","owner",{method:"POST",body:form("  Fixed the eye overlay.\nNew layout.  ",png)});
 assert.equal(res.status,201);
 const {message}=await res.json();assert.equal(message.message,"Fixed the eye overlay.\nNew layout.");
 assert.equal(message.images.length,1);assert.equal(objects.size,1);
 assert.ok([...objects.keys()][0].startsWith("beta-patchnotes/"));
 const imagePath=message.images[0].replace("/api/beta/patchnotes/","");
 assert.equal((await request(imagePath,"none")).status,403);
 const image=await request(imagePath,"member");assert.equal(image.status,200);assert.equal(image.headers.get("content-type"),"image/png");assert.ok(image.headers.get("cache-control").startsWith("private"));
 assert.equal((await (await request("messages","owner")).json()).canPost,true);
 assert.equal((await (await request("messages","member")).json()).messages[0].id,message.id);
 assert.equal((await request("messages/"+message.id,"member",{method:"DELETE"})).status,403);
 assert.equal((await request("messages/"+message.id,"owner",{method:"DELETE"})).status,200);
 assert.equal(objects.size,0);assert.equal((await request(imagePath,"member")).status,404);
 assert.equal((await (await request("messages")).json()).messages.length,0);
 sql.close();
});
test("rejects malformed or oversized attachments, accepts image-only notes, and pages recent messages without a full history read",async()=>{
 const {sql,objects,request}=fixture();
 const fake=new File(["<svg>alert(1)</svg>"],"fake.png",{type:"image/png"});
 assert.equal((await request("messages","owner",{method:"POST",body:form("Bad file",fake)})).status,400);
 assert.equal((await request("messages","owner",{method:"POST",body:form("")})).status,400);
 const big=new File([new Uint8Array(5*1024*1024+1)],"big.png",{type:"image/png"});
 assert.equal((await request("messages","owner",{method:"POST",body:form("Oversize",big)})).status,400);
 const excess=form("Too many");for(let i=0;i<5;i++)excess.append("images",png);
 assert.equal((await request("messages","owner",{method:"POST",body:excess})).status,400);
 assert.equal(objects.size,0);
 const upload=await request("messages","owner",{method:"POST",body:form("",png)});
 assert.equal(upload.status,201);
 const insert=sql.prepare("INSERT INTO beta_patchnote_messages(message,attachments,created_at) VALUES(?,'[]',?)");
 for(let i=0;i<42;i++)insert.run("Change "+i,new Date().toISOString());
 const first=await (await request("messages")).json();
 assert.equal(first.messages.length,20);assert.equal(first.nextBefore,24);
 const second=await (await request("messages?before="+first.nextBefore)).json();
 assert.equal(second.messages.length,20);assert.equal(second.messages[0].id,23);
 assert.equal((await request("messages?before=bad")).status,400);
 sql.close();
});
test("Beta has a paste-enabled message composer and production retains the publication page",()=>{
 const page=readFileSync(new URL("../src/react-app/pages/Patchnotes.tsx",import.meta.url),"utf8");
 const beta=readFileSync(new URL("../src/react-app/pages/BetaPatchnotes.tsx",import.meta.url),"utf8");
 const worker=readFileSync(new URL("../src/worker/index.ts",import.meta.url),"utf8");
 assert.match(page,/hostname\.startsWith\("beta\."\)\?<BetaPatchnotes\/>:<PublishedPatchnotes\/>/);
 assert.match(page,/\/api\/news\/articles/);assert.doesNotMatch(beta,/\/api\/news\/articles/);
 assert.match(beta,/\{owner&&<form/);assert.match(beta,/onPaste=\{paste\}/);
 assert.match(worker,/registerBetaPatchnoteRoutes\(app,request=>betaPlayerRequests.has\(request\),request=>betaOwnerRequests.has\(request\)\)/);
});


test("beta patch note button styles never affect the shared top bar",()=>{
  const css=readFileSync(new URL("../src/react-app/pages/BetaPatchnotes.css",import.meta.url),"utf8");
  assert.doesNotMatch(css,/\.beta-patch-page button/);
  assert.match(css,/\.beta-patch-shell button/);
});
