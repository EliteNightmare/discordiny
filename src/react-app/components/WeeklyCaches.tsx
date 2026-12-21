import {useCallback,useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {WEEKLY_BUNDLES,WEEKLY_DEFINITIONS,WEEKLY_ADEPT_CHANCE,WEEKLY_WEAPON_COUNT,WEEKLY_REWARD_MULTIPLIER,weeklyRewardRanges,type WeeklyChoice,type WeeklyChoiceReceipt,type WeeklyEligibleActivity,type WeeklyProgress,type WeeklyReward,type WeeklyStatus,type WeeklyWeapon} from "../../shared/weekly-caches";
import type {CacheKind} from "../../shared/pinnacle-caches";
import {getUiIcon,getMaterialIcon} from "../lib/uiIcons";
import {findWeaponIcon,getWeaponImage,fallbackWeaponIconOnError} from "../lib/weaponIcons";
import DirectorTooltip,{CompletedActivitiesHint,InfoHint} from "./DirectorTooltip";
import {CachePinButton} from "./PinnedCache";
import "./WeeklyCaches.css";

type Selection={type:"weapon";name:string}|{type:"bundle";bundle:keyof typeof WEEKLY_BUNDLES}|{type:"random"};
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
    {receipt.weapons.length<WEEKLY_WEAPON_COUNT&&<small>Only {receipt.weapons.length} eligible unowned weapons were available for the random rolls.</small>}
  </div>;
}
function ChoiceReceipt({receipt}:{receipt:WeeklyChoiceReceipt}){
  return <div className="weekly-receipt"><strong>Selection redeemed · {receipt.label}</strong>{receipt.weapons.length>0&&<div className="weekly-weapons">{receipt.weapons.map(w=><Weapon key={w.name} weapon={w}/>)}</div>}{Object.keys(receipt.rewards).length>0&&<RewardAmounts rewards={receipt.rewards}/>}</div>;
}
function ChoicePanel({choice,kind,busy,onChoose}:{choice:WeeklyChoice;kind:CacheKind;busy:boolean;onChoose:(selection:Selection)=>void}){
  const [query,setQuery]=useState("");
  const [selected,setSelected]=useState("");
  const filtered=choice.weapons.filter(w=>(w.name+" "+w.source).toLowerCase().includes(query.toLowerCase()));
  const chosen=choice.weapons.find(w=>w.name===selected);
  if(choice.mode==="bundle")return <div className="weekly-choice">
    <h3>Choose your bonus</h3><p>No unowned weapons remain in this cache's pool.</p>
    <div className="weekly-bundles">{Object.entries(WEEKLY_BUNDLES).map(([key,bundle])=><button type="button" disabled={busy} key={key} onClick={()=>onChoose({type:"bundle",bundle:key as keyof typeof WEEKLY_BUNDLES})}><strong>{bundle.label}</strong><RewardAmounts rewards={{...bundle.currencies,...bundle.upgrades}}/></button>)}
      <button type="button" disabled={busy||!choice.randomAvailable} onClick={()=>onChoose({type:"random"})}><strong>Random weapon</strong><span>One unowned weapon from all activity pools.{kind==="pinnacle"?" Daily Showdowns excluded.":""}</span>{!choice.randomAvailable&&<small>No eligible weapons remain.</small>}</button>
    </div>
  </div>;
  return <div className="weekly-choice">
    <h3>Choose an unowned {choice.mode==="adept"?"Adept":"regular weapon"}</h3>
    <p>{choice.mode==="adept"?"Select one special weapon from this cache's activity pool.":"All Adepts are owned. Select one remaining regular weapon."}</p>
    <input aria-label="Search weapons" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search weapon or source"/>
    <select aria-label="Choose weapon" size={5} value={selected} onChange={e=>setSelected(e.target.value)}>
      {filtered.map(w=><option key={w.name} value={w.name}>{w.name}</option>)}
    </select>
    {!filtered.length&&<small>No matching weapons.</small>}
    {chosen&&<Weapon weapon={chosen}/>}
    <button type="button" disabled={busy||!chosen} onClick={()=>chosen&&onChoose({type:"weapon",name:chosen.name})}>REDEEM SELECTED WEAPON</button>
  </div>;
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
      {Object.keys(weeklyRewardRanges(kind)).map(name=><span key={name} title={name}><Asset name={name}/></span>)}<b>×{WEEKLY_REWARD_MULTIPLIER}</b>
    </div>
    <div className="weekly-weapon-rewards">
      <div><Asset name="Weapon"/><b>×{WEEKLY_WEAPON_COUNT}</b><InfoHint label="Random weapon rolls">{WEEKLY_WEAPON_COUNT} random unowned weapons from the full cache category pool. {WEEKLY_ADEPT_CHANCE*100}% Adept chance per roll when available.{kind==="pinnacle"?" Daily Showdown loot excluded.":""}</InfoHint></div>
      <div><Asset name="Weapon"/><b>+1 choice</b><InfoHint label="Bonus weapon selection">Choose an unowned Adept; if all are owned, choose a remaining regular weapon, or a bonus bundle or random weapon when the collection is complete.{kind==="pinnacle"?" Daily Showdown loot excluded.":""}</InfoHint></div>
    </div>
  </section>;
}
export default function WeeklyCaches({onClose,onReward,pinnedKind,onPin,onStatus}:{onClose:()=>void;onReward:()=>void;pinnedKind:CacheKind|null;onPin:(cache:WeeklyProgress)=>void;onStatus:(status:WeeklyStatus)=>void}){
  const dialog=useRef<HTMLDialogElement>(null),refreshGeneration=useRef(0),mounted=useRef(true);
  const [status,setStatus]=useState<WeeklyStatus|null>(null);
  const [busy,setBusy]=useState("");
  const [error,setError]=useState("");
  const [initial,setInitial]=useState(true);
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
  async function submit(kind:CacheKind,weekStart:number,selection?:Selection){
    if(busy)return;
    setBusy(kind+weekStart);setError("");
    try{
      const response=await fetch("/api/game/weekly-cache/claim",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({kind,weekStart,action:selection?"choose":"open",selection})});
      const result=await response.json() as {error?:string};
      if(!response.ok)throw Error(result.error??"Unable to claim weekly cache.");
      onReward();
      await refresh();
    }catch(e){await refresh();if(mounted.current)setError(e instanceof Error?e.message:"Unable to claim weekly cache.");}
    finally{if(mounted.current)setBusy("");}
  }
  return createPortal(<dialog ref={dialog} className="weekly-caches-dialog" onCancel={e=>{e.preventDefault();if(!busy)onClose();}} onClick={e=>{if(e.target===e.currentTarget&&!busy)onClose();}}>
    <div className="weekly-caches-content">
      <header className="weekly-caches-header"><div><h2>Weekly Caches</h2><p>{status?"Resets Tuesday · 17:00 UTC · "+date(status.resetAt):"Tuesday reset · 17:00 UTC"}</p></div><button type="button" disabled={!!busy} onClick={()=>void refresh()}>Refresh</button><button type="button" aria-label="Close weekly caches" disabled={!!busy} onClick={onClose}>×</button></header>
      {error&&<p role="alert" className="weekly-cache-error">{error}</p>}
      {initial&&!status&&<p>Loading weekly cache progress…</p>}
      {status&&<>

        <div className="weekly-caches-grid">{status.caches.map(cache=><article className={`weekly-cache-card cache-${cache.kind}`} key={cache.kind}>
          <div className="weekly-cache-card-title"><img src={image(cache.kind)} alt=""/><div><h3>{WEEKLY_DEFINITIONS[cache.kind].name}</h3><small>{cache.receipt?cache.choiceReceipt?"REDEEMED":"WEAPON CHOICE AVAILABLE":cache.ready?"READY TO OPEN":"IN PROGRESS"}</small></div><CachePinButton active={pinnedKind===cache.kind} label={WEEKLY_DEFINITIONS[cache.kind].name} onClick={()=>onPin(cache)}/></div>
          {!cache.receipt?<><div className="weekly-objectives"><h4>Discordiny</h4>{cache.website.map(o=><ProgressLine key={o.key+":"+o.count} label={o.label} completed={o.completed} required={o.required} completedActivities={o.completedActivities}/>)}<h4>Destiny 2</h4>{cache.inGame.map(o=><ProgressLine key={o.key} label={o.label} completed={o.completed} required={o.required} eligibleActivities={o.eligibleActivities??[]}/>)}</div>
            <RewardPreview kind={cache.kind}/>
            <button type="button" disabled={!cache.ready||!!busy} onClick={()=>void submit(cache.kind,cache.weekStart)}>{busy===cache.kind+cache.weekStart?"OPENING…":cache.ready?"OPEN WEEKLY CACHE":"COMPLETE OBJECTIVES"}</button></>:
            <><Receipt receipt={cache.receipt}/>{cache.choiceReceipt?<ChoiceReceipt receipt={cache.choiceReceipt}/>:cache.choice&&<ChoicePanel choice={cache.choice} kind={cache.kind} busy={!!busy} onChoose={selection=>void submit(cache.kind,cache.weekStart,selection)}/>}</>}
        </article>)}</div>
        {status.pending.length>0&&<section className="weekly-pending"><h3>Unclaimed choices from previous weeks</h3><div className="weekly-caches-grid">{status.pending.map(cache=><article className={`weekly-cache-card cache-${cache.kind}`} key={cache.kind+cache.weekStart}><div className="weekly-cache-card-title"><img src={image(cache.kind)} alt=""/><div><h3>{WEEKLY_DEFINITIONS[cache.kind].name}</h3><small>Week of {date(cache.weekStart)}</small></div></div><ChoicePanel choice={cache.choice} kind={cache.kind} busy={!!busy} onChoose={selection=>void submit(cache.kind,cache.weekStart,selection)}/></article>)}</div></section>}
      </>}
    </div>
  </dialog>,document.body);
}
