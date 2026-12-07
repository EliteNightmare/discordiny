import { useEffect, useRef, useState } from "react";
import TopBar from "../components/TopBar";
import "./Vault.css";
import "./VaultCollections.css";
import "./Armory.css";
import { ARMORY_NAMES } from "./armoryNames";
const currentSet = ARMORY_NAMES[0];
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
  const [auditOpen,setAuditOpen] = useState(false);
  const [auditErrors,setAuditErrors] = useState<Record<string,boolean>>({});
  const [missingOnly,setMissingOnly] = useState(false);
  const [active,setActive] = useState(0);
  const [direction,setDirection] = useState(1);
  const [keys,setKeys] = useState<string[]>([]);
  const [status,setStatus] = useState("Loading armor icons…");
  const [failed,setFailed] = useState<Record<string,number>>({});
  const auditKeys = new Map(keys.map(key=>[key.toLowerCase(),key]));
  const auditRows = ARMORY_NAMES.map((set,i)=>({set,folder:SET_FOLDERS[i],pieces:CLASSES.flatMap(cls=>SLOT_NAMES.map((_,slot)=>{const expected="armory/"+SET_FOLDERS[i]+"/"+cls.toLowerCase()+"_"+SLOT_ALIASES[slot][0]+".png";return {cls,label:set[cls][slot],expected,key:auditKeys.get(expected)};}))}));
  const missingCount = auditRows.reduce((n,row)=>n+row.pieces.filter(p=>!p.key||auditErrors[p.expected]).length,0);
  useEffect(()=>{if(!auditOpen)return;const close=(e:KeyboardEvent)=>{if(e.key==="Escape")setAuditOpen(false);};window.addEventListener("keydown",close);return()=>window.removeEventListener("keydown",close);},[auditOpen]);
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
    <header className="collections-topline"><span className="collections-emblem">✦</span><div><span className="vault-eyebrow">ARSENAL / ARMORY</span><h1>ARMOR COLLECTIONS</h1></div><button className="armory-audit-button" type="button" onClick={()=>setAuditOpen(true)}>ALL SETS / ICON CHECK</button></header>
    <nav className="armory-controls" aria-label="Armory classes"><button type="button" aria-label="Previous class" onClick={()=>move(-1)}>‹</button>{CLASSES.map((cls,index)=><button type="button" key={cls} aria-pressed={active===index} onClick={()=>{if(index!==active) move((index-active+3)%3===1?1:-1);}}>{cls}</button>)}<button type="button" aria-label="Next class" onClick={()=>move(1)}>›</button></nav>
    {status&&<p className="armory-status" role="status">{status}</p>}
    {keys.length>0&&<details className="armory-diagnostics"><summary>Icon diagnostics ({keys.length} PNG files)</summary><pre>{keys.join("\n")}</pre></details>}
    <div className={"armory-classes "+(direction>0?"armory-forward":"armory-backward")} onTouchStart={e=>{touch.current={x:e.touches[0].clientX,y:e.touches[0].clientY};}} onTouchCancel={()=>{touch.current=null;}} onTouchEnd={e=>{
      const start=touch.current;touch.current=null;if(!start)return;
      const dx=e.changedTouches[0].clientX-start.x,dy=e.changedTouches[0].clientY-start.y;
      if(Math.abs(dx)>40&&Math.abs(dx)>Math.abs(dy)*1.3)move(dx<0?1:-1);
    }}>
    {CLASSES.map((cls,index)=><section key={cls} className={"armory-class"+(active===index?" armory-active":"")}>
      <header className="armory-class-heading"><span className="vault-eyebrow">RANK 1</span><h2>{cls}</h2><strong>{currentSet.set} · Cosmodrome</strong></header>
      <div className="armory-pieces">{SLOT_NAMES.map((name,slot)=>{
        const slotLabel=slot===4?CLASS_ITEMS[index]:name;
        const label=currentSet[cls][slot];
        const key=findIcon(keys.filter(key=>/\/cosmodrome\//i.test(key)),cls,index,slot) ?? ("armory/cosmodrome/"+cls.toLowerCase()+"_"+SLOT_ALIASES[slot][0]+".png");
        const id=cls+":"+slot;
        const attempt=failed[id] ?? 0;
        const encoded=key.split("/").map(encodeURIComponent).join("/");
        const sources=["/api/game/armory/icon?key="+encodeURIComponent(key),"https://assets.discordiny.com/"+encoded,"https://pub-b121f30e191546c1a091aa9ebbd634d4.r2.dev/"+encoded];
        return <div className="armory-piece" key={label}><div className="armory-icon">{attempt<sources.length?<img key={key+":"+attempt} src={sources[attempt]} alt={label} draggable={false} onError={()=>setFailed(old=>({...old,[id]:attempt+1}))}/>:<span aria-label="Icon unavailable">◇</span>}</div><div className="armory-piece-info"><strong>{label}</strong><small>{slotLabel}</small>{attempt>=sources.length&&<small>Icon unavailable</small>}</div><div className="armory-material-costs" aria-hidden="true" /></div>;
      })}</div>
    </section>)}
    </div>
  </div></main>{auditOpen&&<div className="armory-audit-overlay" role="dialog" aria-modal="true" aria-label="All armor sets icon check">
    <header className="armory-audit-header"><div><h2>ARMORY · ALL 50 SETS</h2><p>{750-missingCount} / 750 icons listed · {missingCount} missing or failed {status&&" · "+status}</p></div><label><input type="checkbox" checked={missingOnly} onChange={e=>setMissingOnly(e.target.checked)}/> Missing only</label><button type="button" onClick={()=>setAuditOpen(false)}>CLOSE ✕</button></header>
    <div className="armory-audit-body">{auditRows.filter(row=>!missingOnly||row.pieces.some(p=>!p.key||auditErrors[p.expected])).map(row=><section className="armory-audit-set" key={row.folder}><h3>{row.set.rank}. {row.set.set} · {row.folder}</h3><div className="armory-audit-grid">{CLASSES.map(cls=><div key={cls}><h4>{cls}</h4><div className="armory-audit-pieces">{row.pieces.filter(p=>p.cls===cls).map(p=><div key={p.expected} className={"armory-audit-piece"+(!p.key||auditErrors[p.expected]?" armory-audit-missing":"")} title={p.expected}>{p.key&&!auditErrors[p.expected]?<img loading="lazy" src={"/api/game/armory/icon?key="+encodeURIComponent(p.key)} alt={p.label} onError={()=>setAuditErrors(old=>({...old,[p.expected]:true}))}/>:<span className="armory-audit-placeholder">MISSING</span>}<small>{p.label}</small></div>)}</div></div>)}</div></section>)}</div>
  </div>}</div>;
}
