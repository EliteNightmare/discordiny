import { getMaterialIcon, getUiIcon } from "../lib/uiIcons";
import { getWeaponImage, fallbackWeaponIconOnError } from "../lib/weaponIcons";
import { useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import {mergeMaterialNotices,expireMaterialNotice,MATERIAL_IDLE_MS,MATERIAL_FADE_MS,type MaterialNotice} from "../lib/lootMaterialFeed";
import { MOBILE_ACTIVITY_QUERY, SECRET_PRIORITY_SELECTOR, setLootHudLayer } from "../lib/lootHudLayer";
import "./ActivityLootOverlay.css";
type Weapon = { dropped: boolean; name: string | null; adept: boolean; rarity: string | null };
export type ActivityLootPayload = { weapons: Weapon[]; materials: Record<string, number>; xp: number; source?: string; origin?: "destiny2" | "discordiny" };
export type LevelProgress = { current: number; currentXp: number; nextXp: number; percentage: number };
type Props = { loot: ActivityLootPayload; before: LevelProgress | null; onDone: () => void; durationMs?: number };
type Entry = Props & { id: number };
const materialImages = import.meta.glob("../assets/icons/{destination-materials,dungeon-materials,raid-materials}/*.png", { eager:true, import:"default", query:"?url" }) as Record<string,string>;
const norm = (s:string) => s.toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_+|_+$/g,"");
const asset = (images:Record<string,string>,name:string) => Object.entries(images).find(([path])=>norm(path.split("/").pop()?.replace(/\.png$/i,"") ?? "")===norm(name))?.[1];
const rewardIcon = (name:string) => getMaterialIcon(name) ?? asset(materialImages,name);
const fmt = (n:number) => Math.max(0,Math.round(n)).toLocaleString();
function CountingAmount({amount}:{amount:number}) {
  const [display,setDisplay]=useState(0);
  const previous=useRef(0);
  useEffect(()=>{
    const from=previous.current;
    if(from===amount) return;
    const started=performance.now();
    let frame=0;
    const animate=(now:number)=>{
      const progress=Math.min(1,(now-started)/500);
      previous.current=Math.round(from+(amount-from)*(1-Math.pow(1-progress,3)));
      setDisplay(previous.current);
      if(progress<1) frame=requestAnimationFrame(animate);
    };
    frame=requestAnimationFrame(animate);
    return ()=>cancelAnimationFrame(frame);
  },[amount]);
  return <span>+{fmt(display)}</span>;
}

let root:Root|null = null;
let hudHost:HTMLDivElement|null = null;

// Keep the HUD above dialogs except while mobile secret controls need priority.
function secretHasPriority(mobile=window.matchMedia(MOBILE_ACTIVITY_QUERY).matches) {
  return mobile&&!!document.querySelector(SECRET_PRIORITY_SELECTOR);
}
function raiseLootHud(reorder=false) {
  if(hudHost)setLootHudLayer(hudHost,secretHasPriority(),reorder);
}
function hideLootHud() {
  try{if(hudHost?.matches(":popover-open"))hudHost.hidePopover();}catch{/* fallback HUD */}
}
let publish:((e:Entry)=>void)|null = null;
const pending:Entry[] = [];
let counter=0;
function enqueue(e:Entry) {
  if (!root) {
    const host=document.createElement("div");
    host.id="discordiny-loot-hud-root";
    document.body.appendChild(host);
    hudHost=host;
    root=createRoot(host);
    root.render(<LootManager/>);
  }
  raiseLootHud();
  if (publish) publish(e); else pending.push(e);
}
// Shared imperative entry point for asynchronous server-paid loot.
export function showActivityLoot(loot:ActivityLootPayload,onDone:()=>void,before:LevelProgress|null=null){
  enqueue({id:++counter,loot,before,durationMs:9500,onDone});
}
export default function ActivityLootOverlay({loot,before,onDone,durationMs=9500}:Props) {
  const callback=useRef(onDone);
  const dispatched=useRef(false);
  callback.current=onDone;
  useEffect(()=>{
    if(dispatched.current)return;
    dispatched.current=true;
    enqueue({id:++counter,loot,before,durationMs,onDone:()=>callback.current()});
    // The shared manager owns the notification even after its source modal unmounts.
  },[]);
  return null;
}
function LootManager() {
  const [entries,setEntries]=useState<Entry[]>([]);
  const [materials,setMaterials]=useState<MaterialNotice[]>([]);
  useEffect(()=>{
    publish=e=>{
      const now=performance.now();
      setMaterials(items=>mergeMaterialNotices(items,{id:e.id,...e.loot},now));
      // Do not wait for a continuously refreshed shared counter to disappear
      // before acknowledging an individual loot receipt.
      const hasWeapons=e.loot.weapons.some(w=>w.dropped),hasXp=e.loot.xp>0;
      const hasMaterials=Object.values(e.loot.materials).some(n=>Number.isFinite(n)&&n>0);
      if(!hasWeapons&&!hasXp&&!hasMaterials){queueMicrotask(e.onDone);return;}
      const duration=hasWeapons||hasXp?(e.durationMs??9500):MATERIAL_IDLE_MS+MATERIAL_FADE_MS;
      setEntries(items=>[{...e,durationMs:duration},...items]);
    };
    if(pending.length){const waiting=[...pending];pending.length=0;waiting.forEach(e=>publish?.(e));}
    return ()=>{publish=null;};
  },[]);
  const hasLoot=entries.length>0||materials.length>0;
  useEffect(()=>{
    if(!hasLoot){hideLootHud();return;}
    raiseLootHud();
    const mobile=window.matchMedia(MOBILE_ACTIVITY_QUERY);
    let dialogs=Array.from(document.querySelectorAll("dialog[open]"));
    let secretPriority=secretHasPriority(mobile.matches);
    const syncLayer=()=>{
      const next=Array.from(document.querySelectorAll("dialog[open]"));
      const priority=secretHasPriority(mobile.matches);
      const dialogsChanged=next.length!==dialogs.length||next.some((dialog,index)=>dialog!==dialogs[index]);
      if(!dialogsChanged&&priority===secretPriority)return;
      dialogs=next;
      secretPriority=priority;
      raiseLootHud(dialogsChanged);
    };
    const observer=new MutationObserver(syncLayer);
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:["open","data-secret-priority"]});
    mobile.addEventListener("change",syncLayer);
    return ()=>{observer.disconnect();mobile.removeEventListener("change",syncLayer);};
  },[hasLoot]);
  return <div className="activity-loot-hud" aria-live="polite">
    <div className="activity-loot-batch-rail">
      {entries.map(e=><LootBatch key={e.id} entry={e} expire={()=>{
        setEntries(items=>items.filter(item=>item.id!==e.id));
        e.onDone();
      }}/>) }
      {materials.length>0&&<div className="activity-loot-material-feed">
        {materials.map(notice=><MaterialRow key={notice.id} notice={notice} expire={(id,revision)=>setMaterials(items=>expireMaterialNotice(items,id,revision))}/>)}
      </div>}
    </div>
    {entries.filter(e=>e.loot.xp>0).slice(0,1).map(e=><XpNotice key={e.id} entry={e}/>)}
  </div>;
}
function LootBatch({entry,expire}:{entry:Entry;expire:()=>void}) {
  const expireRef=useRef(expire);expireRef.current=expire;
  useEffect(()=>{const t=window.setTimeout(()=>expireRef.current(),entry.durationMs ?? 9500);return ()=>window.clearTimeout(t);},[entry.id,entry.durationMs]);
  const weapons=entry.loot.weapons.filter(w=>w.dropped);
  if(!weapons.length)return null;
  return <div className={`activity-loot-batch loot-origin-${entry.loot.origin??"discordiny"}`}>
    {entry.loot.origin==="destiny2"&&<div className="activity-loot-source"><strong>DESTINY 2 · LOOT GAINED</strong><small>{entry.loot.source}</small></div>}
    {weapons.map((w,i)=><div className="activity-loot-weapon" key={`${w.name}-${i}`} style={{animationDelay:`${i*90}ms`}}>
      <div className="activity-loot-weapon-art">{w.name&&getWeaponImage(w.name)?<img src={getWeaponImage(w.name)} onError={fallbackWeaponIconOnError} alt=""/>:<span>✦</span>}</div>
      <div className="activity-loot-weapon-details"><span>{w.adept?"ADEPT WEAPON ACQUIRED":"WEAPON ACQUIRED"}</span><strong>{w.name}</strong><small>{w.rarity??"LEGENDARY"}{entry.loot.source&&" · from "+entry.loot.source}</small></div>
    </div>)}
  </div>;
}

function MaterialRow({notice,expire}:{notice:MaterialNotice;expire:(id:string,revision:number)=>void}) {
  const expireRef=useRef(expire);expireRef.current=expire;
  const [fadingRevision,setFadingRevision]=useState<number|null>(null);
  const {id,revision,updatedAt}=notice;
  useEffect(()=>{
    // Tying the fade to this revision cancels it immediately on a new drop,
    // even if an old timer fired just before React processed that drop.
    const fadeAt=updatedAt+MATERIAL_IDLE_MS;
    const removeAt=fadeAt+MATERIAL_FADE_MS;
    const fadeTimer=window.setTimeout(()=>setFadingRevision(revision),Math.max(0,fadeAt-performance.now()));
    const expireTimer=window.setTimeout(()=>expireRef.current(id,revision),Math.max(0,removeAt-performance.now()));
    return ()=>{window.clearTimeout(fadeTimer);window.clearTimeout(expireTimer);};
  },[id,revision,updatedAt]);
  const icon=rewardIcon(notice.name);
  return <div className={`activity-loot-material${fadingRevision===revision?" is-fading":""}`}>
    {icon&&<img src={icon} alt=""/>}
    <div className="activity-loot-material-line">
      <strong><CountingAmount amount={notice.amount}/> {notice.name}{!notice.mixedSources&&" from "+notice.latestSource}</strong>
      {notice.mixedSources&&<small>Latest: {notice.latestSource}</small>}
    </div>
    {notice.goldRevision!==null&&<span key={notice.goldRevision} className="activity-loot-material-gold" aria-hidden="true"/>}
  </div>;
}

function XpNotice({entry}:{entry:Entry}) {
  const [after,setAfter]=useState<LevelProgress|null>(null);
  const [fill,setFill]=useState(false);
  const [elapsed,setElapsed]=useState(0);
  useEffect(()=>{
    let active=true;
    void fetch("/api/game/profile?view=level",{credentials:"include"}).then(r=>r.ok?r.json():null).then(d=>{if(active&&d?.level)setAfter(d.level as LevelProgress);}).catch(()=>{});
    const timers=[window.setTimeout(()=>setFill(true),150),window.setTimeout(()=>setElapsed(1),3000),window.setTimeout(()=>setElapsed(2),7000)];
    return ()=>{active=false;timers.forEach(window.clearTimeout);};
  },[entry.id]);
  const before=entry.before;
  const gained=before&&after?Math.max(0,after.current-before.current):0;
  const start=before?Math.min(100,Math.max(0,before.percentage)):0;
  const end=after?Math.min(100,Math.max(0,after.percentage)):start;
  const percent=fill?(gained>0&&elapsed<1?100:end):start;
  const level=elapsed>=1&&after?after.current:(before?.current??after?.current??0);
  return <div className={`activity-loot-xp loot-origin-${entry.loot.origin??"discordiny"}`}>
    {gained>0&&elapsed>=1&&elapsed<2&&<div className="activity-loot-levelup" role="status"><div className="activity-loot-levelup-title"><img src={getUiIcon("progression/level.png")} alt="" aria-hidden="true"/><span>LEVEL UP</span></div><strong>LEVEL {after?.current}</strong>{gained>1&&<small>+{gained} levels</small>}</div>}
    <div className="activity-loot-xp-head"><strong>LEVEL {level||"—"}</strong><span>+{fmt(entry.loot.xp)} XP</span></div>
    <div className="activity-loot-xp-track"><div className="activity-loot-xp-fill" style={{width:`${percent}%`}}/></div>
    <div className="activity-loot-xp-foot"><span>GUARDIAN PROGRESSION</span><span>{after&&elapsed>=1?`${fmt(after.currentXp)} / ${fmt(after.nextXp)} XP`:"XP ACQUIRED"}</span></div>
  </div>;
}
