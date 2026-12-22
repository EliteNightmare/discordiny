import {useEffect,useState} from "react";
import TopBar from "../components/TopBar";
import {getUiIcon} from "../lib/uiIcons";
import {EXPLORATION_CRATE_NAMES as names,getExplorationCrateIcon,getExplorationEngramIcon} from "../lib/explorationIcons";
import {getDestinationBanner} from "../lib/destinationBanners";
import {advanceOrbitPreview,changeOrbitPreviewLevel,claimOrbitPreview,crateTotal,createOrbitPreview,orbitUnlocks,stockTotal,toggleOrbitObjective,CRATE_KINDS,CRATE_RARITIES,ORBIT_IDS,type CrateKind,type CrateRarity,type OrbitConceptData,type OrbitId,type OrbitStock,type OrbitPreviewState} from "../../shared/orbit-concept";
import "./OrbitConcept.css";

const format=(value:number)=>value.toLocaleString();
const title=(name:string)=>name[0].toUpperCase()+name.slice(1);
const time=(seconds:number)=>{const s=Math.ceil(Math.max(0,seconds)),h=Math.floor(s/3600),m=Math.floor(s/60)%60;return h? h+"h "+String(m).padStart(2,"0")+"m":m+"m "+String(s%60).padStart(2,"0")+"s";};
const contents:Record<CrateKind,string>={weapon:"Enhancement Cores, Prisms, Ascendant Shards and Alloys",currency:"Glimmer, Lumia Leaves and Weapon Tokens",armor:"Armor Plating and Synthweave",random:"A random material or currency bundle"};
function CrateIcon({rarity,kind}:{rarity:CrateRarity;kind:CrateKind}){
  return <img src={getExplorationCrateIcon(rarity,kind)} alt="" loading="lazy"/>;
}
function EngramIcon({id}:{id:OrbitId}){return <img src={getExplorationEngramIcon(id)} alt="" loading="lazy"/>;}
type CargoDetail=CrateRarity|OrbitId|"tokens";
function StockTiles({stock,data,state,detail,onDetail,receipt}:{stock:OrbitStock;data:OrbitConceptData;state:OrbitPreviewState;detail:CargoDetail|null;onDetail:(detail:CargoDetail)=>void;receipt:boolean}){
  const access=orbitUnlocks(data,state);
  return <div className="orbit-stock-tiles">{CRATE_RARITIES.map(rarity=>{
    const amount=crateTotal(stock,rarity),locked=!receipt&&!access.orbit?.rarityOdds[rarity]&&!amount;
    return <button type="button" className={"orbit-stock-tile "+rarity+(locked?" locked":"")} key={rarity} aria-pressed={detail===rarity} title={title(rarity)+" crates · "+format(amount)} onClick={()=>onDetail(rarity)}><CrateIcon rarity={rarity} kind="random"/><b>{format(amount)}</b><small>{title(rarity)}</small></button>;
  })}{ORBIT_IDS.map(id=>{
    const amount=stock.engrams[id],locked=!receipt&&!access.active.some(group=>group.orbit.id===id)&&!amount;
    return <button type="button" className={"orbit-stock-tile "+id+(locked?" locked":"")} key={id} aria-pressed={detail===id} title={title(id)+" Engrams · "+format(amount)} onClick={()=>onDetail(id)}><EngramIcon id={id}/><b>{format(amount)}</b><small>{title(id)}</small></button>;
  })}<button type="button" className="orbit-stock-tile" aria-pressed={detail==="tokens"} title={"Weapon Token every "+data.tokenHours+" hours"} onClick={()=>onDetail("tokens")}><img src={getUiIcon("currencies/weapon-token.png")} alt=""/><b>{format(stock.tokens)}</b><small>Tokens</small></button></div>;
}
function CargoBreakdown({data,state,stock,detail,receipt,onClose}:{data:OrbitConceptData;state:OrbitPreviewState;stock:OrbitStock;detail:CargoDetail;receipt:boolean;onClose:()=>void}){
  const access=orbitUnlocks(data,state),capped=state.elapsedSeconds>=data.capHours*3600;
  let content;
  if(CRATE_RARITIES.includes(detail as CrateRarity)){
    const rarity=detail as CrateRarity,chance=access.orbit?.rarityOdds[rarity]??0;
    content=<><header><b>{title(rarity)} crates</b><span>{receipt?format(crateTotal(stock,rarity))+" claimed":chance===100?"Guaranteed every cycle":chance?chance+"% bonus every cycle":"Not yet unlocked"}</span><button type="button" onClick={onClose} aria-label="Close cargo details">×</button></header><div className="orbit-crate-breakdown">{CRATE_KINDS.map(kind=><div key={kind} title={names[kind]+": "+contents[kind]}><CrateIcon rarity={rarity} kind={kind}/><b>×{format(stock.crates[rarity][kind])}</b><small>{title(kind)}</small></div>)}</div><p>{CRATE_KINDS.map(kind=>title(kind)+": "+contents[kind]).join(" · ")}</p></>;
  }else if(detail==="tokens"){
    content=<><header><b>Weapon Tokens</b><span>{receipt?format(stock.tokens)+" claimed":"1 every "+data.tokenHours+"h"}</span><button type="button" onClick={onClose} aria-label="Close cargo details">×</button></header>{!receipt&&<p>{capped?"Ship Cargo FULL":access.orbit?"Next guaranteed token in "+time(data.tokenHours*3600-state.elapsedSeconds%(data.tokenHours*3600)):"Unlock a destination to begin."}</p>}</>;
  }else{
    const id=detail as OrbitId,group=access.groups.find(group=>group.orbit.id===id),active=!!group?.unlocked.length;
    content=<><header><b>{title(id)} Engram</b><span>{receipt?format(stock.engrams[id])+" claimed":active?"1 every "+data.engramHours+"h":"Not yet unlocked"}</span><button type="button" onClick={onClose} aria-label="Close cargo details">×</button></header>{active&&<p>Weapon pools: {group?.unlocked.map(d=>d.name).join(" · ")}</p>}{!receipt&&active&&<p>{capped?"Ship Cargo FULL":"Next guaranteed engram in "+time(data.engramHours*3600-state.engramProgress[id])} · {(data.bonusEngramChance*100).toFixed(2)}% bonus per cycle</p>}</>;
  }
  return <div className={"orbit-cargo-breakdown "+detail} role="region" aria-label="Cargo details">{content}</div>;
}
function NextObjective({data,state,onComplete}:{data:OrbitConceptData;state:OrbitPreviewState;onComplete:(source:string)=>void}){
  const objective=orbitUnlocks(data,state).nextObjective;
  if(!objective)return <div className="orbit-next-objective orbit-all-unlocked"><span>✓</span><div><b>All destinations unlocked</b><small>Maximum exploration rewards active</small></div></div>;
  return <div className="orbit-next-objective" style={{backgroundImage:'linear-gradient(90deg,rgba(8,12,17,.92),rgba(8,12,17,.72)),url("'+getDestinationBanner(objective.source)+'")'}}>
    <div><small>NEXT DESTINATION</small><b>{objective.name}</b><span className={objective.levelReady?"met":""}>{objective.levelReady?"✓":"○"} Level {objective.level} · {objective.objectiveComplete?"Objective complete":"Objective pending"}</span></div>
    <button type="button" disabled={!objective.available||objective.objectiveComplete} onClick={()=>onComplete(objective.source)}>{objective.levelReady?"Simulate completion":"Level locked"}</button>
  </div>;
}
function ExplorationCard({data,state,onClaim,onComplete,receipt,onCloseReceipt}:{data:OrbitConceptData;state:OrbitPreviewState;onClaim:()=>void;onComplete:(source:string)=>void;receipt:OrbitStock|null;onCloseReceipt:()=>void}){
  const access=orbitUnlocks(data,state),n=access.destinations.length,capped=state.elapsedSeconds>=data.capHours*3600;
  const [detail,setDetail]=useState<CargoDetail|null>(null);
  const expectedRate=n*3600/data.crateSeconds*(access.orbit?CRATE_RARITIES.reduce<number>((sum,rarity)=>sum+access.orbit!.rarityOdds[rarity],0)/100:0);
  const stock=receipt??state.stock;
  return <section className={"orbit-exploration-card orbit-"+(access.orbit?.id??"locked")} aria-label="Exploration card preview">
    <header className="orbit-card-head"><div><span className="orbit-eyebrow">EXPLORATION</span><h2>{access.orbit?.name??"Awaiting deployment"}</h2><p>{n} / {data.orbits.reduce((sum,o)=>sum+o.destinations.length,0)} destinations · {expectedRate.toLocaleString(undefined,{maximumFractionDigits:1})} crates/hr avg.</p></div><div className="orbit-timer"><b>{time(state.elapsedSeconds)}</b><span>/ {data.capHours}h</span></div></header>
    <progress max={data.capHours*3600} value={state.elapsedSeconds} aria-label="Exploration accumulation"/>
    {receipt&&<div className="orbit-claim-summary" role="status"><span>Simulated claim · {format(stockTotal(receipt))} rewards</span><button type="button" onClick={()=>{onCloseReceipt();setDetail(null);}}>Back to cargo</button></div>}
    <StockTiles stock={stock} data={data} state={state} detail={detail} receipt={!!receipt} onDetail={value=>setDetail(current=>current===value?null:value)}/>
    {detail&&<CargoBreakdown data={data} state={state} stock={stock} detail={detail} receipt={!!receipt} onClose={()=>setDetail(null)}/>}
    <div className="orbit-card-foot"><span>{capped?<strong className="orbit-cargo-full">Ship Cargo FULL</strong>:n?"Next crate in "+time((data.crateSeconds-state.crateWork)/n):"Unlock a destination to begin"}</span><button type="button" className="orbit-claim" disabled={!stockTotal(state.stock)} onClick={()=>{onClaim();setDetail(null);}}>CLAIM</button></div>
    <NextObjective data={data} state={state} onComplete={onComplete}/>
  </section>;
}

function Simulator({data}:{data:OrbitConceptData}){
  const [state,setState]=useState(()=>createOrbitPreview(data));
  const [receipt,setReceipt]=useState<OrbitStock|null>(null);
  const [mobile,setMobile]=useState(false);
  const [resetKey,setResetKey]=useState(0);
  const advance=(seconds:number)=>{setReceipt(null);setState(current=>advanceOrbitPreview(data,current,seconds));};
  const access=orbitUnlocks(data,state);
  function reset(){setState(createOrbitPreview(data,1));setReceipt(null);setResetKey(key=>key+1);}
  function claim(){setReceipt(state.stock);setState(current=>claimOrbitPreview(current));}
  return <>
    <header className="orbit-heading"><a href="/activities">‹ Back to Director</a><h1>Exploration concept</h1><p>Owner simulator · No real rewards or progression changes</p></header>
    <section className="orbit-sim-tools" aria-label="Simulation controls">
      <div className="orbit-tool-group"><label htmlFor="orbit-level">Guardian level</label><div><input id="orbit-level" type="number" min={0} step={1} value={state.level} onChange={event=>setState(current=>changeOrbitPreviewLevel(current,Number(event.target.value)))}/><button type="button" onClick={()=>setState(current=>changeOrbitPreviewLevel(current,data.level))}>My level ({data.level})</button></div></div>
      <div className="orbit-tool-group"><span>Advance exploration clock</span><div>{[[120,"+2m"],[3600,"+1h"],[21600,"+6h"],[28800,"+8h"],[86400,"24h"]].map(([seconds,label])=><button type="button" key={label} disabled={!access.orbit||state.elapsedSeconds>=data.capHours*3600} onClick={()=>advance(Number(seconds))}>{label}</button>)}<button type="button" onClick={reset}>Reset simulation</button></div></div>
      <div className="orbit-tool-group"><span>Card size</span><div><button type="button" aria-pressed={!mobile} onClick={()=>setMobile(false)}>Desktop</button><button type="button" aria-pressed={mobile} onClick={()=>setMobile(true)}>Mobile</button></div></div>
    </section>
    <div className={"orbit-preview-frame"+(mobile?" orbit-preview-mobile":"")}><ExplorationCard key={resetKey} data={data} state={state} onClaim={claim} onComplete={source=>setState(current=>toggleOrbitObjective(data,current,source))} receipt={receipt} onCloseReceipt={()=>setReceipt(null)}/></div>
  </>;
}

export default function OrbitConcept(){
  const [data,setData]=useState<OrbitConceptData|null>(null);
  const [message,setMessage]=useState("Verifying owner access…");
  useEffect(()=>{
    const controller=new AbortController();
    fetch("/api/dev/orbit-concept",{credentials:"include",cache:"no-store",signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error(response.status===403||response.status===401?"This preview is only available to the Discordiny owner.":"The preview is unavailable.");
      const next=await response.json() as OrbitConceptData;
      if(!controller.signal.aborted)setData(next);
    }).catch(error=>{if(!controller.signal.aborted)setMessage(error instanceof Error?error.message:"The preview is unavailable.");});
    return()=>controller.abort();
  },[]);
  return <div className="orbit-concept-page"><TopBar/><main className="orbit-concept-shell">{data?<Simulator data={data}/>:<div className="orbit-concept-access"><p role="status">{message}</p><a href="/activities">Return to Director</a></div>}</main></div>;
}
