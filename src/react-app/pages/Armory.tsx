import { useEffect, useRef, useState } from "react";
import TopBar from "../components/TopBar";
import "./Vault.css";
import "./VaultCollections.css";
import "./Armory.css";
import { ARMORY_NAMES } from "./armoryNames";
const COSTS=[[15000,20000,25000,100000],[35000,45000,60000,250000],[75000,100000,125000,500000],[150000,200000,250000,1000000],[300000,400000,500000,2500000],[750000,1000000,1250000,5000000]];
const RARITIES=["Common","Uncommon","Rare","Legendary","Exotic","Prismatic"];
const tier=(rank:number)=>rank<=10?0:rank<=20?1:rank<=30?2:rank<=40?3:rank<=49?4:5;
const leaves:Record<number,number>={11:1000,21:2500,31:5000,41:7500,50:10000};
const shares=[[0,.4,0],[.4,0,0],[.4,.4,0],[0,0,.8],[.2,.2,.2]];
const materials=["Armor Plating","Synthweave","Spoils of Conquest"];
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
  const [previewRanks,setPreviewRanks]=useState([1,1,1]);
  const [forged,setForged]=useState<number[][]>([[],[],[]]);
  const [attuned,setAttuned]=useState([false,false,false]);
  const [active,setActive] = useState(0);
  const [direction,setDirection] = useState(1);
  const [keys,setKeys] = useState<string[]>([]);
  const [status,setStatus] = useState("Loading armor icons…");
  const [failed,setFailed] = useState<Record<string,number>>({});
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
  return <div className="vault-screen armory-screen"><TopBar/><main className="vault-page"><div className="armory-page collections-page">
    <header className="collections-topline"><span className="collections-emblem">✦</span><div><span className="vault-eyebrow">ARSENAL / ARMORY</span><h1>ARMOR COLLECTIONS</h1></div><span className="armory-preview-label">BETA · SIMULATION</span></header>
    <nav className="armory-controls" aria-label="Armory classes"><button type="button" aria-label="Previous class" onClick={()=>move(-1)}>‹</button>{CLASSES.map((cls,index)=><button type="button" key={cls} aria-pressed={active===index} onClick={()=>{if(index!==active) move((index-active+3)%3===1?1:-1);}}>{cls}</button>)}<button type="button" aria-label="Next class" onClick={()=>move(1)}>›</button></nav>
    {status&&<p className="armory-status" role="status">{status}</p>}
    <p className="armory-status">Preview only — forging and evolution do not spend real materials or grant Power.</p>
    <div className={"armory-classes "+(direction>0?"armory-forward":"armory-backward")} onTouchStart={e=>{touch.current={x:e.touches[0].clientX,y:e.touches[0].clientY};}} onTouchCancel={()=>{touch.current=null;}} onTouchEnd={e=>{
      const start=touch.current;touch.current=null;if(!start)return;
      const dx=e.changedTouches[0].clientX-start.x,dy=e.changedTouches[0].clientY-start.y;
      if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy)*1.3)move(dx<0?1:-1);
    }}>
    {CLASSES.map((cls,index)=>{const rank=previewRanks[index];const currentSet=ARMORY_NAMES[rank-1];const folder=SET_FOLDERS[rank-1];const target=Math.min(50,rank+1);const cost=COSTS[tier(target)];const leaf=leaves[target]??0;return <section key={cls} className={"armory-class"+(active===index?" armory-active":"")}>
      <header className="armory-class-heading"><span className="vault-eyebrow">RANK {rank} · {RARITIES[tier(rank)]}</span><h2>{cls}</h2><strong>{currentSet.set} · {currentSet.source}</strong></header>
      <div className="armory-pieces">{SLOT_NAMES.map((name,slot)=>{
        const slotLabel=slot===4?CLASS_ITEMS[index]:name;
        const label=currentSet[cls][slot];
        const key=findIcon(keys.filter(key=>key.toLowerCase().startsWith("armory/"+folder+"/")),cls,index,slot) ?? ("armory/"+folder+"/"+cls.toLowerCase()+"_"+SLOT_ALIASES[slot][0]+".png");
        const id=cls+":"+rank+":"+slot;
        const attempt=failed[id] ?? 0;
        const encoded=key.split("/").map(encodeURIComponent).join("/");
        const sources=["/api/game/armory/icon?key="+encodeURIComponent(key),"https://assets.discordiny.com/"+encoded,"https://pub-b121f30e191546c1a091aa9ebbd634d4.r2.dev/"+encoded];
        return <div className="armory-piece" key={label}><div className="armory-icon">{attempt<sources.length?<img key={key+":"+attempt} src={sources[attempt]} alt={label} draggable={false} onError={()=>setFailed(old=>({...old,[id]:attempt+1}))}/>:<span aria-label="Icon unavailable">◇</span>}</div><div className="armory-piece-info"><strong>{label}</strong><small>{slotLabel}</small>{attempt>=sources.length&&<small>Icon unavailable</small>}</div><div className="armory-material-costs">{rank<50&&<>{shares[slot].map((share,i)=>share>0&&<small key={i}>{fmt(cost[i]*share)} {materials[i]}</small>)}<button type="button" disabled={forged[index].includes(slot)} onClick={()=>setForged(old=>old.map((v,i)=>i===index?[...v,slot]:v))}>{forged[index].includes(slot)?"FORGED":"FORGE"}</button></>}</div></div>;
      })}</div>
      {rank<50?<div className="armory-evolution-preview"><strong>EVOLVE · RANK {target} / {RARITIES[tier(target)]}</strong><small>{forged[index].length}/5 pieces forged</small><label><input type="checkbox" checked={attuned[index]} onChange={e=>setAttuned(old=>old.map((v,i)=>i===index?e.target.checked:v))}/> Simulate attunement completion</label><small>{fmt(cost[3]*(leaf?5:1))} Glimmer {leaf>0&&" · "+fmt(leaf)+" Lumia Leaves"}</small><button disabled={forged[index].length!==5||!attuned[index]} onClick={()=>{setPreviewRanks(old=>old.map((v,i)=>i===index?target:v));setForged(old=>old.map((v,i)=>i===index?[]:v));setAttuned(old=>old.map((v,i)=>i===index?false:v));}}>EVOLVE</button></div>:<strong>PRISMATIC COMPLETE</strong>}
    </section>;})}
    </div>
  </div></main></div>;
}
