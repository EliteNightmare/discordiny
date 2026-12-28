import { getCurrencyIcon } from "../lib/uiIcons";
import ArsenalIcon from "../components/arsenal/ArsenalIcon";
import ArmoryLevelBurst from "../components/ArmoryLevelBurst";
import { useEffect, useRef, useState } from "react";
import TopBar from "../components/TopBar";
import "./Vault.css";
import "./VaultCollections.css";
import "./Armory.css";
import { ARMORY_NAMES } from "./armoryNames";
import { ARMORY_SET_FOLDERS } from "../../shared/armory-sets";
import { ARMORY_UNDETERMINED, type ArmoryObjectiveOverview } from "../../shared/armory-objectives";
import ArmoryObjectivePlanner from "../components/ArmoryObjectivePlanner";
import {ARMORY_MAJOR_RANKS,canSimulateArmoryEvolution} from "../../shared/armory-preview";
const COSTS=[[15000,20000,25000,100000],[35000,45000,60000,250000],[75000,100000,125000,500000],[150000,200000,250000,1000000],[300000,400000,500000,2500000],[750000,1000000,1250000,5000000]];
const RARITIES=["Common","Uncommon","Rare","Legendary","Exotic","Prismatic"];
const tier=(rank:number)=>rank<=10?0:rank<=20?1:rank<=30?2:rank<=40?3:rank<=49?4:5;
const leaves:Record<number,number>={11:1000,21:2500,31:5000,41:7500,50:10000};
const shares=[[.2,.15,.25],[.25,.15,.15],[.3,.25,.25],[.15,.2,.2],[.1,.25,.15]];
const materials=["Armor Plating","Synthweave","Spoils of Conquest"];
function Cost({name,amount}:{name:string;amount:number}){const icon=getCurrencyIcon(name);return <span className="armory-cost" title={name}>{icon?<img src={icon} alt={name}/>:<span>{name}</span>}<b>{fmt(amount)}</b></span>;}
const powerAt=(rank:number)=>Array.from({length:rank-1},(_,i)=>[200,400,800,1200,2000,6000][tier(i+2)]).reduce((a,b)=>a+b,0);
const fmt=(n:number)=>n.toLocaleString("en-US");
const SET_FOLDERS = ARMORY_SET_FOLDERS;


const CLASSES = ["Hunter", "Warlock", "Titan"] as const;
const CLASS_ITEMS = ["Cloak", "Bond", "Mark"] as const;
const SLOT_NAMES = ["Helmet", "Arms", "Chestpiece", "Legs", "Class Item"];
const SLOT_ALIASES = [["helmet","head"],["arms","arm","gauntlets","gloves"],["chest","chestpiece","chestplate","robe","robes"],["legs","leg","boots","greaves"],["class","classitem"]];
const normalize = (value:string) => value.toLowerCase().replace(/[^a-z0-9]/g,"");
function findIcon(keys:string[], cls:string, index:number, slot:number) {
  const aliases = [...SLOT_ALIASES[slot], ...(slot===4?[CLASS_ITEMS[index].toLowerCase()]:[])];
  const classKey = cls.toLowerCase();
  const matches = keys.filter(key => {
    const parts = key.toLowerCase().replace(/\.png$/i,"").split("/");
    const file = normalize(parts[parts.length-1]);
    const hasClass = parts.some(part=>normalize(part)===classKey) || file.includes(classKey);
    return hasClass && aliases.some(alias=>file===alias || file===classKey+alias || file===alias+classKey || file===classKey+"cosmodrome"+alias || file==="cosmodrome"+classKey+alias || file===classKey+alias+"cosmodrome");
  });
  return matches.length===1 ? matches[0] : matches.find(key=>key.toLowerCase()===`armory/cosmodrome/${classKey}_${SLOT_ALIASES[slot][0]}.png`);
}
export default function Armory() {
  const [saved]=useState(()=>{try{const p=JSON.parse(localStorage.getItem("discordiny-armory-preview-v1")||"null");if(p&&Array.isArray(p.ranks)&&p.ranks.length===3&&p.ranks.every((v:unknown)=>typeof v==="number"&&Number.isInteger(v)&&v>=1&&v<=50)&&Array.isArray(p.forged)&&p.forged.length===3&&p.forged.every((v:unknown)=>Array.isArray(v)&&v.every(n=>Number.isInteger(n)&&n>=0&&n<5))&&Array.isArray(p.attuned)&&p.attuned.length===3&&p.attuned.every((v:unknown)=>typeof v==="boolean")){const affected=(r:number)=>r>=21&&r<=47;return {ranks:p.ranks as number[],forged:(p.forged as number[][]).map((v,i)=>p.catalogVersion!==2&&affected(p.ranks[i])?[]:v),attuned:(p.attuned as boolean[]).map((v,i)=>p.catalogVersion!==2&&affected(p.ranks[i])?false:v)};}}catch{/* storage unavailable */}return {ranks:[1,1,1],forged:[[],[],[]] as number[][],attuned:[false,false,false]};});
  const [previewRanks,setPreviewRanks]=useState(saved.ranks);
  const [forged,setForged]=useState(saved.forged);
  const [attuned,setAttuned]=useState(saved.attuned);
  useEffect(()=>{try{localStorage.setItem("discordiny-armory-preview-v1",JSON.stringify({catalogVersion:2,ranks:previewRanks,forged,attuned}));}catch{/* storage unavailable */}},[previewRanks,forged,attuned]);
  const [plannerOpen,setPlannerOpen]=useState(false);
  const [planned,setPlanned]=useState<ArmoryObjectiveOverview|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    fetch("/api/game/armory/objectives?counts=0",{credentials:"include",signal:controller.signal}).then(r=>r.ok?r.json():null).then((data:ArmoryObjectiveOverview|null)=>{if(data&&!controller.signal.aborted)setPlanned(data);}).catch(()=>{});
    return()=>controller.abort();
  },[]);
  const [active,setActive] = useState(0);
  const [direction,setDirection] = useState(1);
  const [keys,setKeys] = useState<string[]>([]);
  const [status,setStatus] = useState("Loading armor icons…");
  const [failed,setFailed] = useState<Record<string,number>>({});
  const [animations,setAnimations]=useState<Record<number,{phase:"charge"|"reveal";power:number;rank:number}>>({});
  const locks=useRef(new Set<number>());
  const timers=useRef<number[]>([]);
  const [displayPower,setDisplayPower]=useState(()=>saved.ranks.reduce((sum,r)=>sum+powerAt(r),0));
  const totalPower=previewRanks.reduce((sum,r)=>sum+powerAt(r),0);
  const powerRef=useRef(displayPower);
  useEffect(()=>{const start=powerRef.current;const time=performance.now();let frame=0;const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;const tick=(now:number)=>{const p=reduced?1:Math.min(1,(now-time)/600);const value=Math.round(start+(totalPower-start)*(1-Math.pow(1-p,3)));powerRef.current=value;setDisplayPower(value);if(p<1)frame=requestAnimationFrame(tick);};frame=requestAnimationFrame(tick);return()=>cancelAnimationFrame(frame);},[totalPower]);
  useEffect(()=>()=>{timers.current.forEach(clearTimeout);locks.current.clear();},[]);
  const [cinematic,setCinematic]=useState<{rank:number;mode:"preview"|"evolution";cls?:string}|null>(null);
  useEffect(()=>{
    if(cinematic===null)return;
    const id=window.setTimeout(()=>setCinematic(null),cinematic.rank===50?6000:4000);
    const onKey=(event:KeyboardEvent)=>{if(event.key==="Escape")setCinematic(null);};
    window.addEventListener("keydown",onKey);
    return()=>{clearTimeout(id);window.removeEventListener("keydown",onKey);};
  },[cinematic]);
  const touch = useRef<{x:number;y:number}|null>(null);
  const move = (delta:number) => { setDirection(delta); setActive(index=>(index+delta+3)%3); };
  useEffect(()=>{
    const previous=document.title; document.title="Armory | Discordiny";
    let alive=true;
    fetch("/api/game/armory/icons",{credentials:"include"}).then(response=>{
      if(!response.ok) throw new Error("Icon listing returned HTTP "+response.status);
      return response.json() as Promise<{keys:string[]}>;
    }).then(data=>{if(alive){setKeys(data.keys);setFailed({});setStatus(data.keys.length?"":"No Armory PNGs found in R2.");}}).catch(error=>{if(alive)setStatus(String(error.message ?? error));});
    return ()=>{alive=false;document.title=previous;};
  },[]);
  useEffect(()=>{CLASSES.forEach((cls,index)=>{const rank=previewRanks[index];if(rank>=50)return;const folder=SET_FOLDERS[rank];SLOT_NAMES.forEach((_,slot)=>{const key=findIcon(keys.filter(k=>k.toLowerCase().startsWith("armory/"+folder+"/")),cls,index,slot)??`armory/${folder}/${cls.toLowerCase()}_${SLOT_ALIASES[slot][0]}.png`;const img=new Image();img.src="/api/game/armory/icon?key="+encodeURIComponent(key);});});},[previewRanks,keys]);
  function evolve(index:number,target:number){
    // Major and normal ranks are equally simulatable. The cinematic never
    // controls progression: closing it cannot cancel or duplicate the upgrade.
    if(cinematic!==null||locks.current.has(index)||!canSimulateArmoryEvolution(previewRanks[index],target,forged[index],attuned[index]))return;
    locks.current.add(index);
    const power=powerAt(target)-powerAt(target-1);
    const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if(leaves[target])setCinematic({rank:target,mode:"evolution",cls:CLASSES[index]});
    setAnimations(old=>({...old,[index]:{phase:"charge",power,rank:target}}));
    timers.current.push(window.setTimeout(()=>{
      setPreviewRanks(old=>old.map((v,i)=>i===index?target:v));
      setForged(old=>old.map((v,i)=>i===index?[]:v));
      setAttuned(old=>old.map((v,i)=>i===index?false:v));
      setAnimations(old=>({...old,[index]:{phase:"reveal",power,rank:target}}));
    },reduced?0:800));
    timers.current.push(window.setTimeout(()=>{
      locks.current.delete(index);
      setAnimations(old=>{const next={...old};delete next[index];return next;});
    },reduced?50:2000));
  }
  return <div className="vault-screen armory-screen"><TopBar/><main className="vault-page"><div className="armory-page collections-page">
    <header className="collections-topline"><ArsenalIcon kind="armor" className="collections-emblem"/><div><span className="vault-eyebrow">ARSENAL / ARMORY</span><h1>ARMOR COLLECTIONS</h1></div><div className="armory-header-actions"><span className="armory-preview-label">BETA · SIMULATION</span><button type="button" className="armory-objective-open" onClick={()=>setPlannerOpen(true)}>SET OBJECTIVES <span aria-hidden="true">↗</span></button></div></header>
    <nav className="armory-controls" aria-label="Armory classes"><button type="button" aria-label="Previous class" onClick={()=>move(-1)}>‹</button>{CLASSES.map((cls,index)=><button type="button" key={cls} aria-pressed={active===index} onClick={()=>{if(index!==active) move((index-active+3)%3===1?1:-1);}}>{cls}</button>)}<button type="button" aria-label="Next class" onClick={()=>move(1)}>›</button></nav>
    {status&&<p className="armory-status" role="status">{status}</p>}
    <div className="armory-overview"><div><small>ARMORY POWER · SIMULATED</small><strong>+{fmt(displayPower)}</strong></div><div><small>SET EVOLUTIONS</small><strong>{previewRanks.reduce((sum,r)=>sum+r,0)} / 150</strong></div><button disabled={Object.keys(animations).length>0} onClick={()=>{setPreviewRanks([1,1,1]);setForged([[],[],[]]);setAttuned([false,false,false]);}}>RESET PREVIEW</button></div><div className="armory-cinematic-previews"><small>MAJOR EVOLUTION ANIMATION PREVIEWS · NO PROGRESSION</small>{ARMORY_MAJOR_RANKS.map(rank=><button key={rank} disabled={cinematic!==null||Object.keys(animations).length>0} onClick={()=>setCinematic({rank,mode:"preview"})}>{RARITIES[tier(rank)]}</button>)}</div><p className="armory-status">Simulation only · saved on this browser · no real materials or Power affected.</p>
    <div className={"armory-classes "+(direction>0?"armory-forward":"armory-backward")} onTouchStart={e=>{touch.current={x:e.touches[0].clientX,y:e.touches[0].clientY};}} onTouchCancel={()=>{touch.current=null;}} onTouchEnd={e=>{
      const start=touch.current;touch.current=null;if(!start)return;
      const dx=e.changedTouches[0].clientX-start.x,dy=e.changedTouches[0].clientY-start.y;
      if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy)*1.3)move(dx<0?1:-1);
    }}>
    {CLASSES.map((cls,index)=>{const rank=previewRanks[index];const currentSet=ARMORY_NAMES[rank-1];const folder=SET_FOLDERS[rank-1];const target=Math.min(50,rank+1);const cost=COSTS[tier(target)];const leaf=leaves[target]??0;const objective=planned?.objectives[ARMORY_NAMES[target-1].id]??ARMORY_UNDETERMINED;return <section key={cls} data-rarity={tier(rank)} className={"armory-class"+(active===index?" armory-active":"")+(animations[index]?" armory-evolving armory-"+animations[index].phase:"")}>
      <header className="armory-class-heading"><span className="vault-eyebrow">RANK {rank} · {RARITIES[tier(rank)]}</span><h2>{cls}</h2><strong>{currentSet.set}</strong><div className="armory-rank-track">{RARITIES.map((name,i)=><span key={name} title={name} className={i<=tier(rank)?"unlocked":""}/>)}</div></header>
      <div className="armory-pieces">{SLOT_NAMES.map((_,slot)=>{
        
        const label=currentSet[cls][slot];
        const key=findIcon(keys.filter(key=>key.toLowerCase().startsWith("armory/"+folder+"/")),cls,index,slot) ?? ("armory/"+folder+"/"+cls.toLowerCase()+"_"+SLOT_ALIASES[slot][0]+".png");
        const id=cls+":"+rank+":"+slot;
        const attempt=failed[id] ?? 0;
        const encoded=key.split("/").map(encodeURIComponent).join("/");
        const sources=["/api/game/armory/icon?key="+encodeURIComponent(key),"https://assets.discordiny.com/"+encoded,"https://pub-b121f30e191546c1a091aa9ebbd634d4.r2.dev/"+encoded];
        return <div className={"armory-piece"+(forged[index].includes(slot)?" is-forged":"")} key={label}><div className="armory-icon">{attempt<sources.length?<img key={key+":"+attempt} src={sources[attempt]} alt={label} draggable={false} onError={()=>setFailed(old=>({...old,[id]:attempt+1}))}/>:<span aria-label="Icon unavailable">◇</span>}</div><div className="armory-piece-info"><strong>{label}</strong>{attempt>=sources.length&&<small>Icon unavailable</small>}</div>{rank<50&&!forged[index].includes(slot)&&<button type="button" className="armory-forge-overlay" disabled={!!animations[index]} aria-label={"Forge "+label} onClick={()=>setForged(old=>old.map((v,i)=>i===index?Array.from(new Set([...v,slot])):v))}><span className="armory-hover-costs">{shares[slot].map((share,i)=><Cost key={i} name={materials[i]} amount={Math.round(cost[i]*share)}/>)}</span><span className="armory-hover-action">FORGE</span></button>}{forged[index].includes(slot)&&<span className="armory-forged-mark" aria-label="Forged">✓</span>}</div>;
      })}</div>
      {rank<50?<div className={"armory-evolution-preview"+(leaf?" major":"")}><strong>EVOLVE · RANK {target} / {RARITIES[tier(target)]}</strong><div className="armory-forge-track">{SLOT_NAMES.map((n,i)=><span key={n} className={forged[index].includes(i)?"complete":""}/>)}</div><small>{forged[index].length}/5 pieces forged</small><div className="armory-attunement"><b>ATTUNEMENT</b><small>{attuned[index]?"✓":"○"} {objective}</small></div><label><input type="checkbox" disabled={!!animations[index]} checked={attuned[index]} onChange={e=>setAttuned(old=>old.map((v,i)=>i===index?e.target.checked:v))}/> Simulate attunement completion</label><div className="armory-evolve-cost"><Cost name="Glimmer" amount={cost[3]*(leaf?5:1)}/>{leaf>0&&<Cost name="Lumia Leaves" amount={leaf}/>}<b className="armory-power">+{fmt(powerAt(target)-powerAt(rank))} Power</b></div><button disabled={!!animations[index]||cinematic!==null||!canSimulateArmoryEvolution(rank,target,forged[index],attuned[index])} onClick={()=>evolve(index,target)}>{leaf>0?"SIMULATE MAJOR EVOLUTION":"EVOLVE"}</button></div>:<strong>PRISMATIC COMPLETE</strong>}
      {animations[index]&&!leaves[animations[index].rank]&&<ArmoryLevelBurst rarity={tier(animations[index].rank)} compact/>}
      {animations[index]?.phase==="reveal"&&<div className="armory-power-float" role="status">+{fmt(animations[index].power)} POWER</div>}
    </section>;})}
    </div>
  </div></main>{plannerOpen&&<ArmoryObjectivePlanner onClose={()=>setPlannerOpen(false)} onOverview={setPlanned}/>}{cinematic!==null&&<div className="armory-cinematic" data-rarity={tier(cinematic.rank)} role="dialog" aria-modal="true" aria-label={cinematic.mode==="preview"?"Major evolution animation preview":"Simulated major evolution"} onClick={()=>setCinematic(null)}>
      <ArmoryLevelBurst rarity={tier(cinematic.rank)}/>
      <div className="armory-cinematic-title" onClick={event=>event.stopPropagation()}>
        <small>{cinematic.mode==="preview"?"ANIMATION PREVIEW":cinematic.cls?.toUpperCase()+" · SIMULATED EVOLUTION"} · RANK {cinematic.rank}</small>
        <h2>{RARITIES[tier(cinematic.rank)]}</h2><p>{cinematic.rank===50?"TRANSCENDENCE":"ASCENSION"}</p>
        <button type="button" autoFocus onClick={()=>setCinematic(null)}>{cinematic.mode==="preview"?"CLOSE PREVIEW":"CONTINUE"}</button>
      </div>
    </div>}</div>;
}
