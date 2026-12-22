import {useEffect,useState} from "react";
import TopBar from "../components/TopBar";
import {getUiIcon} from "../lib/uiIcons";
import {getDestinationBanner} from "../lib/destinationBanners";
import {advanceOrbitPreview,changeOrbitPreviewLevel,claimOrbitPreview,completeAvailableObjectives,crateTotal,createOrbitPreview,orbitUnlocks,stockTotal,toggleOrbitObjective,CRATE_KINDS,CRATE_RARITIES,ORBIT_IDS,type CrateKind,type CrateRarity,type OrbitConceptData,type OrbitId,type OrbitStock,type OrbitPreviewState} from "../../shared/orbit-concept";
import "./OrbitConcept.css";

const format=(value:number)=>value.toLocaleString();
const title=(name:string)=>name[0].toUpperCase()+name.slice(1);
const time=(seconds:number)=>{const s=Math.ceil(Math.max(0,seconds)),h=Math.floor(s/3600),m=Math.floor(s/60)%60;return h? h+"h "+String(m).padStart(2,"0")+"m":m+"m "+String(s%60).padStart(2,"0")+"s";};
const names:Record<CrateKind,string>={weapon:"Weapon Material Crate",currency:"Currency Crate",armor:"Armor Material Crate",random:"Random Material Crate"};
const contents:Record<CrateKind,string>={weapon:"Enhancement Cores, Prisms, Ascendant Shards and Alloys",currency:"Glimmer, Lumia Leaves and Weapon Tokens",armor:"Armor Plating and Synthweave",random:"A random material or currency bundle"};
const suffixes:Partial<Record<string,string>>={"rare-armor":"(2)","legendary-armor":"(3)","legendary-random":"(1)"};
const assetBase="https://assets.discordiny.com/icons/exploration/";
function ExplorationIcon({name,suffix="",className=""}:{name:string;suffix?:string;className?:string}){
  // Some uploaded artwork keeps the exported (1)/(2)/(3) suffix. Support
  // both exact attachment names and cleaned object keys without repo copies.
  const [fallback,setFallback]=useState(false);
  return <img key={name+suffix} className={className} src={assetBase+encodeURIComponent(name+(fallback?"":suffix)+".webp")} alt="" onError={()=>{if(suffix&&!fallback)setFallback(true);}}/>;
}
function CrateIcon({rarity,kind}:{rarity:CrateRarity;kind:CrateKind}){
  return <ExplorationIcon name={rarity.toUpperCase()+" "+names[kind]} suffix={suffixes[rarity+"-"+kind]}/>;
}
function EngramIcon({id}:{id:OrbitId}){return <ExplorationIcon name={title(id)+" Engram"} suffix="(1)"/>;}
function StockTiles({stock,data,all=false}:{stock:OrbitStock;data:OrbitConceptData;all?:boolean}){
  return <div className="orbit-stock-tiles">{CRATE_RARITIES.map(rarity=>(all||crateTotal(stock,rarity)>0)&&<div className={"orbit-stock-tile "+rarity} key={rarity} title={CRATE_KINDS.map(kind=>names[kind]+": "+format(stock.crates[rarity][kind])).join("\n")}><CrateIcon rarity={rarity} kind="random"/><span><b>{format(crateTotal(stock,rarity))}</b><small>{title(rarity)}</small></span></div>)}{ORBIT_IDS.map(id=>(all||stock.engrams[id]>0)&&<div className={"orbit-stock-tile "+id} key={id} title={title(id)+" Engrams: weapons from unlocked "+title(id)+" Orbit destinations"}><EngramIcon id={id}/><span><b>{format(stock.engrams[id])}</b><small>{title(id)}</small></span></div>)}<div className="orbit-stock-tile" title={"Weapon Token every "+data.tokenHours+" hours"}><img src={getUiIcon("currencies/weapon-token.png")} alt=""/><span><b>{format(stock.tokens)}</b><small>Tokens</small></span></div></div>;
}
function ExplorationCard({data,state,onClaim,onDetails}:{data:OrbitConceptData;state:OrbitPreviewState;onClaim:()=>void;onDetails:()=>void}){
  const access=orbitUnlocks(data,state),n=access.destinations.length,capped=state.elapsedSeconds>=data.capHours*3600;
  const expectedRate=n*3600/data.crateSeconds*(access.orbit?CRATE_RARITIES.reduce<number>((sum,rarity)=>sum+access.orbit!.rarityOdds[rarity],0)/100:0);
  return <section className={"orbit-exploration-card orbit-"+(access.orbit?.id??"locked")} aria-label="Exploration card preview">
    <header className="orbit-card-head"><div><span className="orbit-eyebrow">EXPLORATION</span><h2>{access.orbit?.name??"Awaiting deployment"}</h2><p>{n} / {data.orbits.reduce((sum,o)=>sum+o.destinations.length,0)} destinations unlocked · {expectedRate.toLocaleString(undefined,{maximumFractionDigits:1})} crates/hr avg.</p></div><div className="orbit-timer"><b>{time(state.elapsedSeconds)}</b><span>/ {data.capHours}h</span></div></header>
    <progress max={data.capHours*3600} value={state.elapsedSeconds} aria-label="Exploration accumulation"/>
    <StockTiles stock={state.stock} data={data} all/>
    <div className="orbit-card-foot"><span>{capped?<strong className="orbit-cargo-full">Ship Cargo FULL</strong>:n? "Next crate in "+time((data.crateSeconds-state.crateWork)/n):"Complete a destination objective to begin"}</span><button type="button" className="orbit-secondary" onClick={onDetails}>Rewards &amp; orbits</button><button type="button" className="orbit-claim" disabled={!stockTotal(state.stock)} onClick={onClaim}>CLAIM</button></div>
  </section>;
}
function RewardDetails({data,state,stock,receipt=false}:{data:OrbitConceptData;state:OrbitPreviewState;stock:OrbitStock;receipt?:boolean}){
  const access=orbitUnlocks(data,state);
  return <div className="orbit-reward-details">
    <div className="orbit-crate-matrix">{CRATE_RARITIES.map(rarity=><section className={"orbit-rarity "+rarity} key={rarity}><header><h3>{title(rarity)}</h3><span>{receipt?format(crateTotal(stock,rarity))+" crates":(access.orbit?.rarityOdds[rarity]===100?"Guaranteed":(access.orbit?.rarityOdds[rarity]??0)+"% bonus / cycle")}</span></header><div className="orbit-crate-grid">{CRATE_KINDS.map(kind=><div className="orbit-crate-item" key={kind} title={contents[kind]}><CrateIcon rarity={rarity} kind={kind}/><b>×{format(stock.crates[rarity][kind])}</b><small>{title(kind)}</small><span className="orbit-crate-content">{contents[kind]}</span></div>)}</div></section>)}</div>
    <div className="orbit-crate-legend">{CRATE_KINDS.map(kind=><div key={kind}><b>{names[kind]}</b><span>{contents[kind]}</span></div>)}</div><div className="orbit-engram-grid">{access.groups.map(group=>{const id=group.orbit.id,active=group.unlocked.length>0;return <section className={"orbit-engram-item "+id} key={id}><EngramIcon id={id}/><div><h3>{title(id)} Engram <b>×{stock.engrams[id]}</b></h3><p>{group.unlocked.map(d=>d.name).join(" · ")||"No unlocked destinations"}</p>{!receipt&&<small>{active?state.elapsedSeconds>=data.capHours*3600?"Ship Cargo FULL":"Guaranteed in "+time(data.engramHours*3600-state.engramProgress[id]):"Locked"}{active?" · "+(data.bonusEngramChance*100).toFixed(2)+"% bonus chance / cycle":""}</small>}</div></section>;})}</div>
    <div className="orbit-token-line"><img src={getUiIcon("currencies/weapon-token.png")} alt=""/><b>{format(stock.tokens)} Weapon Tokens</b>{!receipt&&<span>{access.orbit?state.elapsedSeconds>=data.capHours*3600?"Ship Cargo FULL":"Next guaranteed in "+time(data.tokenHours*3600-state.elapsedSeconds%(data.tokenHours*3600)):"Unlock a destination"} · 1 every {data.tokenHours}h</span>}</div>
  </div>;
}
function Destinations({data,state,onToggle}:{data:OrbitConceptData;state:OrbitPreviewState;onToggle:(source:string)=>void}){
  const access=orbitUnlocks(data,state);
  return <div className="orbit-destination-groups">{access.groups.map(group=><section className={"orbit-destination-group "+group.orbit.id} key={group.orbit.id}>
    <header><div><h3>{group.orbit.name}</h3><p>{group.unlocked.length} / {group.destinations.length} unlocked{group.accessible?"":" · Complete previous orbit first"}</p><p>{group.orbit.rarityOdds.uncommon}% U · {group.orbit.rarityOdds.rare}% R · {group.orbit.rarityOdds.legendary}% L</p></div><span>{group.unlocked.length?access.orbit?.id===group.orbit.id?"Active":"Unlocked":"Locked"}</span></header>
    <div className="orbit-destination-grid">{group.destinations.map(d=><article className={"orbit-destination"+(d.unlocked?" unlocked":"")} key={d.source} style={{backgroundImage:'linear-gradient(180deg,rgba(8,12,17,.30),rgba(8,12,17,.97) 90%),url("'+getDestinationBanner(d.source)+'")'}}>
      <h4>{d.name}</h4><div className="orbit-destination-requirement"><span className={d.levelReady?"met":""}>{d.levelReady?"✓":"○"} Level {d.level}</span><span className={d.objectiveComplete?"met":""}>{d.objectiveComplete?"✓":"○"} Objective</span></div>
      <button type="button" disabled={!d.available&&!d.objectiveComplete} aria-pressed={d.objectiveComplete} onClick={()=>onToggle(d.source)}>{d.objectiveComplete?"Completed · undo":d.available?"Simulate completion":!group.accessible?"Previous orbit required":"Level locked"}</button>
    </article>)}</div>
  </section>)}</div>;
}

function Simulator({data}:{data:OrbitConceptData}){
  const [state,setState]=useState(()=>createOrbitPreview(data));
  const [receipt,setReceipt]=useState<OrbitStock|null>(null);
  const [mobile,setMobile]=useState(false),[details,setDetails]=useState(true);
  const advance=(seconds:number)=>setState(current=>advanceOrbitPreview(data,current,seconds));
  const access=orbitUnlocks(data,state);
  function reset(){setState(createOrbitPreview(data,1));setReceipt(null);}
  function claim(){setReceipt(state.stock);setState(current=>claimOrbitPreview(current));setDetails(true);}
  return <>
    <header className="orbit-heading"><a href="/activities">‹ Back to Director</a><h1>Exploration concept</h1><p>Owner simulator · No real rewards or progression changes</p></header>
    <section className="orbit-sim-tools" aria-label="Simulation controls">
      <div className="orbit-tool-group"><label htmlFor="orbit-level">Guardian level</label><div><input id="orbit-level" type="number" min={0} step={1} value={state.level} onChange={event=>setState(current=>changeOrbitPreviewLevel(current,Number(event.target.value)))}/><button type="button" onClick={()=>setState(current=>changeOrbitPreviewLevel(current,data.level))}>My level ({data.level})</button><button type="button" onClick={()=>setState(current=>completeAvailableObjectives(data,current))}>Complete available objectives</button></div></div>
      <div className="orbit-tool-group"><span>Advance exploration clock</span><div>{[[120,"+2m"],[3600,"+1h"],[21600,"+6h"],[28800,"+8h"],[86400,"24h"]].map(([seconds,label])=><button type="button" key={label} disabled={!access.orbit||state.elapsedSeconds>=data.capHours*3600} onClick={()=>advance(Number(seconds))}>{label}</button>)}<button type="button" onClick={reset}>Reset simulation</button></div></div>
      <div className="orbit-tool-group"><span>Card size</span><div><button type="button" aria-pressed={!mobile} onClick={()=>setMobile(false)}>Desktop</button><button type="button" aria-pressed={mobile} onClick={()=>setMobile(true)}>Mobile</button></div></div>
    </section>
    <div className={"orbit-preview-frame"+(mobile?" orbit-preview-mobile":"")}><ExplorationCard data={data} state={state} onClaim={claim} onDetails={()=>setDetails(value=>!value)}/></div>
    {receipt&&<section className="orbit-panel orbit-receipt" aria-live="polite"><header className="orbit-panel-head"><div><h2>Simulated claim</h2><p>{format(stockTotal(receipt))} rewards collected. No actual inventory changes.</p></div><button className="orbit-secondary" type="button" onClick={()=>setReceipt(null)}>Dismiss</button></header><RewardDetails data={data} state={state} stock={receipt} receipt/><p className="orbit-note">Crates and engrams are the reward items. Their exact opening amounts and weapon rolls will be balanced later.</p></section>}
    {details&&<section className="orbit-panel"><header className="orbit-panel-head"><div><h2>Accumulated rewards</h2><p>Each destination generates an Uncommon crate every {data.crateSeconds/60} minutes. Higher orbits add independent Rare and Legendary drops.</p></div></header><RewardDetails data={data} state={state} stock={state.stock}/></section>}
    <section className="orbit-panel"><header className="orbit-panel-head"><div><h2>Destination progression</h2><p>Reach a destination’s level and complete its objective. Finish each orbit before unlocking destinations in the next.</p></div><span className="orbit-note">Proposed levels</span></header><Destinations data={data} state={state} onToggle={source=>setState(current=>toggleOrbitObjective(data,current,source))}/></section>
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
