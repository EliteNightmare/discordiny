import {hitShapeFromAlpha,type WeaponHitShape} from "./weapon-hit-shape.ts";

export type SimulatorArt={src:string;shape:WeaponHitShape|null;bytes:number;objectUrl:boolean};
type Entry={key:string;refs:number;value?:SimulatorArt|null;ready:Promise<SimulatorArt|null>;resolve:(value:SimulatorArt|null)=>void;state:"queued"|"loading"|"ready";expires:number};
const ART_TTL=60*60*1000;
const MISS_TTL=30*1000;
const MAX_ENTRIES=48;
const MAX_BYTES=48*1024*1024;
const MAX_DIMENSION=1600;

/** Active artwork remains pinned. Inactive pools are LRU-evicted by decoded
 * pixel cost, not just file size. Abandoned queued loads never start. */
export function createSimulatorArtCache(load:(src:string)=>Promise<SimulatorArt|null>,dispose:(art:SimulatorArt)=>void,options={maxEntries:MAX_ENTRIES,maxBytes:MAX_BYTES,concurrency:2}){
  const entries=new Map<string,Entry>();
  let active=0,bytes=0;
  function discard(entry:Entry){
    if(entries.get(entry.key)!==entry)return;
    entries.delete(entry.key);
    if(entry.value){bytes-=entry.value.bytes;dispose(entry.value);}
    if(entry.state==="queued")entry.resolve(null);
  }
  function trim(){
    for(const entry of entries.values()){
      if(entry.refs||entry.state!=="ready")continue;
      if(entries.size>options.maxEntries||bytes>options.maxBytes||entry.expires<=Date.now())discard(entry);
    }
  }
  function pump(){
    while(active<options.concurrency){
      // Only visible pools have references. No speculative requests for
      // hundreds of unvisited weapons.
      const entry=[...entries.values()].find(e=>e.state==="queued"&&e.refs>0);
      if(!entry)break;
      entry.state="loading";active++;
      Promise.resolve().then(()=>load(entry.key)).catch(()=>null).then(value=>{
        entry.value=value;entry.state="ready";entry.expires=Date.now()+(value?ART_TTL:MISS_TTL);
        if(value)bytes+=value.bytes;
        entry.resolve(value);active--;trim();pump();
      });
    }
  }
  function acquire(key:string){
    let entry=entries.get(key);
    if(entry&&entry.state==="ready"&&entry.expires<=Date.now()&&!entry.refs){discard(entry);entry=undefined;}
    if(entry){entries.delete(key);entries.set(key,entry);}
    else{
      let resolve!:(value:SimulatorArt|null)=>void;
      const ready=new Promise<SimulatorArt|null>(r=>{resolve=r;});
      entry={key,refs:0,ready,resolve,state:"queued",expires:0};entries.set(key,entry);
    }
    const held=entry;held.refs++;pump();
    let released=false;
    return {initial:held.value,ready:held.ready,release:()=>{
      if(released)return;released=true;held.refs--;
      if(!held.refs&&held.state==="queued")discard(held);
      trim();pump();
    }};
  }
  function peek(key:string){const entry=entries.get(key);return entry?.state==="ready"&&(entry.refs>0||entry.expires>Date.now())?entry.value:undefined;}
  return {acquire,peek};
}

// Derived art only: no player IDs, ownership, or other account data. Keep
// a small disk cache so a reload can skip SVG decoding as well as network I/O.
// Browser privacy mode/quota restrictions simply fall back to the memory cache.
type StoredArt={key:string;blob:Blob;shape:WeaponHitShape;bytes:number;savedAt:number};
const DISK_LIMIT=48;
const MAX_STORED_BLOB=2*1024*1024;
let disk:Promise<IDBDatabase|null>|undefined;
function openArtDisk(){
  if(!disk)disk=new Promise<IDBDatabase|null>(resolve=>{
    try{
      const request=indexedDB.open("discordiny-simulator-art-v1",1);
      request.onupgradeneeded=()=>{
        const store=request.result.createObjectStore("art",{keyPath:"key"});
        store.createIndex("savedAt","savedAt");
      };
      request.onsuccess=()=>{const db=request.result;db.onversionchange=()=>{db.close();disk=undefined;};resolve(db);};
      request.onerror=request.onblocked=()=>resolve(null);
    }catch{resolve(null);}
  });
  return disk;
}
async function readStoredArt(key:string):Promise<StoredArt|null>{
  const db=await openArtDisk();if(!db)return null;
  return new Promise(resolve=>{
    try{
      const request=db.transaction("art","readonly").objectStore("art").get(key);
      request.onsuccess=()=>{
        const value=request.result as StoredArt|undefined;
        resolve(value&&value.savedAt+ART_TTL>Date.now()&&value.blob instanceof Blob&&value.shape?.path?value:null);
      };
      request.onerror=()=>resolve(null);
    }catch{resolve(null);}
  });
}
async function storeArt(value:StoredArt){
  if(value.blob.size>MAX_STORED_BLOB)return;
  const db=await openArtDisk();if(!db)return;
  try{
    const tx=db.transaction("art","readwrite"),store=tx.objectStore("art");
    store.put(value);
    const count=store.count();
    count.onsuccess=()=>{
      let remove=Math.max(0,count.result-DISK_LIMIT);
      const cursor=store.index("savedAt").openCursor();
      cursor.onsuccess=()=>{
        const row=cursor.result;if(!row)return;
        if(remove>0||Number(row.key)+ART_TTL<=Date.now()){row.delete();remove=Math.max(0,remove-1);row.continue();}
      };
    };
  }catch{/* Disk caching must never delay or fail the visual preview. */}
}

function nextFrame(){return new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));}

async function prepareArt(src:string):Promise<SimulatorArt|null>{
  const stored=await readStoredArt(src);
  if(stored)return {src:URL.createObjectURL(stored.blob),shape:stored.shape,bytes:stored.bytes,objectUrl:true};
  const image=new Image();
  image.decoding="async";
  const loaded=new Promise<boolean>(resolve=>{image.onload=()=>resolve(true);image.onerror=()=>resolve(false);});
  image.src=src;
  if(!await loaded||!image.naturalWidth||!image.naturalHeight)return null;
  try{await image.decode();}catch{/* Already loaded; older SVG decoders can reject decode(). */}
  // Process at most two images concurrently, with a paint opportunity before
  // canvas readback. The original source is still used if rasterization fails.
  await nextFrame();
  const scale=MAX_DIMENSION/Math.max(image.naturalWidth,image.naturalHeight);
  const width=Math.max(1,Math.round(image.naturalWidth*scale)),height=Math.max(1,Math.round(image.naturalHeight*scale));
  const canvas=document.createElement("canvas");
  const sample=document.createElement("canvas");
  canvas.width=width;canvas.height=height;
  let shape:WeaponHitShape|null=null;
  try{
    const context=canvas.getContext("2d");if(!context)throw Error("Canvas unavailable");
    context.drawImage(image,0,0,width,height);
    const sampleScale=Math.min(1,640/Math.max(width,height));
    sample.width=Math.max(1,Math.round(width*sampleScale));sample.height=Math.max(1,Math.round(height*sampleScale));
    const hit=sample.getContext("2d",{willReadFrequently:true});
    if(hit){
      hit.drawImage(canvas,0,0,sample.width,sample.height);
      shape=hitShapeFromAlpha(hit.getImageData(0,0,sample.width,sample.height).data,sample.width,sample.height);
    }
    // A cached lossless transparent raster avoids asking the browser to
    // repaint hundreds of vector paths on every hover/zoom/filter change.
    const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/png"));
    if(blob&&shape?.path){
      const bytes=width*height*4+blob.size+shape.path.length*2;
      void storeArt({key:src,blob,shape,bytes,savedAt:Date.now()}).catch(()=>{});
      return {src:URL.createObjectURL(blob),shape,bytes,objectUrl:true};
    }
  }catch{/* Tainted/unsupported canvas: retain the original artwork. */}
  finally{canvas.width=canvas.height=sample.width=sample.height=0;}
  return {src,shape,bytes:width*height*4+(shape?.path.length??0)*2,objectUrl:false};
}
export const simulatorArtCache=createSimulatorArtCache(prepareArt,art=>{if(art.objectUrl)URL.revokeObjectURL(art.src);});
