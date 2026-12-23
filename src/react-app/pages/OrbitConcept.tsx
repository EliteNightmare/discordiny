import {useCallback,useEffect,useId,useRef,useState,type CSSProperties,type SyntheticEvent} from "react";
import {createPortal} from "react-dom";
import {MATERIAL_IDLE_MS,MATERIAL_FADE_MS} from "../lib/lootMaterialFeed";
import TopBar from "../components/TopBar";
import {getMaterialIcon,getUiIcon} from "../lib/uiIcons";
import {EXPLORATION_CRATE_NAMES as names,getExplorationCrateIcon,getExplorationEngramIcon,getExplorationOpeningVisual} from "../lib/explorationIcons";
import {findWeaponIcon,getWeaponImage,fallbackWeaponIconOnError} from "../lib/weaponIcons";
import {getDestinationBanner} from "../lib/destinationBanners";
import {availablePatrolBoost,applyPatrolBoost,advanceOrbitPreview,changeOrbitPreviewLevel,changeOrbitPreviewTokens,simulateOrbitPatrol,simulateOrbitObjectives,unlockOrbitDestination,claimOrbitPreview,crateTotal,createOrbitPreview,orbitUnlocks,stockTotal,CRATE_KINDS,CRATE_RARITIES,ORBIT_IDS,type CrateKind,type CrateRarity,type OrbitConceptData,type OrbitId,type OrbitStock,type OrbitPreviewState} from "../../shared/orbit-concept";
import {ENGRAM_WEAPON_CHANCE,expectedCrateContents,simulateOrbitClaim,type OrbitClaimResult,type OrbitWeaponDrop} from "../../shared/orbit-crate-rewards";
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
function StockTiles({stock,data,state,detail,onDetail}:{stock:OrbitStock;data:OrbitConceptData;state:OrbitPreviewState;detail:CargoDetail|null;onDetail:(detail:CargoDetail)=>void}){
  const access=orbitUnlocks(data,state);
  return <div className="orbit-stock-tiles">{CRATE_RARITIES.map(rarity=>{
    const amount=crateTotal(stock,rarity),locked=!access.orbit?.rarityOdds[rarity]&&!amount;
    return <button type="button" className={"orbit-stock-tile "+rarity+(locked?" locked":"")} key={rarity} aria-pressed={detail===rarity} title={title(rarity)+" crates · "+format(amount)} aria-label={title(rarity)+" crates: "+format(amount)} onClick={()=>onDetail(rarity)}><CrateIcon rarity={rarity} kind="random"/><b>{format(amount)}</b><small>{title(rarity)}</small></button>;
  })}{ORBIT_IDS.map(id=>{
    const amount=stock.engrams[id],locked=!access.active.some(group=>group.orbit.id===id)&&!amount;
    return <button type="button" className={"orbit-stock-tile "+id+(locked?" locked":"")} key={id} aria-pressed={detail===id} title={title(id)+" Engrams · "+format(amount)} aria-label={title(id)+" Engrams: "+format(amount)} onClick={()=>onDetail(id)}><EngramIcon id={id}/><b>{format(amount)}</b><small>{title(id)}</small></button>;
  })}<button type="button" className="orbit-stock-tile" aria-pressed={detail==="tokens"} title={"Weapon Token every "+data.tokenHours+" hours"} aria-label={"Weapon Tokens in cargo: "+format(stock.tokens)} onClick={()=>onDetail("tokens")}><img src={getUiIcon("currencies/weapon-token.png")} alt=""/><b>{format(stock.tokens)}</b><small>Tokens</small></button></div>;
}
function CargoBreakdown({data,state,stock,detail,onClose}:{data:OrbitConceptData;state:OrbitPreviewState;stock:OrbitStock;detail:CargoDetail;onClose:()=>void}){
  const access=orbitUnlocks(data,state),capped=state.elapsedSeconds>=data.capHours*3600;
  let content;
  if(CRATE_RARITIES.includes(detail as CrateRarity)){
    const rarity=detail as CrateRarity,chance=access.orbit?.rarityOdds[rarity]??0;
    content=<><header><b>{title(rarity)} crates</b><span>{chance===100?"Guaranteed every cycle":chance?chance+"% bonus every cycle":"Not yet unlocked"}</span><button type="button" onClick={onClose} aria-label="Close cargo details">×</button></header><div className="orbit-crate-breakdown">{CRATE_KINDS.map(kind=><div key={kind} title={names[kind]+": "+contents[kind]+" · Average per 100 opened: "+Object.entries(expectedCrateContents(rarity,kind,state.level)).map(([name,value])=>name+" "+(100*value).toLocaleString(undefined,{maximumFractionDigits:2})).join(", ")}><CrateIcon rarity={rarity} kind={kind}/><b>×{format(stock.crates[rarity][kind])}</b><small>{title(kind)}</small></div>)}</div><p>Open in bulk on claim. Hover over a crate type to see its average reward per 100 crates.</p></>;
  }else if(detail==="tokens"){
    content=<><header><b>Weapon Tokens</b><span>{"1 every "+data.tokenHours+"h"}</span><button type="button" onClick={onClose} aria-label="Close cargo details">×</button></header><p>{capped?"Ship Cargo FULL":access.orbit?"Next guaranteed token in "+time(data.tokenHours*3600-state.elapsedSeconds%(data.tokenHours*3600)):"Unlock a destination to begin."}</p></>;
  }else{
    const id=detail as OrbitId,group=access.groups.find(group=>group.orbit.id===id),active=!!group?.unlocked.length;
    content=<><header><b>{title(id)} Engram</b><span>{active?"1 every "+data.engramHours+"h":"Not yet unlocked"}</span><button type="button" onClick={onClose} aria-label="Close cargo details">×</button></header>{active&&<p>Weapon pools: {group?.orbit.destinations.map(d=>d.name).join(" · ")}. {ENGRAM_WEAPON_CHANCE*100}% chance for an unowned weapon · {(1-ENGRAM_WEAPON_CHANCE)*100}% chance for 1 Weapon Token. Completed collections always grant 1 token.</p>}{active&&<p>{capped?"Ship Cargo FULL":"Next guaranteed engram in "+time(data.engramHours*3600-state.engramProgress[id])} · {(data.bonusEngramChance*100).toFixed(2)}% bonus per cycle</p>}</>;
  }
  return <div className={"orbit-cargo-breakdown "+detail} role="region" aria-label="Cargo details">{content}</div>;
}
function NextObjective({data,state,onComplete}:{data:OrbitConceptData;state:OrbitPreviewState;onComplete:(source:string)=>void}){
  const objective=orbitUnlocks(data,state).nextObjective;
  const [expandedSource,setExpandedSource]=useState<string|null>(null);
  const detailsId=useId();
  if(!objective)return <div className="orbit-next-objective orbit-all-unlocked"><span>✓</span><div><b>All destinations unlocked</b><small>Maximum exploration rewards active</small></div></div>;
  const expanded=expandedSource===objective.source;
  const progress=(label:string,description:string,minutes:number,seconds:number,verified:number,simulated:number)=>{
    const done=seconds>=minutes*60;
    return <div className="orbit-objective-task" title={description+" · "+time(verified)+" verified"+(simulated?" · "+time(simulated)+" simulated":"")}><div className="orbit-objective-progress"><span className={done?"met":""}>{done?"✓ ":""}{label}</span><b className={done?"met":""}>{Math.min(minutes,Math.floor(seconds/60))}/{minutes}m</b></div><progress max={minutes*60} value={Math.min(seconds,minutes*60)} aria-label={description}/></div>;
  };
  return <div className="orbit-next-objective orbit-destination-upgrade" data-expanded={expanded} style={{backgroundImage:'linear-gradient(90deg,rgba(8,12,17,.94),rgba(8,12,17,.8)),url("'+getDestinationBanner(objective.source)+'")'}}>
    <button type="button" className="orbit-objective-mobile-toggle" aria-expanded={expanded} aria-controls={detailsId} onClick={()=>setExpandedSource(expanded?null:objective.source)}>
      <span className="orbit-objective-mobile-title"><b>{objective.name}</b><small className={objective.canUnlock?"met":""}>{objective.canUnlock?"Ready to unlock":"Level "+objective.level}</small></span>
      <span className="orbit-objective-mobile-counts"><span className={objective.anyPatrolReady?"met":""}>Any {Math.min(objective.anyPatrolMinutes,Math.floor(objective.anyPatrolSeconds/60))}/{objective.anyPatrolMinutes}m</span><span className={objective.patrolReady?"met":""}>Here {Math.min(objective.destinationMinutes,Math.floor(objective.patrolSeconds/60))}/{objective.destinationMinutes}m</span></span>
      <span className="orbit-objective-chevron" aria-hidden="true">{expanded?"⌃":"⌄"}</span>
    </button>
    <div className="orbit-objective-details" id={detailsId}>
    <div className="orbit-objective-info"><small>NEXT DESTINATION</small><b>{objective.name}</b>
      <span className={objective.levelReady?"met":""}>{objective.levelReady?"✓":"○"} Level {objective.level}</span>
      {progress("Any D2 patrol","Spend "+objective.anyPatrolMinutes+" minutes in any Destiny 2 patrol",objective.anyPatrolMinutes,objective.anyPatrolSeconds,objective.anyVerifiedSeconds,objective.anySimulatedSeconds)}
      {progress("Patrol in "+objective.name,"Spend "+objective.destinationMinutes+" minutes in "+objective.name+" in Destiny 2",objective.destinationMinutes,objective.patrolSeconds,objective.verifiedSeconds,objective.simulatedSeconds)}
    </div>
    <div className="orbit-upgrade-action"><span className={"orbit-upgrade-cost"+(objective.tokenReady?" met":"")} title={format(state.weaponTokens)+" simulated Weapon Tokens available"}><img src={getUiIcon("currencies/weapon-token.png")} alt="Weapon Tokens"/><strong>{objective.tokenCost}</strong><small> / {format(state.weaponTokens)} owned</small></span><button type="button" disabled={!objective.canUnlock} onClick={()=>onComplete(objective.source)}>UNLOCK</button></div>
    </div>
  </div>;
}
// Keep the opening presentation separate from claiming: the receipt is
// computed and committed once before this animation mounts, never by a timer.
const OPENING_DURATION_MS=1850;
function CargoOpening({receipt,onFinish}:{receipt:OrbitClaimResult;onFinish:()=>void}){
  const visual=getExplorationOpeningVisual(receipt.stock);
  const src=visual.url??getUiIcon("currencies/weapon-token.png");
  useEffect(()=>{
    const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer=window.setTimeout(onFinish,reduced?0:OPENING_DURATION_MS);
    return()=>window.clearTimeout(timer);
  },[onFinish]);
  return <section className={"orbit-cargo-opening "+visual.tone} aria-label="Opening exploration cargo">
    <div className="orbit-opening-horizon" aria-hidden="true"/>
    <div className="orbit-opening-rays" aria-hidden="true"/>
    <div className="orbit-opening-ring" aria-hidden="true"/>
    <div className={"orbit-opening-art "+(visual.type==="crate"?"split-crate":"single-item")} aria-hidden="true">
      {visual.type==="crate"?<><img className="orbit-opening-lid" src={src} alt=""/><img className="orbit-opening-base" src={src} alt=""/></>:<img className="orbit-opening-single" src={src} alt=""/>}
    </div>
    <div className="orbit-opening-flare" aria-hidden="true"/>
    <div className="orbit-opening-particles" aria-hidden="true">{Array.from({length:14},(_,index)=><i key={index} style={{"--spark-angle":index*360/14+"deg","--spark-distance":(65+(index%4)*13)+"px"} as CSSProperties}/>)}</div>
    <div className="orbit-opening-caption" role="status"><strong>Opening cargo…</strong><small>{format(crateTotal(receipt.stock))} crates · {format(ORBIT_IDS.reduce((sum,id)=>sum+receipt.stock.engrams[id],0))} engrams</small></div>
    <button className="orbit-opening-skip" type="button" onClick={onFinish} autoFocus>Skip</button>
  </section>;
}
function WeaponRevealIcon({weapon}:{weapon:OrbitWeaponDrop}){
  const generic=getUiIcon("general/weapon.png");
  const src=findWeaponIcon(weapon.source,weapon.name)??getWeaponImage(weapon.name)??generic;
  function recover(event:SyntheticEvent<HTMLImageElement>){
    const image=event.currentTarget,previous=image.getAttribute("src");
    fallbackWeaponIconOnError(event);
    if(image.getAttribute("src")===previous&&previous!==generic)image.src=generic;
  }
  return <img src={src} alt="" onError={recover}/>;
}
// A display-only overlay scoped to the simulator. No real HUD dispatches,
// level/profile fetches, announcements or account updates can originate here.
function SimulatedClaimPopups({receipt}:{receipt:OrbitClaimResult}){
  const [phase,setPhase]=useState<"visible"|"fading"|"hidden">("visible");
  const [showWeapons,setShowWeapons]=useState(receipt.weapons.length>0);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const fade=window.setTimeout(()=>setPhase("fading"),MATERIAL_IDLE_MS);
    const hide=window.setTimeout(()=>setPhase("hidden"),MATERIAL_IDLE_MS+MATERIAL_FADE_MS);
    return()=>{window.clearTimeout(fade);window.clearTimeout(hide);};
  },[]);
  useEffect(()=>{
    const node=dialog.current;
    if(!showWeapons||!node)return;
    node.showModal();
    return()=>{if(node.open)node.close();};
  },[showWeapons]);
  const totals=Object.entries(receipt.rewards).filter(([,amount])=>Number.isFinite(amount)&&amount>0);
  const unopened=ORBIT_IDS.reduce((sum,id)=>sum+receipt.unopened[id],0);
  const empty=!totals.length&&!receipt.weapons.length&&!unopened;
  const rail=phase!=="hidden"&&(totals.length>0||unopened>0||empty)?<aside className={"orbit-sim-loot-rail "+phase} aria-label="Simulated loot gained" aria-live="polite">
    <strong className="orbit-sim-loot-heading">SIMULATED LOOT · EXPLORATION</strong>
    {totals.map(([name,amount],index)=>{
      const icon=name==="XP"?getUiIcon("progression/xp.png"):getMaterialIcon(name);
      return <div key={name} className="orbit-sim-loot-row" style={{"--reveal-delay":Math.min(index,10)*35+"ms"} as CSSProperties}>{icon&&<img src={icon} alt=""/>}<div><b>+{format(amount)} {name}</b><small>from Exploration</small></div></div>;
    })}
    {unopened>0&&<div className="orbit-sim-loot-row"><div><b>{format(unopened)} unopened {unopened===1?"engram":"engrams"} retained</b><small>No weapon catalog available for these pools</small></div></div>}
    {empty&&<div className="orbit-sim-loot-row"><div><b>No whole material units this claim</b><small>from Exploration</small></div></div>}
  </aside>:null;
  if(!showWeapons)return rail?createPortal(rail,document.body):null;
  return createPortal(<dialog ref={dialog} className="orbit-sim-weapon-dialog" aria-label="Simulated weapons acquired" onCancel={e=>{e.preventDefault();setShowWeapons(false);}} onClick={e=>{if(e.target===e.currentTarget)setShowWeapons(false);}}>
    <section className="orbit-sim-weapon-panel">
      <header><span>SIMULATED ENGRAM REWARDS</span><button type="button" aria-label="Close weapon rewards" onClick={()=>setShowWeapons(false)}>×</button></header>
      <h2>{receipt.weapons.length===1?"Weapon acquired":receipt.weapons.length+" weapons acquired"}</h2>
      <div className="orbit-sim-weapon-grid">
        {receipt.weapons.map((weapon,index)=><article key={weapon.name} className={"orbit-sim-weapon-card"+(weapon.adept?" adept":"")} style={{"--reveal-delay":Math.min(index,14)*55+"ms"} as CSSProperties}>
          <div className="orbit-sim-weapon-art"><WeaponRevealIcon weapon={weapon}/></div>
          <div><small>{title(weapon.orbit)} Engram{weapon.adept?" · ADEPT":""}</small><b>{weapon.name}</b><span>{title(weapon.source)}</span></div>
        </article>)}
      </div>
      <footer><button type="button" autoFocus onClick={()=>setShowWeapons(false)}>CONTINUE</button></footer>
    </section>
    {rail}
  </dialog>,document.body);
}
function ExplorationCard({data,state,onClaim,onComplete,onBoost,onRefreshCredits,receipt,opening,onFinishOpening}:{data:OrbitConceptData;state:OrbitPreviewState;onClaim:()=>void;onComplete:(source:string)=>void;onBoost:()=>void;onRefreshCredits:()=>Promise<void>;receipt:OrbitClaimResult|null;opening:boolean;onFinishOpening:()=>void}){
  const access=orbitUnlocks(data,state),n=access.destinations.length,capped=state.elapsedSeconds>=data.capHours*3600;
  const boost=availablePatrolBoost(data,state),cycles=boost.reduce((sum,c)=>sum+c.available,0);
  const locked=(data.patrolCredits??[]).filter(c=>c.destination).reduce((sum,c)=>sum+Math.max(0,c.cycles-(state.patrolApplied[c.destination]??0)),0)-cycles;
  const [refreshing,setRefreshing]=useState(false),[refreshError,setRefreshError]=useState(false);
  const openingUrl=stockTotal(state.stock)>0?getExplorationOpeningVisual(state.stock).url:null;
  useEffect(()=>{
    if(!openingUrl)return;
    const image=new Image();
    image.src=openingUrl;
  },[openingUrl]);
  const [detail,setDetail]=useState<CargoDetail|null>(null);
  const [trackerOpen,setTrackerOpen]=useState(false);
  const expectedRate=n*3600/data.crateSeconds*(access.orbit?CRATE_RARITIES.reduce<number>((sum,rarity)=>sum+access.orbit!.rarityOdds[rarity],0)/100:0);
  const stock=state.stock;
  const displayElapsed=state.elapsedSeconds;
  const verifiedPlaytime=(data.patrolCredits??[]).reduce((sum,c)=>sum+c.seconds,0);
  return <section className={"orbit-exploration-card orbit-"+(access.orbit?.id??"locked")} aria-label="Exploration card preview">
    <div className="orbit-card-content" inert={opening}>
    <div className="orbit-cargo-column">
    <header className="orbit-card-head"><div><span className="orbit-eyebrow">EXPLORATION</span><h2>{access.orbit?.name??"Awaiting deployment"}</h2><p title={expectedRate.toLocaleString(undefined,{maximumFractionDigits:1})+" crates/hr avg."}>{n} / {data.orbits.reduce((sum,o)=>sum+o.destinations.length,0)} destinations<span className="orbit-rate-label"> · {expectedRate.toLocaleString(undefined,{maximumFractionDigits:1})} crates/hr avg.</span></p></div><div className="orbit-timer"><b>{time(displayElapsed)}</b><span>/ {data.capHours}h</span></div></header>
    <progress max={data.capHours*3600} value={displayElapsed} aria-label="Exploration accumulation"/>
    <StockTiles stock={stock} data={data} state={state} detail={detail} onDetail={value=>{setTrackerOpen(false);setDetail(current=>current===value?null:value);}}/>
    {detail&&<CargoBreakdown data={data} state={state} stock={stock} detail={detail} onClose={()=>setDetail(null)}/>}
    <div className="orbit-card-foot"><span>{capped?<strong className="orbit-cargo-full">Ship Cargo FULL</strong>:n?"Next crate in "+time((data.crateSeconds-state.crateWork)/n):"Unlock a destination to begin"}</span><button type="button" className="orbit-tracker-toggle" title="Patrol tracker and bonus cargo" aria-label="Patrol tracker and bonus cargo" aria-expanded={trackerOpen} onClick={()=>{setDetail(null);setTrackerOpen(open=>!open);}}>↻{cycles>0&&<b>{format(cycles)}</b>}</button><button type="button" className="orbit-claim" disabled={!stockTotal(state.stock)} onClick={()=>{onClaim();setDetail(null);setTrackerOpen(false);}}>CLAIM</button></div>
    <div className="orbit-patrol-boost" data-expanded={trackerOpen}><div title={boost.map(c=>c.destination+": "+c.available+" cycles").join("\n")}><strong>Patrol tracker</strong><small className="orbit-patrol-desktop-copy">{time(verifiedPlaytime)} verified · {format(cycles)} cycles ready{locked>0?" · "+format(locked)+" locked":""}</small><small className="orbit-patrol-mobile-copy">{Math.floor(verifiedPlaytime/60)}m verified · {format(cycles)} bonus cycles{locked>0?" · "+format(locked)+" locked":""}</small>{refreshError&&<small role="alert">Unable to refresh credits</small>}</div><button type="button" title="Refresh verified patrol progress" aria-label="Refresh verified patrol progress" className="orbit-patrol-refresh" disabled={refreshing} onClick={async()=>{setRefreshing(true);setRefreshError(false);try{await onRefreshCredits();}catch{setRefreshError(true);}finally{setRefreshing(false);}}}><span className="orbit-patrol-desktop-copy">{refreshing?"Refreshing…":"Refresh"}</span><span className="orbit-patrol-mobile-copy" aria-hidden="true">{refreshing?"…":"↻"}</span></button><button type="button" aria-label="Add patrol bonus cycles to cargo" title="Add patrol bonus cycles to cargo" disabled={!cycles||capped} onClick={()=>{onBoost();setDetail(null);setTrackerOpen(false);}}><span className="orbit-patrol-desktop-copy">ADD TO CARGO</span><span className="orbit-patrol-mobile-copy" aria-hidden="true">ADD</span></button></div>
    </div>
    <NextObjective data={data} state={state} onComplete={onComplete}/>
    </div>
    {opening&&receipt?<CargoOpening receipt={receipt} onFinish={onFinishOpening}/>:null}
  </section>;
}

function Simulator({data,onRefreshCredits}:{data:OrbitConceptData;onRefreshCredits:()=>Promise<void>}){
  const [state,setState]=useState(()=>createOrbitPreview(data));
  const [receipt,setReceipt]=useState<OrbitClaimResult|null>(null);
  const [opening,setOpening]=useState(false);
  const openingLock=useRef(false);
  const [popups,setPopups]=useState<{id:number;receipt:OrbitClaimResult}|null>(null);
  const pendingPopup=useRef<OrbitClaimResult|null>(null);
  const popupId=useRef(0);
  const finishOpening=useCallback(()=>{
    if(!openingLock.current)return;
    openingLock.current=false;setOpening(false);setReceipt(null);
    const completed=pendingPopup.current;
    pendingPopup.current=null;
    if(completed)setPopups({id:++popupId.current,receipt:completed});
  },[]);
  const [ownershipMode,setOwnershipMode]=useState<"actual"|"empty"|"complete">("actual");
  const ownershipFor=(mode:"actual"|"empty"|"complete")=>data.weapons.filter(weapon=>mode==="complete"||(mode==="actual"&&weapon.owned)).map(weapon=>weapon.name);
  const [owned,setOwned]=useState(()=>ownershipFor("actual"));
  const [mobile,setMobile]=useState(()=>window.matchMedia("(max-width:700px)").matches);
  const [surface,setSurface]=useState<"activities"|"home">("activities");
  const [resetKey,setResetKey]=useState(0);
  const advance=(seconds:number)=>{if(openingLock.current)return;setReceipt(null);setState(current=>advanceOrbitPreview(data,current,seconds));};
  const access=orbitUnlocks(data,state);
  function reset(){if(openingLock.current)return;setPopups(null);setState(createOrbitPreview(data,1));setReceipt(null);setOwned(ownershipFor(ownershipMode));setResetKey(key=>key+1);}
  function claim(){
    if(openingLock.current||!stockTotal(state.stock))return;
    const result=simulateOrbitClaim(data,state,owned);
    openingLock.current=true;
    pendingPopup.current=result;
    setOpening(true);setReceipt(result);setOwned(current=>[...current,...result.weapons.map(weapon=>weapon.name)]);
    setState(current=>{const next=claimOrbitPreview(current,result.rewards["Weapon Token"]??0);return {...next,stock:{...next.stock,engrams:result.unopened}};});
  }
  function changeOwnership(mode:"actual"|"empty"|"complete"){if(openingLock.current)return;setOwnershipMode(mode);setOwned(ownershipFor(mode));setReceipt(null);}
  return <>
    <header className="orbit-heading"><a href="/activities">‹ Back to Director</a><h1>Exploration concept</h1><p>Owner simulator · No real rewards or progression changes</p></header>
    <fieldset className="orbit-sim-tools" aria-label="Simulation controls" disabled={opening}>
      <div className="orbit-tool-group"><label htmlFor="orbit-level">Guardian level</label><div><input id="orbit-level" type="number" min={0} step={1} value={state.level} onChange={event=>setState(current=>changeOrbitPreviewLevel(current,Number(event.target.value)))}/><button type="button" onClick={()=>setState(current=>changeOrbitPreviewLevel(current,data.level))}>My level ({data.level})</button></div></div>
      <div className="orbit-tool-group"><span>Advance exploration clock</span><div>{[[120,"+2m"],[3600,"+1h"],[data.tokenHours*3600,"+"+data.tokenHours+"h"],[28800,"+8h"],[86400,"24h"]].map(([seconds,label])=><button type="button" key={label} disabled={!access.orbit||state.elapsedSeconds>=data.capHours*3600} onClick={()=>advance(Number(seconds))}>{label}</button>)}<button type="button" onClick={reset}>Reset simulation</button></div></div>
      <div className="orbit-tool-group"><span>Simulated weapon ownership ({owned.length}/{data.weapons.length})</span><div>{(["actual","empty","complete"] as const).map(mode=><button type="button" key={mode} aria-pressed={ownershipMode===mode} onClick={()=>changeOwnership(mode)}>{mode==="actual"?"My collection":mode==="empty"?"Empty":"Complete"}</button>)}</div></div>
      <div className="orbit-tool-group"><label htmlFor="orbit-wallet">Simulated Weapon Token balance</label><div><input id="orbit-wallet" type="number" min={0} step={1} value={state.weaponTokens} onChange={event=>setState(current=>changeOrbitPreviewTokens(current,Number(event.target.value)))}/><button type="button" onClick={()=>setState(current=>changeOrbitPreviewTokens(current,current.weaponTokens+10))}>+10 tokens</button></div></div>
      {access.nextObjective&&<div className="orbit-tool-group"><span>Simulate current patrol objective</span><div>
        <button type="button" disabled={!access.nextObjective.available||access.nextObjective.patrolReady} onClick={()=>setState(current=>simulateOrbitPatrol(data,current,access.nextObjective!.source,300))}>+5m destination</button>
        <button type="button" disabled={!access.nextObjective.available||access.nextObjective.anyPatrolReady} onClick={()=>setState(current=>simulateOrbitPatrol(data,current,access.nextObjective!.source,300,"any"))}>+5m any patrol</button>
        <button type="button" disabled={!access.nextObjective.available||access.nextObjective.objectivesReady} onClick={()=>setState(current=>simulateOrbitObjectives(data,current,access.nextObjective!.source))}>Complete patrol objectives</button>
      </div></div>}
      <div className="orbit-tool-group"><span>Preview location</span><div><button type="button" aria-pressed={surface==="activities"} onClick={()=>setSurface("activities")}>Activities</button><button type="button" aria-pressed={surface==="home"} onClick={()=>setSurface("home")}>Homepage</button></div></div>
      <div className="orbit-tool-group"><span>Screen size</span><div><button type="button" aria-pressed={!mobile} onClick={()=>setMobile(false)}>Desktop</button><button type="button" aria-pressed={mobile} onClick={()=>setMobile(true)}>Mobile</button></div></div>
    </fieldset>
    <section className={"orbit-preview-scene orbit-surface-"+surface+(mobile?" orbit-preview-mobile":"")} aria-label={surface==="activities"?"Activities layout preview":"Homepage layout preview"}>
      <div className="orbit-preview-caption"><b>{surface==="activities"?"Director · Activities":"Homepage"}</b><span>{mobile?"Mobile · up to 390px":"Desktop · up to 1440px"}</span></div>
      <div className="orbit-preview-viewport"><div className="orbit-preview-layout"><div className="orbit-preview-row"><div className="orbit-preview-frame"><ExplorationCard key={resetKey} data={data} state={state} onClaim={claim} onBoost={()=>{if(!openingLock.current){setReceipt(null);setState(current=>applyPatrolBoost(data,current));}}} onRefreshCredits={onRefreshCredits} onComplete={source=>setState(current=>unlockOrbitDestination(data,current,source))} receipt={receipt} opening={opening} onFinishOpening={finishOpening}/></div>
      {surface==="activities"?<aside className="orbit-preview-neighbor orbit-preview-fishing"><b>Fishing</b><small>Coming soon</small></aside>:<aside className="orbit-preview-neighbor orbit-preview-showdown"><small>DAILY SHOWDOWN</small><b>Daily Showdown</b></aside>}
      </div>{surface==="activities"&&<aside className="orbit-preview-neighbor orbit-preview-announcements"><b>Global Announcements</b></aside>}</div></div>
    </section>
    {popups&&<SimulatedClaimPopups key={popups.id} receipt={popups.receipt}/>}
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
  async function refreshCredits(){const response=await fetch("/api/dev/orbit-concept/patrol-credits",{cache:"no-store",credentials:"include"});if(!response.ok)throw Error("Unable to refresh");const patrolCredits=await response.json();setData(current=>current?{...current,patrolCredits}:current);}
  return <div className="orbit-concept-page"><TopBar/><main className="orbit-concept-shell">{data?<Simulator data={data} onRefreshCredits={refreshCredits}/>:<div className="orbit-concept-access"><p role="status">{message}</p><a href="/activities">Return to Director</a></div>}</main></div>;
}
