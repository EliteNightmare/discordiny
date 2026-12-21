import {useEffect,useState} from "react";
import {DESTINY_LINK_LABELS,type LinkCategory} from "../../shared/destiny-link-categories.ts";

type Payout={membership:string;instance:string;period:string;category:LinkCategory;paid_at:string;
  result:{rule:{name:string;difficulty:string};xp:number;rewards:Record<string,number>;drops:{name:string}[];weaponPoolEmpty?:boolean;matchBasis?:string}};
type Status={enabled:boolean;cutoff:string;verifiedKeyConfigured:boolean;rosterAvailable:boolean;paid:number;
  categories:{category:LinkCategory;enabled:boolean}[];accounts:{membership:string;enabled:boolean}[];
  entries:Payout[];attempts:{membership:string;instance:string;period:string;activity_name:string|null;reason:string;attempted_at:string;tier?:number|null;rule_name?:string|null;difficulty?:string|null;category?:LinkCategory|null}[]};
const endpoint="/api/dev/destiny-tracker/";
const date=(v:string)=>new Date(v).toLocaleString();
const reasons:Record<string,string>={
  verification_or_transaction_unavailable:"Previous attempt did not record the failing step. Recheck PGCR to see the specific error.",
  bungie_evidence_mismatch:"Live Bungie evidence does not match the stored report.",
  unverified_signature:"No unambiguous saved activity and difficulty. Check Activity groups.",
  tierless_unknown:"No unambiguous saved activity and difficulty.",
  tierless_customize_unknown:"Customize difficulty is not reported.",
  tierless_ambiguous:"Multiple activity groups or difficulties match.",
  tierless_unmapped:"Reported difficulty has no saved rule.",
  checkpoint:"Fresh completion required.",fresh_unknown:"Fresh completion cannot be verified.",
  difficulty_conflict:"Saved difficulty conflicts with the report.",invalid_rule:"Invalid saved reward rule.",
  account_unresolved:"Player account could not be resolved.",inactive_enrollment:"Enrollment inactive or changed.",
  duplicate_player_pgcr:"This player has already received a payout for this PGCR.",
  category_disabled:"Matched category is disabled.",weapon_pool_empty:"Previous version skipped this empty weapon pool. Recheck to credit regular rewards.",
  profile_unavailable:"Player profile is unavailable.",claim_changed_or_already_paid:"Settings, rule, ownership or claim changed; retry if not already paid."
};
const stageLabels:Record<string,string>={
  rule_lookup:"Saved reward rule lookup",evidence_verification:"PGCR verification",account_lookup:"Discordiny account lookup",
  reward_preparation:"Reward calculation",account_recheck:"Beta enrollment recheck",database_commit:"Reward database transaction"
};
const errorLabels:Record<string,string>={
  missing_key:"Worker Bungie API key is missing.",timeout:"Bungie did not respond within 12 seconds.",network:"Could not connect to Bungie.",
  redirect:"Bungie returned an unsupported API redirect.",invalid_response:"Bungie returned an unexpected response.",
  missing_table:"Missing database table",missing_column:"Missing database column",
  missing_unique_index:"The reward table does not have the required unique index.",
  foreign_key:"A database reference was rejected.",not_null:"A required database value is missing.",
  check_constraint:"A database validation constraint rejected the transaction.",unique_constraint:"A database uniqueness constraint rejected the transaction.",
  request_limit:"Worker request limit reached.",parameter_limit:"Database parameter limit reached.",database_busy:"Database busy or overloaded.",
  sql_authorization:"Database rejected the SQL operation.",d1_error:"Cloudflare D1 reported an error.",
  invalid_reward:"Calculated reward type or amount is invalid.",revision_unavailable:"Reward rule revision is unavailable.",
  evidence_changed:"Stored activity evidence changed during verification.",unexpected:"Unexpected error; no unverified rewards were granted."
};
function describeReason(reason:string){
  if(reasons[reason])return reasons[reason];
  const [stage,code,detail]=reason.split(":");
  if(stage==="bungie_pgcr"||stage==="bungie_manifest"){
    const label=stage==="bungie_pgcr"?"Bungie PGCR verification":"Bungie activity definition verification";
    if(code==="http")return label+" failed: HTTP "+detail+(detail==="429"?" (rate limited).":detail==="401"||detail==="403"?" (authorization rejected).":".");
    if(code==="api")return label+" failed: Bungie API error "+detail+".";
    return label+": "+(errorLabels[code]??code);
  }
  if(stageLabels[stage])return stageLabels[stage]+": "+(errorLabels[code]??code)+(detail?" ("+detail+")":"");
  return reason;
}
async function request(path:string,body?:Record<string,unknown>){
  const res=await fetch(endpoint+path,{credentials:"include",cache:"no-store",...(body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
  const data=await res.json();if(!res.ok)throw Error(data.error??"Payout request failed");return data;
}
export default function DestinyPayoutManager(){
  const [data,setData]=useState<Status|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [confirm,setConfirm]=useState(false),[instance,setInstance]=useState("");
  useEffect(()=>{let active=true;request("payouts").then(d=>{if(active)setData(d);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[]);
  const run=async(body?:Record<string,unknown>,process=false)=>{
    if(busy)return;setBusy(true);setError("");setNotice("");
    try{
      if(body){
        const result=await request(process?"payouts":"payout-settings",body);
        if(process){
          if(Number(result.paid)>0)window.dispatchEvent(new Event("discordiny-tracker-payout-committed"));
          const summary=result.processed+" report(s) checked · "+result.paid+" newly paid.";
          if(body.instance&&Array.isArray(result.checks)&&result.checks.length){
            const details=result.checks.map((check:{reason:string|null;ruleName:string|null;difficulty:string|null})=>
              (check.ruleName?check.ruleName+(check.difficulty?" · "+check.difficulty:"")+": ":"")+(check.reason?describeReason(check.reason):"Paid.")).join(" ");
            setNotice(summary+" "+details);
          }else if(body.instance&&!result.processed)setNotice(summary+" No unpaid report passed the initial cutoff, completion, enrollment and category filters.");
          else setNotice(summary);
        }else setNotice("Payout settings updated.");
      }
      setData(await request("payouts"));
    }catch(e){setError(e instanceof Error?e.message:"Payout request failed");}
    finally{setBusy(false);}
  };
  return <section aria-label="Actual Beta payout controls">
    <div className="destiny-link-controls"><h3>Beta payouts</h3><button type="button" disabled={busy} onClick={()=>void run()}>Refresh</button></div>
    <p className="destiny-link-muted">Real Beta inventory rewards. Only verified PGCRs dated December 18, 2026 or later (Brussels time), including previously simulated reports. All eligible enrolled accounts and non-Exploration categories are enabled by default; exclusions can be changed below. Tiers 6–11 automatically select matching saved difficulty rewards. Simulation outcomes are never credited directly.</p>
    {error&&<p role="alert" className="destiny-link-error">{error}</p>}
    {notice&&<p role="status" className="destiny-link-notice">{notice}</p>}
    {data&&<>
      <article className="destiny-tracker-evidence">
        <h3>Master payout switch · {data.enabled?"ENABLED":"OFF"}</h3>
        {!data.rosterAvailable&&<p className="destiny-link-error">Beta access registry is unavailable. No payouts can run; the master switch can still be stopped.</p>}
        {!data.verifiedKeyConfigured&&<p className="destiny-link-error">Bungie verification key is missing. Payouts cannot run.</p>}
        {data.enabled?<button type="button" disabled={busy} onClick={()=>void run({action:"master",enabled:false})}>Stop all payouts</button>:<>
          <label><input type="checkbox" checked={confirm} disabled={busy} onChange={e=>setConfirm(e.target.checked)}/> I authorize actual Beta rewards and eligible backfill from December 18.</label>
          <div className="destiny-link-controls"><button type="button" disabled={busy||!confirm||!data.verifiedKeyConfigured||!data.accounts.some(a=>a.enabled)||!data.categories.some(c=>c.enabled)} onClick={()=>void run({action:"master",enabled:true,confirmBackfill:true})}>Enable payouts</button></div>
        </>}
        <small>Permanent cutoff: 18 December 2026, 00:00 CET. Disabling payouts does not reverse completed rewards.</small>
      </article>
      <h3>Allowed activity categories</h3>
      <div className="destiny-link-fields">{data.categories.map(c=><label key={c.category}><span><input type="checkbox" checked={c.enabled} disabled={busy} onChange={e=>{const enabled=e.target.checked;if(enabled&&data.enabled&&!window.confirm("Allow real rewards and backfill for "+DESTINY_LINK_LABELS[c.category]+"?"))return;void run({action:"category",category:c.category,enabled});}}/> {DESTINY_LINK_LABELS[c.category]}</span></label>)}</div>
      <h3>Allowed enrolled accounts</h3>
      <p className="destiny-link-muted">Future eligible enrollments are included automatically. Uncheck an account to opt it out for its current enrollment.</p>
      {!data.accounts.length&&<p>No current tracker enrollments.</p>}
      {data.accounts.map(a=><div key={a.membership} className="destiny-tracker-evidence"><label><input type="checkbox" checked={a.enabled} disabled={busy} onChange={e=>{const enabled=e.target.checked;if(enabled&&data.enabled&&!window.confirm("Allow real rewards and backfill for membership "+a.membership+"?"))return;void run({action:"account",membership:a.membership,enabled});}}/> Membership {a.membership}</label></div>)}
      <h3>Actual reward ledger · {data.paid} paid</h3>
      <div className="destiny-link-controls"><button type="button" disabled={busy||!data.enabled} onClick={()=>void run({},true)}>Process next 3 reports</button><small>Tracker syncs and the Beta scheduled job process small batches automatically while enabled.</small></div>
      <form className="destiny-link-controls destiny-tracker-search" onSubmit={e=>{e.preventDefault();if(/^[1-9]\d{0,19}$/.test(instance.trim()))void run({instance:instance.trim()},true);else setError("Enter a valid PGCR ID.");}}><input aria-label="PGCR ID to verify for payout" inputMode="numeric" placeholder="PGCR ID" value={instance} onChange={e=>setInstance(e.target.value)}/><button type="submit" disabled={busy||!data.enabled||!instance.trim()}>Verify / process PGCR</button></form>
      {!data.entries.length&&<p className="destiny-link-muted">No actual payouts yet.</p>}
      {data.entries.map(e=><article key={e.membership+":"+e.instance} className="destiny-tracker-evidence"><div className="destiny-link-row"><div><strong>{e.result.rule.name} · {e.result.rule.difficulty}</strong><small>{date(e.period)} · {e.membership} · <a href={"https://www.bungie.net/en/PGCR/"+e.instance} target="_blank" rel="noreferrer">View PGCR</a></small><small>Credited {date(e.paid_at)}{e.result.matchBasis?.startsWith("mapped_tier_")?" · Automatic tier match":""}</small></div><span className="destiny-link-notice">Paid</span></div><div className="destiny-simulation-rewards"><span>{e.result.xp.toLocaleString()} XP</span>{Object.entries(e.result.rewards).map(([name,value])=><span key={name}>{value.toLocaleString()} {name}</span>)}</div>{e.result.weaponPoolEmpty&&<p className="destiny-link-muted">No weapon pool available · regular rewards credited.</p>}{e.result.drops.length>0&&<p>Weapons: {e.result.drops.map(d=>d.name).join(", ")}</p>}</article>)}
      <h3>Recent deferred reports</h3>
      {!data.attempts.length&&<p className="destiny-link-muted">No deferred payout attempts.</p>}
      {data.attempts.map(a=><article className="destiny-tracker-evidence" key={a.membership+":"+a.instance}><strong>{a.activity_name??"Activity"}</strong><small>{date(a.period)} · {a.membership} · <a href={"https://www.bungie.net/en/PGCR/"+a.instance} target="_blank" rel="noreferrer">View PGCR</a></small>{a.rule_name&&<small>Saved rule: {a.rule_name} · {a.difficulty}{a.category?" · "+DESTINY_LINK_LABELS[a.category]:""}{a.tier!=null?" · Tier "+a.tier:""}</small>}<p>{describeReason(a.reason)}</p><small>Last checked: {date(a.attempted_at)}</small><button type="button" disabled={busy||!data.enabled} onClick={()=>void run({instance:a.instance},true)}>Recheck PGCR</button></article>)}
    </>}
  </section>;
}
