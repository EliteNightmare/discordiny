import {useEffect,useRef,useState} from "react";
import {ARMORY_SETS} from "../../shared/armory-sets";
import {ARMORY_UNDETERMINED,ARMORY_OBJECTIVE_MAX_LENGTH,ARMORY_SUGGESTION_MAX_LENGTH,type ArmoryObjectiveOverview,type ArmorySuggestionPage,type ArmorySuggestion} from "../../shared/armory-objectives";
import "./ArmoryObjectivePlanner.css";

const BASE="/api/game/armory/objectives";
async function request<T>(path:string,init?:RequestInit):Promise<T>{
  const response=await fetch(BASE+path,{credentials:"include",...init});
  const data=await response.json();
  if(!response.ok)throw Error(data.error||"Unable to load objectives");
  return data as T;
}
const problem=(error:unknown)=>error instanceof Error?error.message:"Something went wrong. Please retry.";
export default function ArmoryObjectivePlanner({onClose,onOverview}:{onClose:()=>void;onOverview:(data:ArmoryObjectiveOverview)=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [overview,setOverview]=useState<ArmoryObjectiveOverview|null>(null);
  const [selected,setSelected]=useState<string>(ARMORY_SETS[0].id);
  const [filter,setFilter]=useState("");
  const [thread,setThread]=useState<ArmorySuggestionPage|null>(null);
  const [draft,setDraft]=useState("");
  const [official,setOfficial]=useState("");
  const [busy,setBusy]=useState(false);
  const [threadLoading,setThreadLoading]=useState(true);
  const [overviewError,setOverviewError]=useState("");
  const [error,setError]=useState("");
  const [refresh,setRefresh]=useState(0);
  const [mobileThread,setMobileThread]=useState(false);
  const set=ARMORY_SETS.find(item=>item.id===selected)!;
  const objective=overview?.objectives[selected]??ARMORY_UNDETERMINED;
  const defined=objective!==ARMORY_UNDETERMINED;
  const list=ARMORY_SETS.filter(item=>(item.rank+" "+item.set+" "+item.source).toLowerCase().includes(filter.trim().toLowerCase()));
  useEffect(()=>{
    const node=dialog.current;if(!node)return;
    const previouslyFocused=document.activeElement as HTMLElement|null;
    node.showModal();
    return()=>{node.close();previouslyFocused?.focus();};
  },[]);
  useEffect(()=>{
    const ctrl=new AbortController();setOverviewError("");
    request<ArmoryObjectiveOverview>("",{signal:ctrl.signal}).then(data=>{if(!ctrl.signal.aborted){setOverview(data);onOverview(data);}}).catch(e=>{if(!ctrl.signal.aborted)setOverviewError(problem(e));});
    return()=>ctrl.abort();
  },[onOverview,refresh]);
  useEffect(()=>{setOfficial(defined?objective:"");},[selected,objective,defined]);
  useEffect(()=>{
    const ctrl=new AbortController();
    setThread(null);setThreadLoading(true);setError("");setDraft("");
    request<ArmorySuggestionPage>("/"+selected+"/suggestions",{signal:ctrl.signal}).then(data=>{if(!ctrl.signal.aborted){setThread(data);updateCount(selected,data.total);}}).catch(e=>{if(!ctrl.signal.aborted)setError(problem(e));}).finally(()=>{if(!ctrl.signal.aborted)setThreadLoading(false);});
    return()=>ctrl.abort();
  },[selected,refresh]);
  function updateCount(setId:string,total:number){
    setOverview(old=>old?{...old,suggestionCounts:{...old.suggestionCounts,[setId]:total}}:old);
  }
  async function submitSuggestion(){
    if(!overview||!draft.trim()||busy||threadLoading)return;
    setBusy(true);setError("");
    try{
      const data=await request<{message:ArmorySuggestion;total:number}>("/"+selected+"/suggestions",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({message:draft})});
      setThread(old=>({messages:[data.message,...(old?.messages??[])],nextBefore:old?.nextBefore??null,total:data.total}));updateCount(selected,data.total);setDraft("");
    }catch(e){setError(problem(e));}finally{setBusy(false);}
  }
  async function saveObjective(value:string){
    if(!overview?.canEdit||busy)return;
    setBusy(true);setError("");
    try{
      const data=await request<{objective:string}>("/"+selected,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({objective:value})});
      const next={...overview,objectives:{...overview.objectives,[selected]:data.objective}};
      setOverview(next);onOverview(next);setOfficial(data.objective===ARMORY_UNDETERMINED?"":data.objective);
    }catch(e){setError(problem(e));}finally{setBusy(false);}
  }
  async function older(){
    if(!thread?.nextBefore||busy)return;
    setBusy(true);setError("");
    try{const data=await request<ArmorySuggestionPage>("/"+selected+"/suggestions?before="+thread.nextBefore);setThread(old=>({messages:[...(old?.messages??[]),...data.messages],nextBefore:data.nextBefore,total:data.total}));updateCount(selected,data.total);}catch(e){setError(problem(e));}finally{setBusy(false);}
  }
  async function remove(id:number){
    if(busy)return;
    setBusy(true);setError("");
    try{const data=await request<{ok:boolean;total:number}>("/"+selected+"/suggestions/"+id,{method:"DELETE"});setThread(old=>old?{...old,messages:old.messages.filter(m=>m.id!==id),total:data.total}:old);updateCount(selected,data.total);}catch(e){setError(problem(e));}finally{setBusy(false);}
  }
  return <dialog ref={dialog} className="armory-planner" aria-labelledby="armory-planner-title" onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===dialog.current)onClose();}}>
    <div className="armory-planner-shell">
      <header className="armory-planner-header"><div><small>ARMORY / BETA</small><h2 id="armory-planner-title">Armory Suggestions</h2><p>Suggest objectives for future armor evolutions. Planning only.</p></div><button type="button" className="armory-planner-close" aria-label="Close objective planner" onClick={onClose}>×</button></header>
      {overviewError&&<div role="alert" className="armory-planner-error">{overviewError} <button type="button" onClick={()=>setRefresh(v=>v+1)}>Retry</button></div>}
      <div className={"armory-planner-layout"+(mobileThread?" thread-open":"")}>
        <aside className="armory-planner-directory"><div className="armory-planner-list-top"><span>{overview?Object.values(overview.objectives).filter(o=>o!==ARMORY_UNDETERMINED).length+" / 50 objectives determined":"50 armor sets"}</span><input aria-label="Search armor sets" type="search" placeholder="Find a set…" value={filter} onChange={e=>setFilter(e.target.value)}/></div>
          <div className="armory-planner-list">{list.map(item=>{const assigned=overview?.objectives[item.id],count=overview?.suggestionCounts?.[item.id];return <button type="button" key={item.id} disabled={busy} className={selected===item.id?"active":""} aria-pressed={selected===item.id} onClick={()=>{setSelected(item.id);setMobileThread(true);}}><span className="armory-planner-rank">{item.rank}</span><span className="armory-planner-set-name"><strong>{item.set}</strong><small>{item.source}</small></span><span className="armory-planner-list-meta"><span className={"armory-planner-state"+(assigned&&assigned!==ARMORY_UNDETERMINED?" assigned":"")}>{!overview?"—":assigned===ARMORY_UNDETERMINED?"UNDETERMINED":"SET"}</span><span className={"armory-suggestion-count"+(count?" has-suggestions":"")} title={count===undefined?"Loading suggestion count":count+" "+(count===1?"suggestion":"suggestions")}>{count===undefined?"—":count+" "+(count===1?"suggestion":"suggestions")}</span></span></button>;})}{!list.length&&<p>No matching armor sets.</p>}</div>
        </aside>
        <section className="armory-planner-thread">
          <button type="button" className="armory-planner-back" disabled={busy} onClick={()=>setMobileThread(false)}>‹ All armor sets</button>
          <div className="armory-planner-set-heading"><div><small>RANK {set.rank} · {set.source}</small><h3>{set.set}</h3></div><button type="button" aria-label="Refresh objectives and suggestions" disabled={busy||threadLoading} onClick={()=>setRefresh(v=>v+1)}>↻</button></div>
          <div className={"armory-planner-official"+(defined?" assigned":"")}><small>OFFICIAL OBJECTIVE</small><strong>{overview?objective:"Loading…"}</strong>{overview?.canEdit&&<form onSubmit={e=>{e.preventDefault();void saveObjective(official);}}><textarea aria-label="Official objective" placeholder="Write the final objective…" value={official} maxLength={ARMORY_OBJECTIVE_MAX_LENGTH} onChange={e=>setOfficial(e.target.value)}/><div className="armory-planner-actions"><button type="button" disabled={busy||!defined} onClick={()=>void saveObjective("")}>Reset to undetermined</button><button type="submit" className="primary" disabled={busy||official.trim()===(defined?objective:"")}>Save objective</button></div></form>}</div>
          <h4>Community suggestions {overview?.suggestionCounts?.[selected]!==undefined&&<span className="armory-suggestion-heading-count">({overview.suggestionCounts[selected]})</span>}</h4>
          {error&&<p role="alert" className="armory-planner-error">{error}</p>}
          <div className="armory-planner-messages" aria-live="polite">
            {threadLoading?<p>Loading suggestions…</p>:thread?.messages.length?thread.messages.map(msg=><article key={msg.id} className="armory-planner-message"><div><strong>{msg.author}</strong><time dateTime={msg.createdAt}>{new Date(msg.createdAt).toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"})}</time>{msg.canDelete&&<button type="button" title="Delete suggestion" aria-label="Delete suggestion" disabled={busy} onClick={()=>void remove(msg.id)}>×</button>}</div><p>{msg.message}</p></article>):<p>{thread?"No suggestions yet. Be the first to suggest one.":"Unable to load suggestions."}</p>}
            {thread?.nextBefore&&<button type="button" disabled={busy} onClick={()=>void older()}>Load older suggestions</button>}
          </div>
          <form className="armory-planner-compose" onSubmit={e=>{e.preventDefault();void submitSuggestion();}}><textarea aria-label="Your suggestion" placeholder="Suggest an objective for this set…" value={draft} maxLength={ARMORY_SUGGESTION_MAX_LENGTH} onChange={e=>setDraft(e.target.value)}/><button type="submit" className="primary" disabled={busy||threadLoading||!overview||!thread||!draft.trim()}>Post suggestion</button></form>
        </section>
      </div>
    </div>
  </dialog>;
}
