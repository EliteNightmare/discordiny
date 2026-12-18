import { useCallback, useEffect, useState } from "react";

type Status = {
  configured:boolean; externalOnly:boolean; payoutsEnabled:boolean;
  accounts:{membership:string;eligible_from:string;attempted:number|null;synced:number|null;characters:number;error:string|null}[];
  recent:{membership:string;instance:string;period:string;activity_name:string|null;mode:number;tier:number|null;completed:number;fresh:number|null;
    rule_name:string|null;difficulty:string|null;category:string|null;activity_id:string|null;multiplier:number|null;rolls:number|null;review:string}[];
};
const labels:Record<string,string> = {
  history_only:"Historical · display only", incomplete:"Incomplete", unknown_difficulty:"Unknown difficulty",unmapped:"No matching rule",
  fresh_unknown:"Fresh start unverified",checkpoint:"Checkpoint · rejected",eligible_preview:"Eligible preview · no payout",
};
const timestamp=(value:number|string|null)=>value?new Date(value).toLocaleString():"Pending";
export default function DestinyTrackerStatus(){
  const [data,setData]=useState<Status|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const refresh=useCallback(async(signal?:AbortSignal)=>{
    setBusy(true);setError("");
    try{
      const response=await fetch("/api/dev/destiny-tracker/status",{signal,credentials:"include",cache:"no-store"});
      const result=await response.json();
      if(!response.ok)throw Error(result.error||"Unable to load tracker status");
      if(!signal?.aborted)setData(result);
    }catch(error){if(!signal?.aborted)setError(error instanceof Error?error.message:"Tracker unavailable");}
    finally{if(!signal?.aborted)setBusy(false);}
  },[]);
  useEffect(()=>{const controller=new AbortController();void refresh(controller.signal);return()=>controller.abort();},[refresh]);
  return <section aria-label="External tracker status">
    <div className="destiny-link-controls"><h3>Python tracker</h3><button type="button" disabled={busy} onClick={()=>void refresh()}>{busy?"Refreshing…":"Refresh"}</button></div>
    {error&&<p className="destiny-link-error" role="alert">{error}</p>}
    {!data?<p>Loading tracker status…</p>:<>
      <p className="destiny-link-muted">{data.configured?"Authentication configured":"Tracker secret not configured"} · {data.externalOnly?"Account page reads tracker data":"Legacy scanner remains available"} · Dry run: no rewards granted</p>
      <h3>Enrolled accounts</h3>
      {!data.accounts.length&&<p>No accounts enrolled yet. Start the local tracker to enroll eligible linked Beta accounts.</p>}
      {data.accounts.map(a=><div className="destiny-link-row" key={a.membership}>
        <div><strong>Membership {a.membership}</strong><small>{a.characters} characters · Last successful sync: {timestamp(a.synced)}</small><small>Last attempt: {timestamp(a.attempted)} · Prospective eligibility: {timestamp(a.eligible_from)}</small>{a.error&&<small className="destiny-link-error">{a.error}</small>}</div>
        <span>{a.attempted&&Date.now()-a.attempted<300000?"Recently seen":a.attempted?"Offline / waiting":"Pending"}</span>
      </div>)}
      <h3 style={{marginTop:20}}>Recent PGCR evidence</h3>
      {!data.recent.length&&<p>No evidence received yet.</p>}
      {data.recent.map(r=><div className="destiny-link-row" key={r.membership+":"+r.instance}>
        <div><strong>{r.rule_name||r.activity_name||"Activity mode "+r.mode}{r.difficulty?" · "+r.difficulty:""}</strong>
          <small>{timestamp(r.period)} · {r.completed?"Completed":"Incomplete"} · {r.fresh===1?"Fresh":r.fresh===0?"Checkpoint":"Fresh unknown"} · Tier {r.tier??"unknown"}</small>
          <small>{r.membership} · <a href={"https://www.bungie.net/en/PGCR/"+r.instance} target="_blank" rel="noreferrer">View PGCR</a>{r.rule_name?" · "+r.multiplier+"× rewards / "+r.rolls+" weapon rolls":""}</small>
        </div><span className={r.review==="eligible_preview"?"destiny-link-notice":"destiny-link-muted"}>{labels[r.review]??r.review}</span>
      </div>)}
    </>}
  </section>;
}
