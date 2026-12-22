import {useEffect,useState} from "react";
import TopBar from "../components/TopBar";
import DirectorTooltip from "../components/DirectorTooltip";
import {getUiIcon,getMaterialIcon} from "../lib/uiIcons";
import {advanceOrbitPreview,changeOrbitPreviewLevel,createOrbitPreview,summarizeOrbitPreview,type OrbitConceptData,type OrbitPreviewReward,type OrbitPreviewState} from "../../shared/orbit-concept";
import "./OrbitConcept.css";

const format=(value:number)=>value.toLocaleString();
const rewardIcon=(name:string)=>name==="XP"?getUiIcon("progression/xp.png"):name==="Weapon"?getUiIcon("general/weapon.png"):getMaterialIcon(name);
function RewardTile({name,amount}:{name:string;amount:number}){
  const icon=rewardIcon(name);
  return <span className="orbit-compact-reward">{icon&&<img src={icon} alt=""/>}<span><b>{format(amount)}</b> <small>{name}</small></span></span>;
}

function RewardHint({reward}:{reward:OrbitPreviewReward}){
  return <><strong>Exploration rewards</strong><span>{reward.orbit?reward.orbit.materialMultiplier+"× base currency and material rewards":"Unlock Inner Orbit at Level 1"}</span><span className="orbit-reward-tooltip-list">{Object.entries(reward.resources).map(([name,amount])=><RewardTile key={name} name={name} amount={amount}/>)}<RewardTile name="Weapon Token" amount={reward.tokens}/><RewardTile name="Weapon" amount={reward.weaponRolls}/></span>{reward.bonusChance>0&&<small>{Math.round(reward.bonusChance*100)}% chance of one additional weapon roll</small>}</>;
}

function ExplorationCard({data,state,onClaim}:{data:OrbitConceptData;state:OrbitPreviewState;onClaim:()=>void}){
  const reward=summarizeOrbitPreview(data,state),next=data.orbits.find(orbit=>state.level<orbit.level);
  const hours=state.elapsedHours,ready=!!reward.orbit&&hours>0;
  return <section className={`orbit-compact-card orbit-${reward.orbit?.id??"locked"}`} aria-label="Exploration rewards">
    <header className="orbit-compact-header">
      <div className="orbit-compact-heading">
        <span className="orbit-compact-eyebrow">EXPLORATION</span>
        <h2><DirectorTooltip focusable className="orbit-title-hint" content={<><strong>Accessible destinations</strong><span className="director-tooltip-list">{reward.destinations.length?reward.destinations.map(destination=><span key={destination.source}>{destination.name}</span>):<span>No destinations unlocked yet.</span>}</span><small>Weapons keep their original destination collection.</small></>}><span>{reward.orbit?.name??"Orbit locked"}</span><span className="director-info-symbol" aria-hidden="true">i</span></DirectorTooltip></h2>
        <span className="orbit-compact-subtitle">{reward.destinations.length} destinations{next?` · ${next.name} at Lv. ${next.level}`:" · All orbits unlocked"}</span>
      </div>
      <div className="orbit-compact-time"><strong>{hours}h 00m</strong><small>/ {data.capHours}h</small></div>
    </header>
    <div className="orbit-compact-progress"><progress value={hours} max={data.capHours} aria-label="Exploration time accumulated"/></div>
    <footer className="orbit-compact-footer">
      <div className="orbit-compact-counts">
        <DirectorTooltip focusable className="orbit-count-hint" content={<><strong>Weapon rolls</strong><span>{reward.orbit?.weaponRollsPerInterval??0} every {data.weaponHours} hours from the combined unlocked destination pool.</span><span>Unowned destination weapons prioritized; {Math.round(reward.bonusChance*100)}% chance of one extra roll.</span></>}><span className="orbit-compact-count"><img className="orbit-weapon-icon" src={getUiIcon("general/weapon.png")} alt=""/><b>{reward.weaponRolls}</b><span>weapon rolls</span></span></DirectorTooltip>
        <DirectorTooltip focusable className="orbit-count-hint" content={`1 Weapon Token per ${data.tokenHours} hours, regardless of orbit. ${hours>=data.capHours?"Timer capped.":`Next token in ${data.tokenHours-hours%data.tokenHours}h.`}`}><span className="orbit-compact-count"><img src={getUiIcon("currencies/weapon-token.png")} alt=""/><b>{reward.tokens}</b><span>Weapon Tokens</span></span></DirectorTooltip>
      </div>
      <DirectorTooltip className="orbit-claim-hint" focusable={!ready} content={<RewardHint reward={reward}/>}><button type="button" className="orbit-compact-claim" disabled={!ready} onClick={onClaim}>CLAIM</button></DirectorTooltip>
    </footer>
  </section>;
}

function Simulator({data}:{data:OrbitConceptData}){
  const [state,setState]=useState(()=>createOrbitPreview(data));
  const [receipt,setReceipt]=useState<OrbitPreviewReward|null>(null);
  const [mobile,setMobile]=useState(false);
  const changeLevel=(level:number)=>setState(current=>changeOrbitPreviewLevel(current,level));
  const advance=(hours:number)=>setState(current=>advanceOrbitPreview(data,current,hours));
  const reset=()=>{setState(createOrbitPreview(data));setReceipt(null);};
  const claim=()=>{setReceipt(summarizeOrbitPreview(data,state));setState(current=>createOrbitPreview(data,current.level,0));};
  return <>
    <header className="orbit-concept-heading"><div><a className="orbit-back" href="/activities">‹ Back to Director</a><h1>Exploration concept</h1><p>Owner preview · Simulated rewards only</p></div></header>
    <div className="orbit-preview-tools" aria-label="Owner simulation controls">
      <div className="orbit-tool-group"><span>Level <b>{state.level}</b></span><div>{data.orbits.map(orbit=><button type="button" key={orbit.id} aria-pressed={state.level===orbit.level} onClick={()=>changeLevel(orbit.level)}>Lv. {orbit.level}</button>)}<button type="button" aria-pressed={state.level===data.level} onClick={()=>changeLevel(data.level)}>My level ({data.level})</button></div></div>
      <div className="orbit-tool-group"><span>Time</span><div><button type="button" onClick={()=>advance(4)}>+4h</button><button type="button" onClick={()=>advance(8)}>+8h</button><button type="button" onClick={()=>advance(data.capHours)}>24h</button><button type="button" onClick={reset}>Reset</button></div></div>
      <div className="orbit-tool-group orbit-size-tools"><span>Card size</span><div><button type="button" aria-pressed={!mobile} onClick={()=>setMobile(false)}>Desktop</button><button type="button" aria-pressed={mobile} onClick={()=>setMobile(true)}>Mobile</button></div></div>
    </div>
    <div className={`orbit-preview-frame${mobile?" orbit-preview-mobile":""}`}><ExplorationCard data={data} state={state} onClaim={claim}/></div>
    {receipt&&<section className="orbit-preview-receipt" aria-live="polite">
      <div className="orbit-receipt-heading"><div><h2>Simulated claim · {receipt.orbit?.name}</h2><p>No live inventory, XP or timers were changed.</p></div><button type="button" onClick={()=>setReceipt(null)}>Dismiss</button></div>
      <div className="orbit-receipt-rewards">{Object.entries(receipt.resources).map(([name,amount])=><RewardTile key={name} name={name} amount={amount}/>)}<RewardTile name="Weapon Token" amount={receipt.tokens}/><RewardTile name="Weapon" amount={receipt.weaponRolls}/></div>
      <p>{receipt.weaponRolls} guaranteed weapon rolls from {receipt.destinations.length} unlocked destination pools{receipt.bonusChance>0?` · ${Math.round(receipt.bonusChance*100)}% chance of another roll`:""}. No actual weapons are awarded in this preview.</p>
    </section>}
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
