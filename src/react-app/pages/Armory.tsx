import { getCurrencyIcon } from "../lib/uiIcons";
import ArsenalIcon from "../components/arsenal/ArsenalIcon";
import ArmoryLevelBurst from "../components/ArmoryLevelBurst";
import { useEffect, useRef, useState } from "react";
import TopBar from "../components/TopBar";
import "./Vault.css";
import "./VaultCollections.css";
import "./Armory.css";
import { ARMORY_NAMES } from "./armoryNames";
import {ARMORY_MAJOR_RANKS,canSimulateArmoryEvolution} from "../../shared/armory-preview";
const COSTS=[[15000,20000,25000,100000],[35000,45000,60000,250000],[75000,100000,125000,500000],[150000,200000,250000,1000000],[300000,400000,500000,2500000],[750000,1000000,1250000,5000000]];
const RARITIES=["Common","Uncommon","Rare","Legendary","Exotic","Prismatic"];
const tier=(rank:number)=>rank<=10?0:rank<=20?1:rank<=30?2:rank<=40?3:rank<=49?4:5;
const leaves:Record<number,number>={11:1000,21:2500,31:5000,41:7500,50:10000};
const shares=[[.2,.15,.25],[.25,.15,.15],[.3,.25,.25],[.15,.2,.2],[.1,.25,.15]];
const materials=["Armor Plating","Synthweave","Spoils of Conquest"];
function Cost({name,amount}:{name:string;amount:number}){const icon=getCurrencyIcon(name);return <span className="armory-cost" title={name}>{icon?<img src={icon} alt={name}/>:<span>{name}</span>}<b>{fmt(amount)}</b></span>;}
const powerAt=(rank:number)=>Array.from({length:rank-1},(_,i)=>[200,400,800,1200,2000,6000][tier(i+2)]).reduce((a,b)=>a+b,0);
const objectives:Record<number,string[]>={"2":["Clear 4 dungeon encounters"],"3":["Complete 5 strikes"],"4":["Clear 5 raid encounters"],"5":["Complete 2 dungeons"],"6":["Claim 3 exploration rewards"],"7":["Clear 10 dungeon encounters"],"8":["Complete 2 raids"],"9":["Complete 2 crawls"],"10":["Clear 16 dungeon encounters"],"12":["Complete 8 Nightfalls"],"13":["Clear 20 raid encounters"],"14":["Complete 4 different raids"],"15":["Complete 5 showdowns"],"16":["Complete 5 infiltrations"],"17":["Complete 6 dungeons"],"18":["Claim exploration rewards from 5 different destinations"],"19":["Clear 32 dungeon encounters"],"20":["Complete 8 raids"],"22":["Complete 10 crawls"],"23":["Complete 8 Grandmasters"],"24":["Claim a combined 12 hours of exploration"],"25":["Complete 6 different dungeons"],"26":["Complete 12 infiltrations"],"27":["Clear 50 raid encounters"],"28":["Complete 8 featured dungeons"],"29":["Complete 10 showdowns"],"30":["Complete 12 raids"],"32":["Complete 15 Grandmasters"],"33":["Complete 15 dungeons"],"34":["Complete 15 infiltrations"],"35":["Complete 10 featured raids"],"36":["Complete 15 crawls"],"37":["Clear 80 dungeon encounters"],"38":["Complete 8 different raids"],"39":["Complete 15 showdowns"],"40":["Clear 100 raid encounters"],"42":["Complete 25 Grandmasters"],"43":["Complete 20 featured dungeons"],"44":["Complete 20 featured raids"],"45":["Claim a combined 48 hours of exploration"],"46":["Complete 20 crawls","Complete 20 infiltrations","Complete 20 showdowns"],"47":["Clear 160 dungeon encounters"],"48":["Clear 200 raid encounters"],"49":["Complete 30 raids","Complete 30 dungeons"]};
const fmt=(n:number)=>n.toLocaleString("en-US");
const SET_FOLDERS = ["cosmodrome","graspofavarice","battlegrounds","vaultofglass","spireofthewatcher","edz","warlordsruin","scourgeofthepast","contestofelders","equilibrium","nessus","duality","leviathan","leviathanprestige","crownofsorrow","spireofstars","spireofstarsprestige","dreamingcity","shatteredthrone","lastwish","thecoil","greathunt","moon","pitofheresy","gardenofsalvation","nightmarehunt","crotasend","europa","vespershost","deepstonecrypt","empirehunt","exochallenges","throneworld","sundereddoctrine","vowofthedisciple","lucentfireteam","thenether","kingsfall","neomuna","ghostsofthedeep","rootofnightmares","eaterofworlds","eaterofworldsprestige","pantheon","paleheart","prophecy","salvationsedge","desertperpetual1","desertperpetual2","prismatic"];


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
  const [saved]=useState(()=>{try{const p=JSON.parse(localStorage.getItem("discordiny-armory-preview-v1")||"null");if(p&&Array.isArray(p.ranks)&&p.ranks.length===3&&p.ranks.every((v:unknown)=>typeof v==="number"&&Number.isInteger(v)&&v>=1&&v<=50)&&Array.isArray(p.forged)&&p.forged.length===3&&p.forged.every((v:unknown)=>Array.isArray(v)&&v.every(n=>Number.isInteger(n)&&n>=0&&n<5))&&Array.isArray(p.attuned)&&p.attuned.length===3&&p.attuned.every((v:unknown)=>typeof v==="boolean"))return p as {ranks:number[];forged:number[][];attuned:boolean[]};}catch{/* storage unavailable */}return {ranks:[1,1,1],forged:[[],[],[]] as number[][],attuned:[false,false,false]};});
  const [previewRanks,setPreviewRanks]=useState(saved.ranks);
  const [forged,setForged]=useState(saved.forged);
  const [attuned,setAttuned]=useState(saved.attuned);
  useEffect(()=>{try{localStorage.setItem("discordiny-armory-preview-v1",JSON.stringify({ranks:previewRanks,forged,attuned}));}catch{/* storage unavailable */}},[previewRanks,forged,attuned]);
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
    <header className="collections-topline"><ArsenalIcon kind="armor" className="collections-emblem"/><div><span className="vault-eyebrow">ARSENAL / ARMORY</span><h1>ARMOR COLLECTIONS</h1></div><span className="armory-preview-label">BETA · SIMULATION</span></header>
    <nav className="armory-controls" aria-label="Armory classes"><button type="button" aria-label="Previous class" onClick={()=>move(-1)}>‹</button>{CLASSES.map((cls,index)=><button type="button" key={cls} aria-pressed={active===index} onClick={()=>{if(index!==active) move((index-active+3)%3===1?1:-1);}}>{cls}</button>)}<button type="button" aria-label="Next class" onClick={()=>move(1)}>›</button></nav>
    {status&&<p className="armory-status" role="status">{status}</p>}
    <div className="armory-overview"><div><small>ARMORY POWER · SIMULATED</small><strong>+{fmt(displayPower)}</strong></div><div><small>SET EVOLUTIONS</small><strong>{previewRanks.reduce((sum,r)=>sum+r,0)} / 150</strong></div><button disabled={Object.keys(animations).length>0} onClick={()=>{setPreviewRanks([1,1,1]);setForged([[],[],[]]);setAttuned([false,false,false]);}}>RESET PREVIEW</button></div><div className="armory-cinematic-previews"><small>MAJOR EVOLUTION ANIMATION PREVIEWS · NO PROGRESSION</small>{ARMORY_MAJOR_RANKS.map(rank=><button key={rank} disabled={cinematic!==null||Object.keys(animations).length>0} onClick={()=>setCinematic({rank,mode:"preview"})}>{RARITIES[tier(rank)]}</button>)}</div><p className="armory-status">Simulation only · saved on this browser · no real materials or Power affected.</p>
    <div className={"armory-classes "+(direction>0?"armory-forward":"armory-backward")} onTouchStart={e=>{touch.current={x:e.touches[0].clientX,y:e.touches[0].clientY};}} onTouchCancel={()=>{touch.current=null;}} onTouchEnd={e=>{
      const start=touch.current;touch.current=null;if(!start)return;
      const dx=e.changedTouches[0].clientX-start.x,dy=e.changedTouches[0].clientY-start.y;
      if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy)*1.3)move(dx<0?1:-1);
    }}>
    {CLASSES.map((cls,index)=>{const rank=previewRanks[index];const currentSet=ARMORY_NAMES[rank-1];const folder=SET_FOLDERS[rank-1];const target=Math.min(50,rank+1);const cost=COSTS[tier(target)];const leaf=leaves[target]??0;return <section key={cls} data-rarity={tier(rank)} className={"armory-class"+(active===index?" armory-active":"")+(animations[index]?" armory-evolving armory-"+animations[index].phase:"")}>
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
      {rank<50?<div className={"armory-evolution-preview"+(leaf?" major":"")}><strong>EVOLVE · RANK {target} / {RARITIES[tier(target)]}</strong><div className="armory-forge-track">{SLOT_NAMES.map((n,i)=><span key={n} className={forged[index].includes(i)?"complete":""}/>)}</div><small>{forged[index].length}/5 pieces forged</small><div className="armory-attunement"><b>ATTUNEMENT</b>{leaf>0?<><small>{attuned[index]?"✓":"○"} Major evolution attunement</small><small>Destiny 2 requirements not finalized · available for simulation</small></>:(objectives[target]??[]).map(task=><small key={task}>{attuned[index]?"✓":"○"} {task}</small>)}</div><label><input type="checkbox" disabled={!!animations[index]} checked={attuned[index]} onChange={e=>setAttuned(old=>old.map((v,i)=>i===index?e.target.checked:v))}/> Simulate attunement completion</label><div className="armory-evolve-cost"><Cost name="Glimmer" amount={cost[3]*(leaf?5:1)}/>{leaf>0&&<Cost name="Lumia Leaves" amount={leaf}/>}<b className="armory-power">+{fmt(powerAt(target)-powerAt(rank))} Power</b></div><button disabled={!!animations[index]||cinematic!==null||!canSimulateArmoryEvolution(rank,target,forged[index],attuned[index])} onClick={()=>evolve(index,target)}>{leaf>0?"SIMULATE MAJOR EVOLUTION":"EVOLVE"}</button></div>:<strong>PRISMATIC COMPLETE</strong>}
      {animations[index]&&!leaves[animations[index].rank]&&<ArmoryLevelBurst rarity={tier(animations[index].rank)} compact/>}
      {animations[index]?.phase==="reveal"&&<div className="armory-power-float" role="status">+{fmt(animations[index].power)} POWER</div>}
    </section>;})}
    </div>
  </div></main>{cinematic!==null&&<div className="armory-cinematic" data-rarity={tier(cinematic.rank)} role="dialog" aria-modal="true" aria-label={cinematic.mode==="preview"?"Major evolution animation preview":"Simulated major evolution"} onClick={()=>setCinematic(null)}>
      <ArmoryLevelBurst rarity={tier(cinematic.rank)}/>
      <div className="armory-cinematic-title" onClick={event=>event.stopPropagation()}>
        <small>{cinematic.mode==="preview"?"ANIMATION PREVIEW":cinematic.cls?.toUpperCase()+" · SIMULATED EVOLUTION"} · RANK {cinematic.rank}</small>
        <h2>{RARITIES[tier(cinematic.rank)]}</h2><p>{cinematic.rank===50?"TRANSCENDENCE":"ASCENSION"}</p>
        <button type="button" autoFocus onClick={()=>setCinematic(null)}>{cinematic.mode==="preview"?"CLOSE PREVIEW":"CONTINUE"}</button>
      </div>
    </div>}</div>;
}
