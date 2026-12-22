import {useEffect,useState} from "react";
import TopBar from "../components/TopBar";
import {getUiIcon,getMaterialIcon} from "../lib/uiIcons";
import {getDestinationBanner} from "../lib/destinationBanners";
import {advanceOrbitPreview,changeOrbitPreviewLevel,createOrbitPreview,orbitPreviewResources,summarizeOrbitPreview,type OrbitConceptData,type OrbitDefinition,type OrbitPreviewReward,type OrbitPreviewState} from "../../shared/orbit-concept";
import "./OrbitConcept.css";

const format=(value:number)=>value.toLocaleString();
const rewardIcon=(name:string)=>name==="XP"?getUiIcon("progression/xp.png"):name==="Weapon"?getUiIcon("general/weapon.png"):getMaterialIcon(name);
function RewardTile({name,amount}:{name:string;amount:number}){
  const icon=rewardIcon(name);
  return <div className="orbit-reward-tile" title={name}>{icon&&<img src={icon} alt=""/>}<div><strong>{format(amount)}</strong><small>{name}</small></div></div>;
}
function OrbitCard({orbit,data,state}:{orbit:OrbitDefinition;data:OrbitConceptData;state:OrbitPreviewState}){
  const unlocked=state.level>=orbit.level,hours=state.hours[orbit.id];
  const rolls=Math.floor(hours/data.weaponHours),remainder=hours%data.weaponHours;
  const rewards=orbitPreviewResources(data,orbit,unlocked?hours:0);
  return <article className={`orbit-concept-card orbit-${orbit.id}${unlocked?"":" orbit-locked"}`}>
    <header className="orbit-card-header">
      <div className="orbit-card-header-copy"><h2>{orbit.name}</h2><span className="orbit-unlock-level"><img src={getUiIcon("progression/level.png")} alt=""/> Level {orbit.level}</span></div>
      <span className="orbit-state">{unlocked?"EXPLORING":"LOCKED"}</span>
    </header>
    <div className="orbit-card-destinations">
      {orbit.destinations.map(destination=><div key={destination.source} className="orbit-destination"><img src={getDestinationBanner(destination.source)} alt="" loading="lazy"/><span>{destination.name}</span></div>)}
    </div>
    <div className="orbit-card-progress">
      <div className="orbit-card-progress-name"><span>{unlocked?"Accumulated exploration":"Unlock to start exploring"}</span><b>{hours}h / {data.capHours}h</b></div>
      <progress max={data.capHours} value={hours} aria-label={orbit.name+" exploration"}/>
      <div className="orbit-roll-row"><img src={getUiIcon("general/weapon.png")} alt=""/><div><strong>{rolls} guaranteed weapon {rolls===1?"roll":"rolls"}</strong><small>{!unlocked?`Available at Guardian Level ${orbit.level}`:hours>=data.capHours?"Maximum accumulation reached":`Next guaranteed roll in ${data.weaponHours-remainder}h · ${Math.round(Math.pow(remainder/data.weaponHours,4)*100)}% bonus roll chance`}</small></div></div>
    </div>
    <div className="orbit-card-reward-list">{Object.entries(rewards).map(([name,amount])=><RewardTile key={name} name={name} amount={amount}/>)}</div>
    <footer>{unlocked?"Keeps exploring as further orbits unlock":`${Math.max(0,orbit.level-state.level)} levels until automatic unlock`}</footer>
  </article>;
}

function Simulator({data}:{data:OrbitConceptData}){
  const [state,setState]=useState(()=>createOrbitPreview(data));
  const [receipt,setReceipt]=useState<OrbitPreviewReward|null>(null);
  const summary=summarizeOrbitPreview(data,state);
  const unlocked=data.orbits.filter(orbit=>state.level>=orbit.level).length;
  const claimsAvailable=state.sharedHours>0||Object.keys(summary.resources).length>0;
  const changeLevel=(level:number)=>setState(current=>changeOrbitPreviewLevel(data,current,level));
  const advance=(hours:number)=>setState(current=>advanceOrbitPreview(data,current,hours));
  const reset=()=>{setState(createOrbitPreview(data));setReceipt(null);};
  const claim=()=>{setReceipt(summary);setState(createOrbitPreview(data,state.level,0));};
  return <>
    <header className="orbit-concept-heading"><div><a className="orbit-back" href="/activities">‹ Back to Director</a><h1>Orbital Exploration</h1><p>Extend your orbit as you level up. All unlocked destinations continue exploring simultaneously.</p></div><div className="orbit-concept-badge">OWNER PREVIEW <small>Simulation only · no live rewards</small></div></header>
    <section className="orbit-overview" aria-label="Exploration overview">
      <div className="orbit-coverage">
        <div className="orbit-visual" aria-hidden="true">
          <div className={`orbit-ring orbit-ring-outer${unlocked>=3?" active":""}`}><i/></div>
          <div className={`orbit-ring orbit-ring-central${unlocked>=2?" active":""}`}><i/></div>
          <div className={`orbit-ring orbit-ring-inner${unlocked>=1?" active":""}`}><i/></div>
          <div className="orbit-visual-core"><strong>{unlocked}<small>/3</small></strong><span>ORBITS</span></div>
        </div>
        <div className="orbit-coverage-details"><span className="orbit-kicker">Exploration coverage</span><h2>{unlocked===3?"Full orbital coverage":unlocked===2?"Central Orbit unlocked":unlocked===1?"Inner Orbit unlocked":"Reach Level 1 to begin"}</h2><p>{data.orbits.filter(orbit=>state.level>=orbit.level).reduce((sum,orbit)=>sum+orbit.destinations.length,0)} of {data.orbits.reduce((sum,orbit)=>sum+orbit.destinations.length,0)} destinations exploring</p><div className="orbit-level-track">{data.orbits.map(orbit=><div className={`orbit-${orbit.id}${state.level>=orbit.level?" reached":""}`} key={orbit.id}><i/><span>LVL {orbit.level}</span></div>)}</div></div>
      </div>
      <div className="orbit-claim-overview">
        <div className="orbit-summary-metrics"><div><small>GUARANTEED WEAPONS</small><strong><img src={getUiIcon("general/weapon.png")} alt=""/>{summary.weaponRolls}</strong></div><div><small>WEAPON TOKENS</small><strong><img src={getUiIcon("currencies/weapon-token.png")} alt=""/>{summary.tokens}</strong></div><div><small>SHARED TIMER</small><strong>{state.sharedHours}<span> / {data.capHours}h</span></strong></div></div>
        <div className="orbit-claim-tokens"><div><span>Next Weapon Token</span><b>{state.sharedHours>=data.capHours?"Capped":`in ${data.tokenHours-state.sharedHours%data.tokenHours}h`}</b></div><progress max={data.tokenHours} value={state.sharedHours>=data.capHours?data.tokenHours:state.sharedHours%data.tokenHours}/></div>
        <button type="button" className="orbit-claim" onClick={claim} disabled={!claimsAvailable}>PREVIEW CLAIM <span>›</span></button>
      </div>
    </section>
    <section className="orbit-simulation-controls" aria-label="Simulation controls">
      <div className="orbit-level-control"><label htmlFor="orbit-preview-level">Simulated Guardian Level <strong>{state.level}</strong></label><div className="orbit-control-row"><input id="orbit-preview-level" type="range" min={0} max={Math.max(60,data.level,state.level)} value={state.level} onChange={event=>changeLevel(Number(event.target.value))}/><div className="orbit-quick-levels">{data.orbits.map(orbit=><button type="button" key={orbit.id} aria-pressed={state.level===orbit.level} onClick={()=>changeLevel(orbit.level)}>{orbit.level}</button>)}<button type="button" aria-pressed={state.level===data.level} onClick={()=>changeLevel(data.level)}>My level ({data.level})</button></div></div></div>
      <div className="orbit-time-controls"><span>Advance simulated time</span><div className="orbit-control-row"><button type="button" onClick={()=>advance(4)}>+4h</button><button type="button" onClick={()=>advance(8)}>+8h</button><button type="button" onClick={()=>advance(data.capHours)}>Fill 24h</button><button type="button" onClick={reset}>Reset preview</button></div></div>
    </section>
    {receipt&&<section className="orbit-receipt" aria-live="polite"><div className="orbit-receipt-heading"><div><h2>Simulated claim</h2><p>No inventory, XP or real timers were changed.</p></div><button type="button" onClick={()=>setReceipt(null)}>Dismiss</button></div><div className="orbit-total-rewards">{Object.entries(receipt.resources).map(([name,amount])=><RewardTile key={name} name={name} amount={amount}/>)}<RewardTile name="Weapon Token" amount={receipt.tokens}/><RewardTile name="Weapon" amount={receipt.weaponRolls}/></div><div className="orbit-receipt-pools">{receipt.byOrbit.map(orbit=><span className={`orbit-${orbit.id}`} key={orbit.id}>{orbit.name}: <b>{orbit.rolls} guaranteed</b>{orbit.bonusChance>0?` + ${Math.round(orbit.bonusChance*100)}% additional chance`:""}</span>)}</div></section>}
    <section className="orbit-card-grid" aria-label="Orbit progress">{data.orbits.map(orbit=><OrbitCard key={orbit.id} orbit={orbit} data={data} state={state}/>)}</section>
    <section className="orbit-total-section"><div className="orbit-total-heading"><h2>Combined claim rewards</h2><span>Illustrative economy</span></div><div className="orbit-total-rewards">{Object.entries(summary.resources).map(([name,amount])=><RewardTile key={name} name={name} amount={amount}/>)}<RewardTile name="Weapon Token" amount={summary.tokens}/><RewardTile name="Weapon" amount={summary.weaponRolls}/></div><p>Each orbit rolls weapons from its own destinations. The Weapon Token timer is shared; level unlocks start a new orbit timer without resetting the existing ones.</p></section>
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
