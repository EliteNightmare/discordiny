import { getMaterialIcon, getUiIcon } from "../lib/uiIcons";
import { getWeaponImage, fallbackWeaponIconOnError } from "../lib/weaponIcons";
import { useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import "./ActivityLootOverlay.css";
type Weapon = { dropped: boolean; name: string | null; adept: boolean; rarity: string | null };
export type ActivityLootPayload = { weapons: Weapon[]; materials: Record<string, number>; xp: number; source?: string; origin?: "destiny2" | "discordiny" };
export type LevelProgress = { current: number; currentXp: number; nextXp: number; percentage: number };
type Props = { loot: ActivityLootPayload; before: LevelProgress | null; onDone: () => void; durationMs?: number };
type Entry = Props & { id: number; revision?: number };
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

// A manual popover puts the non-interactive HUD in the browser's top layer
// rather than behind a native modal dialog, without dismissing or focusing it.
function raiseLootHud() {
  const host=hudHost;
  if(!host||typeof host.showPopover!=="function")return;
  try {
    host.setAttribute("popover","manual");
    if(host.matches(":popover-open"))host.hidePopover();
    host.showPopover();
  } catch {
    // Keep the normal fixed-position HUD on browsers without usable popovers.
    host.removeAttribute("popover");
  }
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
  callback.current=onDone;
  useEffect(()=>{
    enqueue({id:++counter,loot,before,durationMs,onDone:()=>callback.current()});
    // The shared manager owns the notification even after its source modal unmounts.
  },[]);
  return null;
}
function LootManager() {
  const [entries,setEntries]=useState<Entry[]>([]);
  useEffect(()=>{
    publish=e=>setEntries(items=>{
      // Merge matching currencies into the existing visible notification,
      // preserving its first appearance and adding newly acquired amounts.
      const incoming={...e.loot.materials};
      const updated=items.map(item=>{
        // An in-game receipt is acknowledged only after its own notification.
        // Never merge different games or different named activity sources.
        if(e.loot.origin==="destiny2"||item.loot.origin==="destiny2"||item.loot.source!==e.loot.source)return item;
        const materials={...item.loot.materials};
        let changed=false;
        for(const [name,amount] of Object.entries(incoming)){
          if(amount>0 && materials[name]!==undefined){
            materials[name]+=amount;
            delete incoming[name];
            changed=true;
          }
        }
        return changed?{...item,revision:(item.revision??0)+1,loot:{...item.loot,materials}}:item;
      });
      const remainder={...e,loot:{...e.loot,materials:incoming}};
      const hasNewLoot=e.loot.weapons.some(w=>w.dropped)||Object.values(incoming).some(n=>n>0)||e.loot.xp>0;
      if (!hasNewLoot) queueMicrotask(e.onDone);
      return hasNewLoot?[remainder,...updated]:updated;
    });
    if(pending.length){const waiting=[...pending];pending.length=0;waiting.forEach(e=>publish?.(e));}
    return ()=>{publish=null;};
  },[]);
  const hasLoot=entries.length>0;
  useEffect(()=>{
    if(!hasLoot){hideLootHud();return;}
    raiseLootHud();
    let dialogs=Array.from(document.querySelectorAll("dialog[open]"));
    const observer=new MutationObserver(()=>{
      const next=Array.from(document.querySelectorAll("dialog[open]"));
      if(next.length===dialogs.length&&next.every((dialog,index)=>dialog===dialogs[index]))return;
      dialogs=next;
      raiseLootHud();
    });
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:["open"]});
    return ()=>observer.disconnect();
  },[hasLoot]);
  return <div className="activity-loot-hud" aria-live="polite">
    <div className="activity-loot-batch-rail">
      {entries.map(e=><LootBatch key={e.id} entry={e} expire={()=>{
        setEntries(items=>items.filter(item=>item.id!==e.id));
        e.onDone();
      }}/>) }
    </div>
    {entries.filter(e=>e.loot.xp>0).slice(0,1).map(e=><XpNotice key={e.id} entry={e}/>)}
  </div>;
}
function LootBatch({entry,expire}:{entry:Entry;expire:()=>void}) {
  const expireRef=useRef(expire);expireRef.current=expire;
  useEffect(()=>{const t=window.setTimeout(()=>expireRef.current(),entry.durationMs ?? 9500);return ()=>window.clearTimeout(t);},[entry.id,entry.durationMs,entry.revision]);
  const weapons=entry.loot.weapons.filter(w=>w.dropped);
  const materials=Object.entries(entry.loot.materials).filter(([,n])=>Number.isFinite(n)&&n>0);
  if(!weapons.length&&!materials.length)return null;
  return <div className={`activity-loot-batch loot-origin-${entry.loot.origin??"discordiny"}`}>
    {entry.loot.origin==="destiny2"&&<div className="activity-loot-source"><strong>DESTINY 2 · LOOT GAINED</strong><small>{entry.loot.source}</small></div>}
    {weapons.map((w,i)=><div className="activity-loot-weapon" key={`${w.name}-${i}`} style={{animationDelay:`${i*90}ms`}}>
      <div className="activity-loot-weapon-art">{w.name&&getWeaponImage(w.name)?<img src={getWeaponImage(w.name)} onError={fallbackWeaponIconOnError} alt=""/>:<span>✦</span>}</div>
      <div className="activity-loot-weapon-details"><span>{w.adept?"ADEPT WEAPON ACQUIRED":"WEAPON ACQUIRED"}</span><strong>{w.name}</strong><small>{w.rarity??"LEGENDARY"}{entry.loot.source&&" · from "+entry.loot.source}</small></div>
    </div>)}
    {materials.map(([name,amount],i)=><div className="activity-loot-material" key={name} style={{animationDelay:`${(weapons.length+i)*90}ms`}}>
      {rewardIcon(name)&&<img src={rewardIcon(name)} alt=""/>}<div className="activity-loot-material-line"><strong><CountingAmount amount={amount}/> {name} from {entry.loot.source??"Discordiny"}</strong></div>
    </div>)}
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
