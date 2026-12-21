import {useCallback,useEffect,useState} from "react";
import {DESTINY_LINK_LABELS,type LinkCategory} from "../../shared/destiny-link-categories.ts";

type Result={rule:{id:string;name:string;difficulty:string;category:LinkCategory;activityId:string|null;multiplier:number;rolls:number;fresh:boolean};
  xp:number;rewards:Record<string,number>;rollAttempts:number;weaponPoolEmpty?:boolean;drops:{name:string;rarity:string|null;adept:boolean}[];
  weaponSources:string[];encounters:number;showdownPower:number|null;policyVersion:number;matchBasis?:"exact_signature"|"manifest"|"lowest"|"mapped_tier_pair"|"mapped_tier_manifest";targetName?:string|null;
  evidence?:{reference_hash:string;director_hash:string;mode:number;tier:number|null;fresh:number|null;eligible_from:string}};
type Entry={membership:string;instance:string;period:string;activity_name:string|null;tier:number|null;
  status:"simulated"|"skipped";reason:string|null;result:Result|null;processed_at:string};
type Ledger={payoutsEnabled:false;pending:number;tierlessPending?:number;simulated:number;skipped:number;rows:Entry[]};
const reasons:Record<string,string>={
  historical:"Historical activity — before enrollment",
  incomplete:"Activity not completed",
  unknown_difficulty:"Numeric tier missing — recheck with the new tierless matching policy",
  tierless_customize_unknown:"Customize difficulty not reported — requires a numeric tier or named difficulty",
  tierless_unknown:"No verified activity name and unique saved difficulty — configure this activity first",
  tierless_ambiguous:"Multiple saved rules or activity groups match — review the configuration",
  tierless_unmapped:"Reported difficulty has no matching saved reward rule",
  unverified_signature:"No unambiguous saved activity and difficulty — review the saved rules",
  invalid_rule:"Saved rule or activity target is invalid",
  difficulty_conflict:"Saved difficulty conflicts with the PGCR",
  fresh_unknown:"Fresh completion could not be verified",
  checkpoint:"Rule requires a fresh completion",
  inactive_enrollment:"Enrollment revoked or changed",
  account_unresolved:"Discordiny account could not be resolved",
  duplicate_player_pgcr:"This player already has a simulation for this PGCR",
  weapon_pool_empty:"Previous version skipped an empty weapon pool — recheck for regular rewards",
  profile_unavailable:"Player profile unavailable",
};
const format=(n:number)=>n.toLocaleString();
const date=(s:string)=>new Date(s).toLocaleString();
export default function DestinyRewardLedger(){
  const [data,setData]=useState<Ledger|null>(null),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false),[query,setQuery]=useState(""),[selected,setSelected]=useState("");
  const refresh=useCallback(async(instance:string,signal?:AbortSignal)=>{
    const res=await fetch("/api/dev/destiny-tracker/simulations"+(instance?"?instance="+encodeURIComponent(instance):""),{signal,cache:"no-store",credentials:"include"});
    const body=await res.json();
    if(!res.ok||body.payoutsEnabled!==false)throw Error(body.error??"Reward simulation is not available");
    if(!signal?.aborted){setData(body);setSelected(instance);}
  },[]);
  useEffect(()=>{
    const controller=new AbortController();
    setBusy(true);
    void refresh("",controller.signal).catch(e=>{if(!controller.signal.aborted)setError(String(e.message??e));}).finally(()=>{if(!controller.signal.aborted)setBusy(false);});
    return()=>controller.abort();
  },[refresh]);
  async function load(instance:string,simulate:boolean,recheckTierless=false){
    if(busy)return;setBusy(true);setError("");setNotice("");
    try{
      if(simulate){
        const res=await fetch("/api/dev/destiny-tracker/simulations",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"include",body:JSON.stringify(instance?{instance}:recheckTierless?{recheckTierless:true}:{})});
        const body=await res.json();
        if(!res.ok||body.payoutsEnabled!==false)throw Error(body.error??"Simulation failed");
        setNotice(body.processed+" report"+(body.processed===1?"":"s")+" evaluated. "+(body.errors?body.errors+" could not be evaluated; retry later.":"No rewards granted."));
      }
      await refresh(instance);
    }catch(e){setError(e instanceof Error?e.message:"Simulation unavailable");}
    finally{setBusy(false);}
  }
  return <section aria-label="Reward simulation ledger">
    <div className="destiny-link-controls"><h3>Reward simulation ledger</h3><button type="button" disabled={busy} onClick={()=>void load(selected,false)}>Refresh</button></div>
    <p className="destiny-link-muted">Dry run only. Prospective completions use an exact numeric signature or an unambiguous tierless difficulty match. Once simulated, an outcome cannot be rerolled. No rewards or progression are credited.</p>
    {error&&<p role="alert" className="destiny-link-error">{error}</p>}
    {notice&&<p role="status" className="destiny-link-notice">{notice}</p>}
    {data&&<>
      <div className="destiny-simulation-stats">
        <div><small>Simulated</small><strong>{format(data.simulated)}</strong></div>
        <div><small>Skipped</small><strong>{format(data.skipped)}</strong></div>
        <div><small>Pending evaluation</small><strong>{format(data.pending)}</strong></div>
      </div>
      <div className="destiny-link-controls"><button type="button" disabled={busy||!data.pending} onClick={()=>void load("",true)}>Evaluate next 10 reports</button><small className="destiny-link-muted">New reports are also evaluated in small background batches.</small></div>
      {!!data.tierlessPending&&<div className="destiny-link-controls"><button type="button" disabled={busy} onClick={()=>void load("",true,true)}>Recheck tierless skips ({format(data.tierlessPending)})</button><small className="destiny-link-muted">Existing missing-tier skips are re-evaluated in batches of 10.</small></div>}
      <form className="destiny-link-controls destiny-tracker-search" onSubmit={e=>{e.preventDefault();const value=query.trim();if(!/^[1-9]\d{0,19}$/.test(value)){setError("Enter a valid PGCR ID.");return;}void load(value,false);}}>
        <input aria-label="PGCR ID for simulation" inputMode="numeric" placeholder="Find PGCR by ID" value={query} onChange={e=>setQuery(e.target.value)}/>
        <button type="submit" disabled={busy||!query.trim()}>Find report</button>
        {selected&&<><button type="button" disabled={busy} onClick={()=>void load(selected,true)}>Evaluate / recheck PGCR</button><button type="button" disabled={busy} onClick={()=>void load("",false)}>Recent reports</button></>}
      </form>
      <h3>{selected?"PGCR "+selected:"Recent evaluated reports"}</h3>
      {!data.rows.length&&<p className="destiny-link-muted">{selected?"Not evaluated yet. Evaluate this PGCR if its evidence exists.":"No outcomes recorded yet."}</p>}
      {data.rows.map(row=><article key={row.membership+":"+row.instance} className="destiny-tracker-evidence">
        <div className="destiny-link-row"><div><strong>{row.activity_name??"Activity"}</strong><small>{date(row.period)} · Tier {row.tier??"unknown"} · {row.membership}</small><small><a href={"https://www.bungie.net/en/PGCR/"+row.instance} target="_blank" rel="noreferrer">View PGCR</a> · Evaluated {date(row.processed_at)}</small></div>
          <span className={row.result?"destiny-link-notice":"destiny-link-muted"}>{row.result?"Simulated · no payout":"Skipped"}</span></div>
        {row.result?<div className="destiny-tracker-rule">
          <strong>{row.result.rule.name} · {row.result.rule.difficulty}</strong>
          <div>{DESTINY_LINK_LABELS[row.result.rule.category]} · {row.result.targetName??"Shared category pool"} · {row.result.rule.multiplier}× rewards · {row.result.rule.fresh?"Fresh clear required":"Any completed run"}</div>
          {row.result.matchBasis&&row.result.matchBasis!=="exact_signature"&&<div className="destiny-link-notice">{row.result.matchBasis.startsWith("mapped_tier_")?"Automatic numeric tier match":row.result.matchBasis==="manifest"?"Tierless · named difficulty":"Tierless · lowest configured difficulty"} · simulation only</div>}
          <div className="destiny-simulation-rewards"><span><b>{format(row.result.xp)}</b> XP</span>{Object.entries(row.result.rewards).map(([name,value])=><span key={name}><b>{format(value)}</b> {name}</span>)}</div>
          {row.result.weaponPoolEmpty?<div className="destiny-link-muted">No weapon pool available · XP and regular rewards simulated.</div>:<div><b>{row.result.rollAttempts}</b> weapon roll attempts · <b>{row.result.drops.length}</b> simulated drops</div>}
          {!!row.result.drops.length&&<ul>{row.result.drops.map(drop=><li key={drop.name}>{drop.name}</li>)}</ul>}
          <details className="destiny-advanced"><summary>Simulation details</summary><small>Pool: {row.result.weaponSources.join(", ")} · Policy {row.result.policyVersion}{row.result.showdownPower!==null?" · Power "+format(row.result.showdownPower):""}</small>{row.result.evidence&&<p>Reference {row.result.evidence.reference_hash} · Director {row.result.evidence.director_hash} · Mode {row.result.evidence.mode} · Tier {row.result.evidence.tier??"not reported"} · {row.result.evidence.fresh===1?"Fresh":row.result.evidence.fresh===0?"Checkpoint":"Fresh unknown"}</p>}</details>
        </div>:<><p className="destiny-link-muted">{reasons[row.reason??""]??"Could not simulate this report"}</p><button disabled={busy} type="button" onClick={()=>void load(row.instance,true)}>Recheck PGCR</button></>}
      </article>)}
    </>}
    {!data&&!error&&<p>Loading simulation ledger…</p>}
  </section>;
}
