import {useEffect,useState} from "react";

type Report={membership:string;instance:string;period:string;activity_name:string|null;reference_hash:string;director_hash:string;completed:number;destination:string|null;credited_destination:string|null;seconds:number|null;cycles:number|null;reason:string|null};
type Link={reference_hash:string;director_hash:string;destination:string;activity_name:string|null;source_instance:string};
type Status={destinations:{source:string;name:string}[];reports:Report[];links:Link[];verificationConfigured:boolean};
const endpoint="/api/dev/destiny-tracker/";
const key=(r:Report)=>r.membership+":"+r.instance;

export default function PatrolDestinationManager({initialInstance=""}:{initialInstance?:string}){
 const [data,setData]=useState<Status|null>(null),[search,setSearch]=useState(initialInstance),[instance,setInstance]=useState(initialInstance);
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [drafts,setDrafts]=useState<Record<string,string>>({});
 async function load(id:string){
   const response=await fetch(endpoint+"patrols"+(id?"?instance="+encodeURIComponent(id):""),{cache:"no-store"});
   const result=await response.json();if(!response.ok)throw Error(result.error||"Unable to load patrols");
   setData(result);setDrafts({});
 }
 async function run(id:string,operation?:string,body?:object){
   setBusy(true);setError("");setNotice("");
   try{
     if(operation){
       const response=await fetch(endpoint+operation,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
       const result=await response.json();if(!response.ok)throw Error(result.error||"Unable to update patrols");
       setNotice(operation==="patrol-verify"?`Verified ${result.credited} of ${result.processed} queued patrols.`:body&&"action" in body&&body.action==="unlink"?"Patrol mapping removed. Existing credits retained.":"Patrol destination saved. Eligible historical reports are queued for verification.");
     }
     await load(id);setInstance(id);setSearch(id);
   }catch(e){setError(e instanceof Error?e.message:"Unable to load patrols");}finally{setBusy(false);}
 }
 useEffect(()=>{void run(initialInstance);},[initialInstance]);
 const label=(source:string|null)=>data?.destinations.find(d=>d.source===source)?.name??source??"Unlinked";
 return <section aria-label="Patrol destination mapping">
   <h3>Patrol destinations</h3>
   <p className="destiny-link-muted">Only Patrol PGCRs count. Each full 2 minutes of verified participant playtime earns one bonus crate cycle, including incomplete patrols from December 18 onward. Credits are for the owner exploration simulator only; no live loot is paid.</p>
   <form className="destiny-link-controls" onSubmit={e=>{e.preventDefault();void run(search.trim());}}>
     <input aria-label="PGCR ID" placeholder="Find patrol by PGCR ID" inputMode="numeric" value={search} onChange={e=>setSearch(e.target.value)}/>
     <button disabled={busy} type="submit">Find patrol</button>
     <button disabled={busy} type="button" onClick={()=>void run("")}>Recent patrols</button>
     <button disabled={busy} type="button" onClick={()=>void run(instance)}>Refresh</button>
     <button disabled={busy||!data?.verificationConfigured} type="button" onClick={()=>void run(instance,"patrol-verify",instance?{instance}:{})}>Verify {instance?"PGCR":"queued patrols"}</button>
   </form>
   {error&&<p role="alert" className="destiny-link-error">{error}</p>}
   {notice&&<p role="status" className="destiny-link-notice">{notice}</p>}
   {data&&!data.verificationConfigured&&<p className="destiny-link-error">Bungie verification is not configured.</p>}
   {!data&&!error&&<p>Loading patrol reports…</p>}
   {data?.reports.length===0&&<p>No stored patrol PGCRs found.</p>}
   {data?.reports.map(r=><article className="destiny-tracker-evidence" key={key(r)}>
     <div className="destiny-link-row"><div><strong>{r.activity_name||"Patrol"}</strong><small>{new Date(r.period).toLocaleString()} · {r.completed?"Completed":"Incomplete"} · {r.membership} · <a href={"https://www.bungie.net/en/PGCR/"+r.instance} target="_blank" rel="noreferrer">View PGCR</a></small><small>Reference {r.reference_hash||"—"} · Director {r.director_hash||"—"}</small></div><span className="destiny-link-muted">{label(r.destination)}</span></div>
     <div className="destiny-link-controls"><select aria-label="Patrol destination" disabled={busy} value={drafts[key(r)]??r.destination??""} onChange={e=>setDrafts(current=>({...current,[key(r)]:e.target.value}))}><option value="">Select destination</option>{data.destinations.map(d=><option key={d.source} value={d.source}>{d.name}</option>)}</select>
     <button type="button" disabled={busy||!(drafts[key(r)]??r.destination)} onClick={()=>void run(instance,"patrol-link",{action:"link",membership:r.membership,instance:r.instance,destination:drafts[key(r)]??r.destination})}>Save destination</button>
     {r.destination&&<button type="button" disabled={busy} onClick={()=>void run(instance,"patrol-link",{action:"unlink",membership:r.membership,instance:r.instance})}>Unlink</button>}</div>
     <small className={r.seconds!==null?"destiny-link-notice":"destiny-link-muted"}>{r.seconds!==null?`${Math.floor(r.seconds/60)}m ${r.seconds%60}s verified · ${r.cycles} bonus cycles · ${label(r.credited_destination)}`:Date.parse(r.period)<Date.parse("2026-12-17T23:00:00Z")?"Before cutoff":r.destination?r.reason?"Verification pending · "+r.reason.replace(/_/g," "):"Awaiting verification":"Link a destination to begin"}</small>
   </article>)}
   {data&&<details className="destiny-advanced"><summary>Saved patrol mappings ({data.links.length})</summary>{data.links.map(l=><div className="destiny-link-row" key={l.reference_hash+":"+l.director_hash}><div><strong>{l.activity_name??"Patrol"} → {label(l.destination)}</strong><small>{l.reference_hash} / {l.director_hash}</small></div><button type="button" disabled={busy} onClick={()=>void run(l.source_instance)}>Inspect mapping</button></div>)}</details>}
 </section>;
}
