import {WEAPON_TOKEN,WEEKLY_WEAPON_TOKENS,CACHE_WEAPON_TOOLTIP,WEAPON_TOKEN_TOOLTIP} from "../../shared/weapon-tokens";
import {useCallback,useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {WEEKLY_DEFINITIONS,WEEKLY_WEAPON_COUNT,WEEKLY_REWARD_MULTIPLIER,weeklyRewardRanges,type WeeklyChoiceReceipt,type WeeklyEligibleActivity,type WeeklyProgress,type WeeklyReward,type WeeklyStatus,type WeeklyWeapon} from "../../shared/weekly-caches";
import type {CacheKind} from "../../shared/pinnacle-caches";
import {getUiIcon,getMaterialIcon} from "../lib/uiIcons";
import {findWeaponIcon,getWeaponImage,fallbackWeaponIconOnError} from "../lib/weaponIcons";
import DirectorTooltip,{CompletedActivitiesHint,InfoHint} from "./DirectorTooltip";
import {CachePinButton} from "./PinnedCache";
import "./WeeklyCaches.css";

const format=(n:number)=>n.toLocaleString();
const image=(kind:CacheKind)=>"/api/game/cache/icon?kind="+kind+"&weekly=1";
const date=(n:number)=>new Date(n).toISOString().slice(0,10);
function Asset({name}:{name:string}){
  const src=name==="XP"?getUiIcon("progression/xp.png"):name==="Weapon"?getUiIcon("general/weapon.png"):getMaterialIcon(name);
  return src?<img src={src} className={"weekly-reward-icon"+(name==="Weapon"?" weekly-weapon-symbol":"")} alt={name} />:null;
}
function Weapon({weapon}:{weapon:WeeklyWeapon}){
  const src=findWeaponIcon(weapon.source,weapon.name)??getWeaponImage(weapon.name);
  return <div className="weekly-weapon">{src?<img src={src} alt="" onError={fallbackWeaponIconOnError}/>:<Asset name="Weapon"/>}<span>{weapon.name}</span></div>;
}
function RewardAmounts({rewards}:{rewards:Record<string,number>}){
  return <div className="weekly-reward-amounts">{Object.entries(rewards).map(([name,n])=><span key={name} title={name}><Asset name={name}/><span><b>{format(n)}</b><small>{name}</small></span></span>)}</div>;
}
function Receipt({receipt}:{receipt:WeeklyReward}){
  return <div className="weekly-receipt">
    <strong>Cache rewards received</strong>
    <RewardAmounts rewards={{...receipt.rewards,XP:receipt.xp}}/>
    {receipt.weapons.length>0&&<div className="weekly-weapons">{receipt.weapons.map(w=><Weapon key={w.name} weapon={w}/>)}</div>}
    {receipt.rewards[WEAPON_TOKEN]!==undefined&&receipt.weapons.length<WEEKLY_WEAPON_COUNT&&<small>Unfilled weapon rolls grant bonus Weapon Tokens.</small>}
  </div>;
}
function ChoiceReceipt({receipt}:{receipt:WeeklyChoiceReceipt}){
  return <div className="weekly-receipt"><strong>Selection redeemed · {receipt.label}</strong>{receipt.weapons.length>0&&<div className="weekly-weapons">{receipt.weapons.map(w=><Weapon key={w.name} weapon={w}/>)}</div>}{Object.keys(receipt.rewards).length>0&&<RewardAmounts rewards={receipt.rewards}/>}</div>;
}
function ProgressLine({label,completed,required,completedActivities,eligibleActivities}:{label:string;completed:number;required:number;completedActivities?:string[];eligibleActivities?:WeeklyEligibleActivity[]}){
  const line=<span className="weekly-progress-line"><span className="weekly-progress-label"><span>{label}{(completedActivities!==undefined||eligibleActivities!==undefined)&&<span className="director-info-symbol" aria-hidden="true">i</span>}</span><b>{completed}/{required}</b></span><progress value={completed} max={required} aria-label={label}/></span>;
  if(completedActivities!==undefined)return <CompletedActivitiesHint names={completedActivities}>{line}</CompletedActivitiesHint>;
  if(eligibleActivities!==undefined)return <DirectorTooltip className="director-objective-hint" focusable content={eligibleActivities.length?<span className="director-tooltip-list">{[...new Set(eligibleActivities.map(a=>a.name))].sort().map(name=><span key={name}>{name}</span>)}</span>:<span>No matching activities yet.</span>}>{line}</DirectorTooltip>;
  return line;
}
function RewardPreview({kind}:{kind:CacheKind}){
  return <section className="weekly-preview" aria-label="Cache rewards">
    <h4>Cache rewards <InfoHint label="Five times daily resources">Five times the daily cache's currency, material and XP rewards.</InfoHint></h4>
    <div className="weekly-resource-symbols" aria-label="Five times daily resources">
      <div className="weekly-resource-icons">{Object.keys(weeklyRewardRanges(kind)).filter(name=>name!==WEAPON_TOKEN).map(name=><span key={name} title={name}><Asset name={name}/></span>)}</div><b>×{WEEKLY_REWARD_MULTIPLIER}</b>
    </div>
    <div className="weekly-weapon-rewards">
      <div><Asset name="Weapon"/><b>×{WEEKLY_WEAPON_COUNT}</b><InfoHint label="Random weapon rolls">{CACHE_WEAPON_TOOLTIP}{kind==="pinnacle"?" Daily Showdown loot excluded.":""}</InfoHint></div>
      <div><Asset name={WEAPON_TOKEN}/><b>×{WEEKLY_WEAPON_TOKENS}</b><InfoHint label="Weapon Tokens">{WEAPON_TOKEN_TOOLTIP}</InfoHint></div>
    </div>
  </section>;
}
export default function WeeklyCaches({onClose,onReward,pinnedKind,onPin,onStatus}:{onClose:()=>void;onReward:(kind:CacheKind,receipt:WeeklyReward)=>void;pinnedKind:CacheKind|null;onPin:(cache:WeeklyProgress)=>void;onStatus:(status:WeeklyStatus)=>void}){
  const receiptPanel=useRef<HTMLElement>(null);
  const dialog=useRef<HTMLDialogElement>(null),refreshGeneration=useRef(0),mounted=useRef(true);
  const [status,setStatus]=useState<WeeklyStatus|null>(null);
  const [busy,setBusy]=useState("");
  const claimInFlight=useRef(false);
  const [error,setError]=useState("");
  const [initial,setInitial]=useState(true);
  const [receiptKind,setReceiptKind]=useState<CacheKind|null>(null);
  const openedCache=status?.caches.find(cache=>cache.kind===receiptKind&&cache.receipt);
  const refresh=useCallback(async()=>{
    const generation=++refreshGeneration.current;
    try{
      const response=await fetch("/api/game/weekly-cache/status",{cache:"no-store"});
      if(!response.ok)throw Error("Unable to load weekly caches.");
      const next=await response.json() as WeeklyStatus;
      if(mounted.current&&generation===refreshGeneration.current){setStatus(next);setError("");}
    }catch(e){if(mounted.current&&generation===refreshGeneration.current)setError(e instanceof Error?e.message:"Unable to load weekly caches.");}
    finally{if(mounted.current&&generation===refreshGeneration.current)setInitial(false);}
  },[]);
  useEffect(()=>{
    mounted.current=true;
    if(dialog.current&&!dialog.current.open)dialog.current.showModal();
    void refresh();
    const timer=window.setInterval(()=>void refresh(),60000),onTracker=()=>void refresh();
    window.addEventListener("discordiny-tracker-loot",onTracker);
    return()=>{mounted.current=false;window.clearInterval(timer);window.removeEventListener("discordiny-tracker-loot",onTracker);};
  },[refresh]);
  useEffect(()=>{if(status)onStatus(status);},[status,onStatus]);
  useEffect(()=>{if(openedCache?.kind)receiptPanel.current?.scrollIntoView({block:"nearest"});},[openedCache?.kind]);
  async function submit(kind:CacheKind,weekStart:number){
    if(claimInFlight.current)return;
    claimInFlight.current=true;
    setBusy(kind+weekStart);setError("");
    try{
      const response=await fetch("/api/game/weekly-cache/claim",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({kind,weekStart,action:"open"})});
      const result=await response.json() as {error?:string;result?:WeeklyReward};
      if(!response.ok||!result.result)throw Error(result.error??"Unable to claim weekly cache.");
      onReward(kind,result.result);
      if(mounted.current)setReceiptKind(kind);
      await refresh();
    }catch(e){await refresh();if(mounted.current)setError(e instanceof Error?e.message:"Unable to claim weekly cache.");}
    finally{claimInFlight.current=false;if(mounted.current)setBusy("");}
  }
  return createPortal(<dialog ref={dialog} className="weekly-caches-dialog" onCancel={e=>{e.preventDefault();if(!busy)onClose();}} onClick={e=>{if(e.target===e.currentTarget&&!busy)onClose();}}>
    <div className="weekly-caches-content">
      <header className="weekly-caches-header"><div><h2>Weekly Caches</h2><p>{status?"Resets Tuesday · 17:00 UTC · "+date(status.resetAt):"Tuesday reset · 17:00 UTC"}</p></div><button type="button" disabled={!!busy} onClick={()=>void refresh()}>Refresh</button><button type="button" aria-label="Close weekly caches" disabled={!!busy} onClick={onClose}>×</button></header>
      {error&&<p role="alert" className="weekly-cache-error">{error}</p>}
      {initial&&!status&&<p>Loading weekly cache progress…</p>}
      {status&&<>

        <div className="weekly-caches-grid">{status.caches.map(cache=><article className={`weekly-cache-card cache-${cache.kind}${busy===cache.kind+cache.weekStart?" cache-opening":""}`} key={cache.kind}>
          <div className="weekly-cache-card-title"><img className="director-cache-icon" src={image(cache.kind)} alt=""/><div><h3>{WEEKLY_DEFINITIONS[cache.kind].name}</h3><small>{cache.receipt?"OPENED":cache.ready?"READY TO OPEN":"IN PROGRESS"}</small></div><CachePinButton active={pinnedKind===cache.kind} label={WEEKLY_DEFINITIONS[cache.kind].name} onClick={()=>onPin(cache)}/></div>
          <div className="weekly-objectives">
            <section className="weekly-website-objectives"><h4>Discordiny</h4><div className="weekly-objective-rows">{cache.website.map(o=><ProgressLine key={o.key+":"+o.count} label={o.label} completed={o.completed} required={o.required} completedActivities={o.completedActivities}/>)}</div></section>
            <section className="weekly-ingame-objectives"><h4>Destiny 2</h4><div className="weekly-objective-rows">{cache.inGame.map(o=><ProgressLine key={o.key} label={o.label} completed={o.completed} required={o.required} eligibleActivities={o.eligibleActivities??[]}/>)}</div></section>
          </div>
          <RewardPreview kind={cache.kind}/>
          {cache.receipt?<button type="button" aria-expanded={receiptKind===cache.kind} disabled={!!busy} onClick={()=>setReceiptKind(current=>current===cache.kind?null:cache.kind)}>{receiptKind===cache.kind?"HIDE REWARDS":"VIEW REWARDS"}</button>:
            <button type="button" disabled={!cache.ready||!!busy} onClick={()=>void submit(cache.kind,cache.weekStart)}>{busy===cache.kind+cache.weekStart?"OPENING…":cache.ready?"OPEN WEEKLY CACHE":"COMPLETE OBJECTIVES"}</button>}
        </article>)}</div>
        {openedCache?.receipt&&<section ref={receiptPanel} className={`weekly-cache-receipt-panel cache-${openedCache.kind}`} aria-label={WEEKLY_DEFINITIONS[openedCache.kind].name+" rewards"}>
          <div className="weekly-cache-receipt-heading"><h3>{WEEKLY_DEFINITIONS[openedCache.kind].name}</h3><button type="button" onClick={()=>setReceiptKind(null)}>Close rewards</button></div>
          <Receipt receipt={openedCache.receipt}/>
          {openedCache.choiceReceipt&&<ChoiceReceipt receipt={openedCache.choiceReceipt}/>}
        </section>}
      </>}
    </div>
  </dialog>,document.body);
}
