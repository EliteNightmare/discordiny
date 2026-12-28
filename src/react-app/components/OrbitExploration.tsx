import {useCallback,useEffect,useId,useRef,useState,type CSSProperties,type SyntheticEvent} from "react";
import {createPortal} from "react-dom";
import {showActivityLoot} from "./ActivityLootOverlay";
import {InfoHint} from "./DirectorTooltip";
import {invalidateProfileSnapshot} from "../lib/profileRequest";
import {invalidateGlobalActivityFeed} from "../lib/globalFeedRequest";
import type {LiveOrbitSnapshot,LiveOrbitMutation} from "../../shared/live-orbit";
import {getUiIcon} from "../lib/uiIcons";
import {EXPLORATION_CRATE_NAMES as names,getExplorationCrateIcon,getExplorationEngramIcon,getExplorationOpeningVisual} from "../lib/explorationIcons";
import {findWeaponIcon,getWeaponImage,fallbackWeaponIconOnError} from "../lib/weaponIcons";
import {getDestinationBanner} from "../lib/destinationBanners";
import {availablePatrolBoost,crateTotal,orbitUnlocks,stockTotal,CRATE_KINDS,CRATE_RARITIES,ORBIT_IDS,type CrateKind,type CrateRarity,type OrbitConceptData,type OrbitId,type OrbitStock,type OrbitPreviewState} from "../../shared/orbit-concept";
import {ENGRAM_WEAPON_CHANCE,ENGRAM_TOKEN_REWARDS,expectedCrateContents,type OrbitClaimResult,type OrbitWeaponDrop} from "../../shared/orbit-crate-rewards";
import "./OrbitExploration.css";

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
    content=<><header><b>{title(id)} Engram</b><span>{active?"1 every "+data.engramHours+"h":"Not yet unlocked"}</span><button type="button" onClick={onClose} aria-label="Close cargo details">×</button></header>{active&&<p>Weapon pools: {group?.orbit.destinations.map(d=>d.name).join(" · ")}. {ENGRAM_WEAPON_CHANCE*100}% chance for an unowned weapon · {Math.round((1-ENGRAM_WEAPON_CHANCE)*100)}% chance for Weapon Tokens ({ENGRAM_TOKEN_REWARDS.map(reward=>Math.round(reward.chance*100)+"% ×"+reward.amount).join(" · ")}). Completed collections always grant 1 token.</p>}{active&&<p>{capped?"Ship Cargo FULL":"Next guaranteed engram in "+time(data.engramHours*3600-state.engramProgress[id])} · {(data.bonusEngramChance*100).toFixed(2)}% bonus per cycle</p>}</>;
  }
  return <div className={"orbit-cargo-breakdown "+detail} role="region" aria-label="Cargo details">{content}</div>;
}
function NextObjective({data,state,onComplete,busy}:{data:OrbitConceptData;state:OrbitPreviewState;onComplete:(source:string)=>void;busy:boolean}){
  const objective=orbitUnlocks(data,state).nextObjective;
  const [expandedSource,setExpandedSource]=useState<string|null>(null);
  const detailsId=useId();
  if(!objective)return <div className="orbit-next-objective orbit-all-unlocked"><span>✓</span><div><b>All destinations unlocked</b><small>Maximum exploration rewards active</small></div></div>;
  const expanded=expandedSource===objective.source;
  const progress=(label:string,description:string,minutes:number,seconds:number,verified:number)=>{
    const done=seconds>=minutes*60;
    return <div className="orbit-objective-task" title={description+" · "+time(verified)+" verified"}><div className="orbit-objective-progress"><span className={done?"met":""}>{done?"✓ ":""}{label}</span><b className={done?"met":""}>{Math.min(minutes,Math.floor(seconds/60))}/{minutes}m</b></div><progress max={minutes*60} value={Math.min(seconds,minutes*60)} aria-label={description}/></div>;
  };
  return <div className="orbit-next-objective orbit-destination-upgrade" data-expanded={expanded} style={{backgroundImage:'linear-gradient(90deg,rgba(8,12,17,.94),rgba(8,12,17,.8)),url("'+getDestinationBanner(objective.source)+'")'}}>
    <button type="button" className="orbit-objective-mobile-toggle" aria-expanded={expanded} aria-controls={detailsId} onClick={()=>setExpandedSource(expanded?null:objective.source)}>
      <span className="orbit-objective-mobile-title"><b>{objective.name}</b><small className={objective.canUnlock?"met":""}>{objective.canUnlock?"Ready to unlock":"Level "+objective.level}</small></span>
      <span className="orbit-objective-mobile-counts"><span className={objective.anyPatrolReady?"met":""}>Any {Math.min(objective.anyPatrolMinutes,Math.floor(objective.anyPatrolSeconds/60))}/{objective.anyPatrolMinutes}m</span><span className={objective.patrolReady?"met":""}>Here {Math.min(objective.destinationMinutes,Math.floor(objective.patrolSeconds/60))}/{objective.destinationMinutes}m</span><span className={"orbit-mobile-token-cost"+(objective.tokenReady?" met":"")} title={format(objective.tokenCost)+" Weapon Tokens required · "+format(state.weaponTokens)+" owned"} aria-label={format(objective.tokenCost)+" Weapon Tokens required"}><img src={getUiIcon("currencies/weapon-token.png")} alt=""/>×{format(objective.tokenCost)}</span></span>
      <span className="orbit-objective-chevron" aria-hidden="true">{expanded?"⌃":"⌄"}</span>
    </button>
    <span className="orbit-objective-patrol-hint"><InfoHint label="Patrol objective information">Both patrol objectives must be completed in Destiny 2, not in Discordiny. Progress is based on verified in-game patrol time.</InfoHint></span>
    <div className="orbit-objective-details" id={detailsId}>
    <div className="orbit-objective-info"><small>NEXT DESTINATION</small><b>{objective.name}</b>
      <span className={objective.levelReady?"met":""}>{objective.levelReady?"✓":"○"} Level {objective.level}</span>
      {progress("Any D2 patrol","Spend "+objective.anyPatrolMinutes+" minutes in any Destiny 2 patrol",objective.anyPatrolMinutes,objective.anyPatrolSeconds,objective.anyVerifiedSeconds)}
      {progress("Patrol in "+objective.name,"Spend "+objective.destinationMinutes+" minutes in "+objective.name+" in Destiny 2",objective.destinationMinutes,objective.patrolSeconds,objective.verifiedSeconds)}
    </div>
    <div className="orbit-upgrade-action"><span className={"orbit-upgrade-cost"+(objective.tokenReady?" met":"")} title={format(objective.tokenCost)+" Weapon Tokens required · "+format(state.weaponTokens)+" owned"}><img src={getUiIcon("currencies/weapon-token.png")} alt=""/><span className="orbit-upgrade-price"><strong>{format(objective.tokenCost)}</strong><small>Weapon Tokens</small><span className="orbit-upgrade-balance">{format(state.weaponTokens)} owned</span></span></span><button type="button" disabled={busy||!objective.canUnlock} onClick={()=>onComplete(objective.source)}>UNLOCK</button></div>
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
function WeaponReveal({receipt,onClose,legacy}:{receipt:OrbitClaimResult;onClose:()=>void;legacy:boolean}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const node=dialog.current;if(!node)return;
    node.showModal();
    return()=>{if(node.open)node.close();};
  },[]);
  return createPortal(<dialog ref={dialog} className="orbit-weapon-dialog" aria-label="Weapons acquired" onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <section className="orbit-weapon-panel">
      <header><span>{legacy?"LEGACY EXPLORATION":"ENGRAM REWARDS"}</span><button type="button" aria-label="Close weapon rewards" onClick={onClose}>×</button></header>
      <h2>{receipt.weapons.length===1?"Weapon acquired":receipt.weapons.length+" weapons acquired"}</h2>
      <div className="orbit-weapon-grid">
        {receipt.weapons.map((weapon,index)=><article key={weapon.name} className={"orbit-weapon-card"+(weapon.adept?" adept":"")} style={{"--reveal-delay":Math.min(index,14)*55+"ms"} as CSSProperties}>
          <div className="orbit-weapon-art"><WeaponRevealIcon weapon={weapon}/></div>
          <div><small>{legacy?"Exploration":title(weapon.orbit)+" Engram"}{weapon.adept?" · ADEPT":""}</small><b>{weapon.name}</b><span>{title(weapon.source)}</span></div>
        </article>)}
      </div>
      <footer><button type="button" autoFocus onClick={onClose}>CONTINUE</button></footer>
    </section>
  </dialog>,document.body);
}
function ExplorationCard({data,state,onClaim,onLegacyClaim,onComplete,onBoost,onRefreshCredits,receipt,opening,onFinishOpening,busy,legacySeconds,legacyZone,tick,message}:{data:OrbitConceptData;state:OrbitPreviewState;onClaim:()=>void;onLegacyClaim:()=>void;onComplete:(source:string)=>void;onBoost:()=>void;onRefreshCredits:()=>Promise<void>;receipt:OrbitClaimResult|null;opening:boolean;onFinishOpening:()=>void;busy:boolean;legacySeconds:number;legacyZone:string|null;tick:number;message:string}){
  const access=orbitUnlocks(data,state),n=access.destinations.length,displayElapsed=Math.min(data.capHours*3600,state.elapsedSeconds+(n?tick:0)),capped=displayElapsed>=data.capHours*3600;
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
  const verifiedPlaytime=(data.patrolCredits??[]).reduce((sum,c)=>sum+c.seconds,0);
  return <section className={"orbit-exploration-card orbit-"+(access.orbit?.id??"locked")} aria-label="Exploration">
    <div className="orbit-card-content" inert={opening}>
    <div className="orbit-cargo-column">
    <header className="orbit-card-head"><div><span className="orbit-eyebrow">EXPLORATION</span><h2>{access.orbit?.name??"Awaiting deployment"}</h2><p title={expectedRate.toLocaleString(undefined,{maximumFractionDigits:1})+" crates/hr avg."}>{n} / {data.orbits.reduce((sum,o)=>sum+o.destinations.length,0)} destinations<span className="orbit-rate-label"> · {expectedRate.toLocaleString(undefined,{maximumFractionDigits:1})} crates/hr avg.</span></p></div><div className="orbit-timer"><b>{time(displayElapsed)}</b><span>/ {data.capHours}h</span></div></header>
    <progress max={data.capHours*3600} value={displayElapsed} aria-label="Exploration accumulation"/>
    <StockTiles stock={stock} data={data} state={state} detail={detail} onDetail={value=>{setTrackerOpen(false);setDetail(current=>current===value?null:value);}}/>
    {detail&&<CargoBreakdown data={data} state={state} stock={stock} detail={detail} onClose={()=>setDetail(null)}/>}
    <div className="orbit-card-foot"><span>{capped?<strong className="orbit-cargo-full">Ship Cargo FULL</strong>:n?((data.crateSeconds-state.crateWork)/n>tick?"Next crate in "+time((data.crateSeconds-state.crateWork)/n-tick):"Cargo updating…"):"Unlock to begin"}</span><button type="button" className="orbit-tracker-toggle" title="Patrol tracker and bonus cargo" aria-label="Patrol tracker and bonus cargo" aria-expanded={trackerOpen} onClick={()=>{setDetail(null);setTrackerOpen(open=>!open);}}>↻{cycles>0&&<b>{format(cycles)}</b>}</button><button type="button" className="orbit-claim" disabled={busy||!stockTotal(state.stock)} onClick={()=>{onClaim();setDetail(null);setTrackerOpen(false);}}>{busy?"…":"CLAIM"}</button></div>
    {legacySeconds>0&&<div className="orbit-legacy-claim-row">
      <span><strong>Legacy rewards</strong><small>{legacyZone??"Previous destination"} · {time(legacySeconds)}</small></span>
      <button type="button" className="orbit-legacy-claim" disabled={busy} title="Claim your saved pre-orbit exploration rewards separately from ship cargo" onClick={()=>{onLegacyClaim();setDetail(null);setTrackerOpen(false);}}>CLAIM LEGACY</button>
    </div>}
    <div className="orbit-patrol-boost" data-expanded={trackerOpen}><div title={boost.map(c=>c.destination+": "+c.available+" cycles").join("\n")}><strong>Patrol tracker</strong><small className="orbit-patrol-desktop-copy">{time(verifiedPlaytime)} verified · {format(cycles)} cycles ready{locked>0?" · "+format(locked)+" locked":""}</small><small className="orbit-patrol-mobile-copy">{Math.floor(verifiedPlaytime/60)}m verified · {format(cycles)} bonus cycles{locked>0?" · "+format(locked)+" locked":""}</small>{refreshError&&<small role="alert">Unable to refresh credits</small>}</div><button type="button" title="Refresh verified patrol progress" aria-label="Refresh verified patrol progress" className="orbit-patrol-refresh" disabled={refreshing||busy} onClick={async()=>{setRefreshing(true);setRefreshError(false);try{await onRefreshCredits();}catch{setRefreshError(true);}finally{setRefreshing(false);}}}><span className="orbit-patrol-desktop-copy">{refreshing?"Refreshing…":"Refresh"}</span><span className="orbit-patrol-mobile-copy" aria-hidden="true">{refreshing?"…":"↻"}</span></button><button type="button" aria-label="Add patrol bonus cycles to cargo" title="Add patrol bonus cycles to cargo" disabled={busy||!cycles||capped} onClick={()=>{onBoost();setDetail(null);setTrackerOpen(false);}}><span className="orbit-patrol-desktop-copy">ADD TO CARGO</span><span className="orbit-patrol-mobile-copy" aria-hidden="true">ADD</span></button></div>
    </div>
    <NextObjective data={data} state={state} onComplete={onComplete} busy={busy}/>
    </div>
    {message&&<span className="orbit-card-message" role="status">{message}</span>}
    {opening&&receipt?<CargoOpening receipt={receipt} onFinish={onFinishOpening}/>:null}
  </section>;
}


type Props={surface:"activities"|"home";onReward?:()=>void};
export default function OrbitExploration({surface,onReward}:Props){
  const [snapshot,setSnapshot]=useState<LiveOrbitSnapshot|null>(null);
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const [tick,setTick]=useState(0);
  const [opening,setOpening]=useState<LiveOrbitMutation|null>(null);
  const [reveal,setReveal]=useState<{receipt:OrbitClaimResult;legacy:boolean}|null>(null);
  const lock=useRef(false),loadedAt=useRef(0),lastRead=useRef(0),requestId=useRef(0);
  const rewardCallback=useRef(onReward);rewardCallback.current=onReward;
  const receive=useCallback((next:LiveOrbitSnapshot)=>{
    loadedAt.current=Date.now();setTick(0);setSnapshot(next);
  },[]);
  const refresh=useCallback(async(force=false)=>{
    if(lock.current||(!force&&Date.now()-lastRead.current<55_000))return;
    const id=++requestId.current;lastRead.current=Date.now();
    const response=await fetch("/api/game/orbits",{credentials:"include",cache:"no-store"});
    if(!response.ok)throw Error("Exploration is unavailable. Try again.");
    const next=await response.json() as LiveOrbitSnapshot;
    if(id===requestId.current&&!lock.current){receive(next);setMessage("");}
  },[receive]);
  useEffect(()=>{
    const read=()=>{if(document.visibilityState==="visible")void refresh().catch(e=>setMessage(e.message));};
    void refresh(true).catch(e=>setMessage(e.message));
    const poll=window.setInterval(read,60_000);
    const clock=window.setInterval(()=>{if(loadedAt.current&&document.visibilityState==="visible")setTick(Math.max(0,Math.floor((Date.now()-loadedAt.current)/1000)));},1000);
    document.addEventListener("visibilitychange",read);
    return()=>{requestId.current++;window.clearInterval(poll);window.clearInterval(clock);document.removeEventListener("visibilitychange",read);};
  },[refresh]);
  const finishOpening=useCallback((result:LiveOrbitMutation,legacy=false)=>{
    if(!result.receipt||!lock.current)return;
    lock.current=false;
    const receipt=result.receipt,{XP:xp=0,...materials}=receipt.rewards;
    setOpening(null);
    if(receipt.weapons.length)setReveal({receipt,legacy});
    // One shared loot feed, so exploration materials merge into the live
    // counters alongside every other Discordiny activity.
    showActivityLoot({weapons:[],materials,xp,source:legacy?"Legacy Exploration":"Exploration",origin:"discordiny"},()=>{},result.before??null);
    const unopened=ORBIT_IDS.reduce((sum,id)=>sum+receipt.unopened[id],0);
    if(unopened)setMessage(format(unopened)+" unopened engrams retained until their orbits and weapon pools are available.");
    else if(!receipt.weapons.length&&!Object.values(receipt.rewards).some(v=>v>0))setMessage("No whole reward units from this cargo.");
    setBusy(false);
  },[]);
  async function mutate(action:"unlock"|"boost"|"claim"|"legacy-claim",source?:string){
    if(lock.current||!snapshot)return;
    lock.current=true;setBusy(true);setMessage("");requestId.current++;
    let animating=false;
    try{
      const response=await fetch("/api/game/orbits/"+action,{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({version:snapshot.version,...(source?{source}:{}),...(action==="legacy-claim"?{legacyConfirmed:true}:{})})});
      const result=await response.json() as LiveOrbitMutation&{error?:string};
      if(!response.ok)throw Error(result.error??"Exploration update failed.");
      receive(result.snapshot);lastRead.current=Date.now();
      invalidateProfileSnapshot();
      if(result.receipt?.weapons.length)invalidateGlobalActivityFeed();
      if(action==="unlock"||result.receipt)rewardCallback.current?.();
      if(result.receipt){
        if(action==="legacy-claim")finishOpening(result,true);
        else{animating=true;setOpening(result);}
      }
    }catch(e){lock.current=false;await refresh(true).catch(()=>{});setMessage(e instanceof Error?e.message:"Exploration update failed.");}
    finally{if(!animating){lock.current=false;setBusy(false);}}
  }
  const done=useCallback(()=>{if(opening)finishOpening(opening);},[opening,finishOpening]);
  return <div className={"orbit-exploration-shell orbit-surface-"+surface}>
    {snapshot?<ExplorationCard data={snapshot.data} state={snapshot.state} onClaim={()=>void mutate("claim")} onLegacyClaim={()=>void mutate("legacy-claim")} onComplete={source=>void mutate("unlock",source)} onBoost={()=>void mutate("boost")} onRefreshCredits={()=>refresh(true)} receipt={opening?.receipt??null} opening={!!opening} onFinishOpening={done} busy={busy} tick={tick} legacySeconds={snapshot.legacySeconds} legacyZone={snapshot.legacyZone} message={message}/>:<section className="orbit-exploration-card orbit-locked" aria-label="Exploration"><header className="orbit-card-head"><div><span className="orbit-eyebrow">EXPLORATION</span><h2>{message?"Exploration unavailable":"Connecting…"}</h2></div>{message&&<button type="button" onClick={()=>void refresh(true).catch(e=>setMessage(e.message))}>Retry</button>}</header></section>}
    {reveal&&<WeaponReveal receipt={reveal.receipt} legacy={reveal.legacy} onClose={()=>setReveal(null)}/>}
  </div>;
}
