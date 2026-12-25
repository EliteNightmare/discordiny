import { useCallback, useEffect, useState } from "react";
import {PATROL_MODE} from "../../shared/patrol-exploration.ts";
import { DESTINY_LINK_LABELS, activityLinkTitle } from "../../shared/destiny-link-categories.ts";

type RulePreview={
  rule_id:string;rule_name:string;difficulty:string;category:string;activity_id:string|null;target_name:string|null;
  multiplier:number;rolls:number;requires_fresh:number;tiers?:number[];
};
type ConfiguredRule=RulePreview & {signature_count:number};
type SavedSetting=ConfiguredRule & {name_basis:"activity"|"target"};
type Evidence={
  membership:string;instance:string;period:string;activity_name:string|null;mode:number;tier:number|null;completed:number;fresh:number|null;
  reference_hash:string;director_hash:string;historical:number;owner_observed?:number;can_assign?:boolean;tierless_basis?:"manifest"|"lowest"|null;tierless_registered?:boolean;activity_group_name?:string|null;assignment_options?:ConfiguredRule[];rule_id:string|null;rule_name:string|null;difficulty:string|null;
  category:string|null;activity_id:string|null;target_name:string|null;multiplier:number|null;rolls:number|null;requires_fresh:number|null;
  review:string;match_status:"exact"|"possible"|"ambiguous"|"related"|"tier_mismatch"|"unmapped"|"mapped_tier"|"named_difficulty"|"difficulty_ambiguous"|"difficulty_unmapped"|"difficulty_conflict"|"lowest_difficulty"|"default_ambiguous"|"group_tier"|"group_tier_unmapped"|"group_tier_ambiguous"|"customize_unknown";candidates:RulePreview[];saved_settings?:SavedSetting[];manual_preview?:ConfiguredRule|null;detected_difficulty?:string|null;difficulty_source?:"tier"|"manifest"|null;automatic_preview?:ConfiguredRule|null;difficulty_options?:ConfiguredRule[];ignored_manual_preview?:ConfiguredRule|null;
};
type Status = {
  health?:{lastContact:number|null};
  configured:boolean; externalOnly:boolean; payoutsEnabled:boolean;previewLinksEnabled?:boolean;signatureAssignmentEnabled?:boolean;previewRules?:ConfiguredRule[];
  accounts:{membership:string;eligible_from:string;attempted:number|null;synced:number|null;characters:number;error:string|null}[];
  recent:Evidence[];
};
const labels:Record<string,string> = {
  history_only:"Before enrollment · see payouts", incomplete:"Incomplete", unknown_difficulty:"Unknown difficulty · review required",unmapped:"No matching rule",
  difficulty_conflict:"Difficulty conflict · review required",fresh_unknown:"Fresh start unverified",checkpoint:"Checkpoint · rejected",eligible_preview:"Eligible preview",
};
const categories:Record<string,string>=DESTINY_LINK_LABELS;
const timestamp=(value:number|string|null)=>value?new Date(value).toLocaleString():"Pending";
function RewardPreview({rule}:{rule:Pick<RulePreview,"rule_name"|"difficulty"|"category"|"activity_id"|"target_name"|"multiplier"|"rolls"|"requires_fresh"|"tiers">}){
  return <div className="destiny-tracker-rule">
    <strong>{activityLinkTitle(rule.rule_name,rule.category)} · {rule.difficulty}</strong>
    <div>{categories[rule.category]??rule.category} · {rule.activity_id?(rule.target_name??rule.activity_id):"General category · shared weapon pool"}</div>
    <div className="destiny-tracker-reward-values"><span><b>{rule.multiplier}×</b> regular rewards</span><span><b>{rule.rolls}</b> weapon roll {rule.rolls===1?"attempt":"attempts"}</span><span>{rule.requires_fresh===1?"Fresh completion required":"Any completed run"}</span></div>
    {rule.tiers&&<small>Configured tier{rule.tiers.length===1?"":"s"}: {rule.tiers.join(", ")}</small>}
  </div>;
}
export type TrackerActivitySeed={name:string;reference_hash:string;director_hash:string;mode:number;tier:number|null;difficulty:string|null};
type AssignAction=(report:Evidence,ruleId:string)=>Promise<void>;
type PreviewLinkAction=(report:Evidence,ruleId:string,action:"link"|"unlink")=>Promise<void>;
function EvidenceRow({r,onReviewRule,previewRules,previewLinksEnabled,signatureAssignmentEnabled,busy,onPreviewLink,onAssign,onConfigureActivity,onLinkPatrol}:{r:Evidence;onReviewRule:(name:string)=>void;previewRules:ConfiguredRule[];previewLinksEnabled:boolean;signatureAssignmentEnabled:boolean;busy:boolean;onPreviewLink:PreviewLinkAction;onAssign:AssignAction;onConfigureActivity:(seed:TrackerActivitySeed)=>void;onLinkPatrol:(instance:string)=>void}){
  const [assignment,setAssignment]=useState("");
  const [chosenRule,setChosenRule]=useState("");
  const [ruleSearch,setRuleSearch]=useState("");
  if(r.mode===PATROL_MODE)return <article className="destiny-tracker-evidence"><div className="destiny-link-row"><div><strong>{r.activity_name||"Patrol"}</strong><small>{timestamp(r.period)} · {r.completed?"Completed":"Incomplete"} · {r.membership} · <a href={"https://www.bungie.net/en/PGCR/"+r.instance} target="_blank" rel="noreferrer">View PGCR</a></small></div><button type="button" onClick={()=>onLinkPatrol(r.instance)}>Link patrol destination</button></div></article>;
  const canLink=previewLinksEnabled&&!r.detected_difficulty&&!r.automatic_preview&&r.match_status!=="customize_unknown"&&r.match_status!=="default_ambiguous"&&r.tier===null&&[r.reference_hash,r.director_hash].some(h=>/^[1-9]\d*$/.test(h));
  const manual=r.manual_preview,automatic=r.automatic_preview,detected=r.detected_difficulty,ignored=r.ignored_manual_preview;
  const found=previewRules.filter(rule=>[rule.rule_name,rule.difficulty,rule.target_name??"",categories[rule.category]??rule.category].join(" ").toLowerCase().includes(ruleSearch.trim().toLowerCase()));
  const selectedRule=previewRules.find(rule=>rule.rule_id===chosenRule);
  const assignmentOptions=r.assignment_options??[];
  const selectedAssignment=assignment||(r.difficulty_source==="tier"&&assignmentOptions.length===1?assignmentOptions[0].rule_id:"");
  const assignmentChoice=assignmentOptions.find(rule=>rule.rule_id===selectedAssignment);
  const canAssign=signatureAssignmentEnabled&&r.can_assign&&r.tier!==null;
  const tierlessMatch=r.tier===null&&!!r.tierless_basis&&!!automatic;
  const mappedMatch=r.match_status==="mapped_tier"&&!!automatic;
  const canConfigureTierless=signatureAssignmentEnabled&&r.tier===null&&!!r.activity_group_name&&!automatic&&r.match_status!=="customize_unknown";

  const candidates=r.candidates??[],saved=r.saved_settings??[];
  const exact=(r.match_status==="exact"||r.match_status==="difficulty_conflict")&&r.rule_name!==null&&r.difficulty!==null&&r.category!==null&&r.multiplier!==null&&r.rolls!==null&&r.requires_fresh!==null;
  return <article className="destiny-tracker-evidence">
    <div className="destiny-link-row">
      <div><strong>{activityLinkTitle(r.activity_name||r.rule_name||"Activity mode "+r.mode,r.category??automatic?.category??"")}</strong>
        <small>{timestamp(r.period)} · {r.completed?"Completed":"Incomplete"} · {r.fresh===1?"Fresh":r.fresh===0?"Checkpoint":"Fresh unknown"} · {detected&&<>Difficulty: {detected} · </>}Tier {r.tier??"unknown"}</small>
        <small>{r.membership} · <a href={"https://www.bungie.net/en/PGCR/"+r.instance} target="_blank" rel="noreferrer">View PGCR</a></small>
      </div>
      <span className={r.review==="eligible_preview"?"destiny-link-notice":"destiny-link-muted"}>{(r.review==="unknown_difficulty"||r.review==="unmapped")&&automatic?(r.match_status==="lowest_difficulty"?"Default difficulty · preview":"Difficulty matched · preview"):labels[r.review]??r.review}</span>
    </div>
    {automatic?<><p className="destiny-tracker-match-label destiny-link-notice">{r.match_status==="lowest_difficulty"?"Lowest configured difficulty · simulation match":r.match_status==="mapped_tier"?"PGCR tier "+r.tier+" → "+detected+" · automatic reward match":r.match_status==="group_tier"?"PGCR tier matched to saved difficulty · preview only":tierlessMatch?"Manifest difficulty · simulation match":"Automatically matched difficulty · preview only"}</p>
      <RewardPreview rule={automatic}/>
      <small className="destiny-link-muted">{r.match_status==="lowest_difficulty"?"Bungie did not report a difficulty. Your policy selects the lowest saved difficulty in this activity group.":r.match_status==="mapped_tier"?"Your tier mapping identifies Tier "+r.tier+" as "+detected+". The matching saved reward rule is selected automatically. No manual tier assignment is needed.":r.match_status==="group_tier"?"Bungie reported tier "+r.tier+"; it corresponds to "+automatic.difficulty+" in this group's saved assignments. This exact signature is not assigned.":"Bungie activity definition identifies "+detected+"; only the corresponding saved difficulty is shown. "+(r.tier===null?"Numeric PGCR tier was not supplied.":"The exact numeric-tier signature is not assigned.")} {tierlessMatch||mappedMatch?"Actual payouts require independent Bungie verification, eligibility and enabled payout controls.":"No payout can be authorized."}</small>
      <div className="destiny-link-controls"><button type="button" onClick={()=>onReviewRule(automatic.rule_name)}>Review saved activity</button>
        {tierlessMatch&&(r.tierless_registered?<small className="destiny-link-notice">Tierless signature registered</small>:<button type="button" disabled={busy} onClick={()=>void onAssign(r,automatic.rule_id)}>Register tierless signature</button>)}
      </div>
    </>:r.match_status==="customize_unknown"?<>
      <p className="destiny-tracker-match-label">Customize activity · difficulty not reported</p>
      <small className="destiny-link-muted">A Customize variant may use several difficulties. No default or manual difficulty is substituted; wait for actual tier or named difficulty evidence.</small>
    </>:r.match_status==="default_ambiguous"||r.match_status==="group_tier_unmapped"||r.match_status==="group_tier_ambiguous"?<>
      <p className="destiny-tracker-match-label">{r.match_status==="default_ambiguous"?"Lowest configured difficulty is ambiguous · review saved rules":r.match_status==="group_tier_unmapped"?"No saved difficulty assigned to PGCR tier "+r.tier:"Multiple saved rules for PGCR tier "+r.tier+" · review required"}</p>
      {(r.difficulty_options??[]).map(rule=><div key={rule.rule_id}><RewardPreview rule={rule}/><button type="button" onClick={()=>onReviewRule(rule.rule_name)}>Review saved activity</button></div>)}
      <small className="destiny-link-muted">No automatic difficulty is selected until the saved activity group is unambiguous.</small>
    </>:r.match_status==="difficulty_unmapped"||r.match_status==="difficulty_ambiguous"?<>
      <p className="destiny-tracker-match-label">{r.match_status==="difficulty_unmapped"?"No saved rule matches detected difficulty: "+detected:"Multiple saved rules for "+detected+" · review required"}</p>
      {(r.difficulty_options??[]).map(rule=><div key={rule.rule_id}><RewardPreview rule={rule}/><button type="button" onClick={()=>onReviewRule(rule.rule_name)}>Review saved activity</button></div>)}
      <small className="destiny-link-muted">Other difficulties are not substituted. Configure the matching difficulty in Activity groups.</small>
    </>:manual?<><p className="destiny-tracker-match-label destiny-link-notice">Owner-linked reward preview · tier not reported</p>
      <RewardPreview rule={manual}/>
      <small className="destiny-link-muted">This is an explicit test association, not a verified difficulty. It applies only to tier-less reports with this exact pair of hashes and mode. No payout can be authorized.</small>
      <div className="destiny-link-controls"><button type="button" disabled={busy} onClick={()=>void onPreviewLink(r,manual.rule_id,"unlink")}>Remove preview link</button><button type="button" onClick={()=>onReviewRule(manual.rule_name)}>Review saved activity</button></div>
    </>:exact?<><p className={"destiny-tracker-match-label "+(r.match_status==="difficulty_conflict"?"destiny-link-error":"destiny-link-notice")}>{r.match_status==="difficulty_conflict"?"Saved signature conflicts with detected "+detected+" difficulty · review required":r.owner_observed?"Owner-confirmed PGCR signature · preview only":"Verified reward rule · preview only"}</p>
      <RewardPreview rule={{rule_name:r.rule_name!,difficulty:r.difficulty!,category:r.category!,activity_id:r.activity_id,target_name:r.target_name,multiplier:r.multiplier!,rolls:r.rolls!,requires_fresh:r.requires_fresh!}}/>
      {r.match_status==="difficulty_conflict"&&<button type="button" onClick={()=>onReviewRule(r.rule_name!)}>Review saved activity</button>}
    </>:r.match_status==="possible"||r.match_status==="ambiguous"||r.match_status==="related"||r.match_status==="tier_mismatch"?<>
      <p className="destiny-tracker-match-label">{r.match_status==="tier_mismatch"?"Different difficulty · reported tier is not assigned":r.match_status==="related"?"Related rules only · exact hash pair differs":r.match_status==="possible"?"One possible rule · difficulty unverified":candidates.length+" possible rules · choose only after verifying difficulty"}</p>
      <small className="destiny-link-muted">Review suggestions, not verified reward matches. No payout can be authorized from these results.</small>
      {candidates.map(candidate=><div key={candidate.rule_id}><RewardPreview rule={candidate}/><button type="button" onClick={()=>onReviewRule(candidate.rule_name)}>Review saved activity</button></div>)}
    </>:<p className="destiny-link-muted">{saved.length?"No saved signature verifies this report. Your configured rewards are shown below.":r.tier===null?"No matching or related saved rule for this PGCR's identifiers.":"No saved rule matches this exact activity and difficulty signature."}</p>}
    {!exact&&!manual&&!automatic&&saved.length>0&&<div className="destiny-tracker-settings">
      <p className="destiny-tracker-match-label">Saved activity rewards · not verified for this PGCR</p>
      <small className="destiny-link-muted">These are the settings you saved, not an automatic reward match. A matching activity name alone cannot establish the difficulty.</small>
      {saved.map(rule=><div key={rule.rule_id}>
        <RewardPreview rule={rule}/>
        <small>{rule.name_basis==="target"?"Same Discordiny target name":"Same Bungie activity name"} · {rule.signature_count===0?"No exact PGCR signatures assigned":rule.signature_count+" assigned signature"+(rule.signature_count===1?"":"s")+", none verifies this report"}</small>
        <div className="destiny-link-controls"><button type="button" onClick={()=>onReviewRule(rule.rule_name)}>Review saved activity</button></div>
      </div>)}
    </div>}
    {canAssign&&<details className="destiny-advanced destiny-tracker-preview-link">
      <summary>{r.difficulty_source==="tier"?"Save exact Tier "+r.tier+" signature ("+detected+") · optional":"Assign reported tier "+r.tier+" to a saved difficulty"}</summary>
      <p>{r.difficulty_source==="tier"?"The difficulty is already identified by your tier mapping. You may optionally save this exact observed PGCR signature to its reward rule.":"These are the identifiers observed in this PGCR, including the numeric tier. Choose the real difficulty you played. This assignment applies only to the exact signature."}</p>
      {assignmentOptions.length>0?<><div className="destiny-link-fields"><label>Saved difficulty<select aria-label="Assign reported tier" value={selectedAssignment} onChange={e=>setAssignment(e.target.value)} disabled={busy}>
        <option value="">Select the played difficulty</option>
        {assignmentOptions.map(rule=><option key={rule.rule_id} value={rule.rule_id}>{activityLinkTitle(rule.rule_name,rule.category)} · {rule.difficulty} → {rule.target_name??(categories[rule.category]??rule.category)}</option>)}
      </select></label></div>
      {assignmentChoice&&<RewardPreview rule={assignmentChoice}/>}
      <button type="button" disabled={busy||!assignmentChoice} onClick={()=>void onAssign(r,selectedAssignment)}>Confirm tier assignment</button></>:<p>No matching saved difficulty rule. Configure this activity and the difficulty you played first.</p>}
      {r.activity_group_name&&<div className="destiny-link-controls"><button type="button" disabled={busy} onClick={()=>onConfigureActivity({name:r.activity_group_name!,reference_hash:r.reference_hash,director_hash:r.director_hash,mode:r.mode,tier:r.tier!,difficulty:r.detected_difficulty??null})}>Configure from this PGCR</button></div>}
    </details>}
    {canConfigureTierless&&<div className="destiny-link-controls"><button type="button" disabled={busy} onClick={()=>onConfigureActivity({name:r.activity_group_name!,reference_hash:r.reference_hash,director_hash:r.director_hash,mode:r.mode,tier:null,difficulty:r.detected_difficulty??null})}>Configure from this PGCR</button></div>}
    {ignored&&<div className="destiny-link-controls"><small className="destiny-link-muted">Previous manual preview link is superseded by the automatic difficulty policy.</small><button type="button" disabled={busy} onClick={()=>void onPreviewLink(r,ignored.rule_id,"unlink")}>Remove old preview link</button></div>}
    {canLink&&!manual&&<details className="destiny-advanced destiny-tracker-preview-link">
      <summary>Link this PGCR to saved rewards (preview only)</summary>
      {!previewRules.length?<p>No saved difficulty rules yet. Save an activity in Activity groups first.</p>:<>
        <p>Choose the saved rule for this exact activity signature. Bungie did not report the difficulty, so this association is for testing only; it will never authorize a reward.</p>
        <div className="destiny-link-fields">
          <label>Filter saved rules<input placeholder="e.g. Prophecy" value={ruleSearch} onChange={e=>{setRuleSearch(e.target.value);setChosenRule("");}} disabled={busy}/></label>
          <label>Saved difficulty<select aria-label="Saved difficulty" value={chosenRule} onChange={e=>setChosenRule(e.target.value)} disabled={busy}>
            <option value="">Select a saved rule</option>
            {found.map(rule=><option key={rule.rule_id} value={rule.rule_id}>{activityLinkTitle(rule.rule_name,rule.category)} · {rule.difficulty} → {rule.target_name??(categories[rule.category]??rule.category)}</option>)}
          </select></label>
        </div>
        {selectedRule&&<RewardPreview rule={selectedRule}/>}
        <button type="button" disabled={busy||!selectedRule} onClick={()=>void onPreviewLink(r,chosenRule,"link")}>Save preview link</button>
      </>}
    </details>}
    <details className="destiny-advanced"><summary>PGCR signature</summary><small>Reference {r.reference_hash||"—"} · Director {r.director_hash||"—"} · Mode {r.mode} · {detected&&<>Difficulty: {detected} · </>}Tier {r.tier??"unknown"}</small></details>
  </article>;
}
export default function DestinyTrackerStatus({onReviewRule,onConfigureActivity,onRulesChanged,onLinkPatrol}:{onReviewRule:(name:string)=>void;onConfigureActivity:(seed:TrackerActivitySeed)=>void;onRulesChanged:()=>Promise<void>;onLinkPatrol:(instance:string)=>void}){
  const [data,setData]=useState<Status|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const [query,setQuery]=useState(""),[selected,setSelected]=useState("");
  const refresh=useCallback(async(instance:string,signal?:AbortSignal)=>{
    setBusy(true);setError("");
    try{
      const response=await fetch("/api/dev/destiny-tracker/status"+(instance?"?instance="+encodeURIComponent(instance):""),{signal,credentials:"include",cache:"no-store"});
      const result=await response.json();
      if(!response.ok)throw Error(result.error||"Unable to load tracker status");
      if(!signal?.aborted){setData(result);setSelected(instance);}
    }catch(error){if(!signal?.aborted)setError(error instanceof Error?error.message:"Tracker unavailable");}
    finally{if(!signal?.aborted)setBusy(false);}
  },[]);
  const savePreviewLink:PreviewLinkAction=async(report,ruleId,action)=>{
    if(busy)return;
    setBusy(true);setError("");
    try{
      const response=await fetch("/api/dev/destiny-tracker/preview-link",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"include",
        body:JSON.stringify({action,instance:report.instance,membership:report.membership,ruleId})});
      const result=await response.json();
      if(!response.ok||result.payoutsEnabled!==false)throw Error(result.error||"Unable to save preview link");
      await refresh(selected);
    }catch(error){setError(error instanceof Error?error.message:"Unable to save preview link");}
    finally{setBusy(false);}
  };
  const assignSignature:AssignAction=async(report,ruleId)=>{
    if(busy)return;
    setBusy(true);setError("");
    try{
      const response=await fetch("/api/dev/destiny-tracker/assign-signature",{method:"POST",headers:{"Content-Type":"application/json"},credentials:"include",
        body:JSON.stringify({instance:report.instance,membership:report.membership,ruleId})});
      const result=await response.json();
      if(!response.ok||result.payoutsEnabled!==false)throw Error(result.error||"Unable to assign signature");
      await onRulesChanged();
      await refresh(selected);
    }catch(error){setError(error instanceof Error?error.message:"Unable to assign signature");}
    finally{setBusy(false);}
  };
  useEffect(()=>{const controller=new AbortController();void refresh("",controller.signal);return()=>controller.abort();},[refresh]);
  return <section aria-label="External tracker status">
    <div className="destiny-link-controls"><h3>Python tracker</h3><button type="button" disabled={busy} onClick={()=>void refresh(selected)}>{busy?"Refreshing…":"Refresh"}</button></div>
    {error&&<p className="destiny-link-error" role="alert">{error}</p>}
    {!data?<p>Loading tracker status…</p>:<>
      <p className="destiny-link-muted">{data.configured?"Authentication configured":"Tracker secret not configured"} · {data.externalOnly?"Account page reads tracker data":"Legacy scanner remains available"} · Evidence only · actual rewards managed in Beta payouts</p>
      <p className={data.health?.lastContact&&Date.now()-data.health.lastContact<300000?"destiny-link-notice":"destiny-link-muted"}>{data.health?.lastContact&&Date.now()-data.health.lastContact<300000?"Collector connected":"No recent collector contact"} · Last contact: {timestamp(data.health?.lastContact??null)}. Individual account syncs below indicate actual verification progress.</p>
      {data.previewLinksEnabled?<p className="destiny-link-muted">{data.previewRules?.length??0} saved difficulty rules available for PGCR preview linking.</p>:<p className="destiny-link-error">The new PGCR preview linking API is not deployed yet. Refresh after Beta deployment completes.</p>}
      {data.signatureAssignmentEnabled!==true&&<p className="destiny-link-error">The new tier assignment API is not active yet. Refresh once the latest Beta deployment completes.</p>}
      <h3>Enrolled accounts</h3>
      {!data.accounts.length&&<p>No accounts enrolled yet. Start the tracker to enroll eligible linked Beta accounts.</p>}
      {data.accounts.map(a=><div className="destiny-link-row" key={a.membership}>
        <div><strong>Membership {a.membership}</strong><small>{a.characters} characters · Last successful sync: {timestamp(a.synced)}</small><small>Last attempt: {timestamp(a.attempted)} · Prospective eligibility: {timestamp(a.eligible_from)}</small>{a.error&&<small className="destiny-link-error">{a.error}</small>}</div>
        <span>{a.attempted&&Date.now()-a.attempted<300000?"Recently seen":a.attempted?"Offline / waiting":"Pending"}</span>
      </div>)}
      <h3 style={{marginTop:20}}>{selected?"PGCR "+selected:"Recent PGCR evidence"}</h3>
      <form className="destiny-link-controls destiny-tracker-search" onSubmit={e=>{e.preventDefault();const value=query.trim();if(!/^[1-9]\d{0,19}$/.test(value)){setError("Enter a valid PGCR ID.");return;}void refresh(value);}}>
        <input aria-label="PGCR ID" inputMode="numeric" placeholder="Find PGCR by ID" value={query} onChange={e=>setQuery(e.target.value)}/>
        <button type="submit" disabled={busy||!query.trim()}>Find report</button>
        {selected&&<button type="button" disabled={busy} onClick={()=>{setQuery("");void refresh("");}}>Recent reports</button>}
      </form>
      {!data.recent.length&&<p>{selected?"No stored evidence for this PGCR yet.":"No evidence received yet."}</p>}
      {data.recent.map(r=><EvidenceRow key={r.membership+":"+r.instance} r={r} onReviewRule={onReviewRule} previewRules={data.previewRules??[]} previewLinksEnabled={data.previewLinksEnabled===true} busy={busy} onPreviewLink={savePreviewLink} signatureAssignmentEnabled={data.signatureAssignmentEnabled===true} onAssign={assignSignature} onConfigureActivity={onConfigureActivity} onLinkPatrol={onLinkPatrol}/>)}
    </>}
  </section>;
}
