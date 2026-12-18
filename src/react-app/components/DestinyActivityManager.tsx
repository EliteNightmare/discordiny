import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import BungieApi, { type BungieLinkChoice } from "../pages/BungieApi";
import "./DestinyActivityManager.css";

type Category = "infiltration"|"showdown"|"crawl"|"dungeon"|"raid"|"exploration"|"daily_showdown";
const LABELS: Record<Category,string> = {
  infiltration:"Infiltration", showdown:"Showdown", crawl:"Crawl", dungeon:"Dungeon",
  raid:"Raid", exploration:"Exploration", daily_showdown:"Daily Showdown"
};
type Policy = {category:Category;multiplier:number;rolls:number;fresh:boolean};
type Mapping = {hash:string;name:string;bungie_category:string;category:Category;activity_id:string|null;updated_at:string};
type Target = {id:string;name:string;source:string};
type Config = {targets:Record<Category,Target[]>;mappings:Mapping[];policies:Policy[];payoutsEnabled:boolean};

export default function DestinyActivityManager({onClose}:{onClose:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const editor=useRef<HTMLElement>(null);
  const [config,setConfig]=useState<Config|null>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [tab,setTab]=useState<"browse"|"saved"|"settings">("browse");
  const [selected,setSelected]=useState<BungieLinkChoice|null>(null);
  const [category,setCategory]=useState<Category|"">("");
  const [activityId,setActivityId]=useState("");
  const [search,setSearch]=useState("");
  const [policyDraft,setPolicyDraft]=useState<Policy[]>([]);
  useEffect(()=>{
    const el=dialog.current;if(el&&!el.open)el.showModal();
    const controller=new AbortController();
    fetch("/api/dev/destiny-links",{signal:controller.signal}).then(async res=>{
      const data=await res.json();if(!res.ok)throw Error(data.error||"Unable to load mappings");
      if(!controller.signal.aborted){setConfig(data);setPolicyDraft(data.policies);}
    }).catch(e=>{if(!controller.signal.aborted)setError(String(e.message??e));});
    return()=>controller.abort();
  },[]);
  useEffect(()=>{if(selected)editor.current?.scrollIntoView({block:"nearest"});},[selected]);
  const linkedHashes=useMemo(()=>new Set(config?.mappings.map(m=>m.hash)??[]),[config]);
  function pick(row:BungieLinkChoice){
    const existing=config?.mappings.find(m=>m.hash===row.hash);
    setSelected(row);setCategory(existing?.category??(row.category==="Raids"?"raid":row.category==="Dungeons"?"dungeon":""));
    setActivityId(existing?.activity_id??"");setError("");setNotice("");
  }
  async function write(body:Record<string,unknown>,message:string){
    if(busy)return false;setBusy(true);setError("");setNotice("");
    try{
      const res=await fetch("/api/dev/destiny-links",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      const next=await res.json();if(!res.ok)throw Error(next.error||"Save failed");
      setConfig(next);setNotice(message);return true;
    }catch(e){setError(e instanceof Error?e.message:String(e));return false;}
    finally{setBusy(false);}
  }
  const matches=config?.mappings.filter(m=>[m.name,m.hash,LABELS[m.category],m.bungie_category,config.targets[m.category]?.find(t=>t.id===m.activity_id)?.name??""].join(" ").toLowerCase().includes(search.toLowerCase()))??[];
  const policy=category?config?.policies.find(p=>p.category===category):undefined;
  const chooseTabs=(next:typeof tab)=>{setTab(next);setSelected(null);setNotice("");setError("");};
  return createPortal(<dialog ref={dialog} className="destiny-link-dialog" aria-labelledby="destiny-link-title" onCancel={e=>{e.preventDefault();onClose();}}>
    <header className="destiny-link-header"><div><h2 id="destiny-link-title">Destiny 2 Activity Linking</h2><p>Owner tools · Beta · Automatic payouts disabled</p></div><button type="button" className="destiny-link-close" aria-label="Close activity linking" onClick={onClose}>×</button></header>
    <div className="destiny-link-body">
      {error&&<p className="destiny-link-error" role="alert">{error}</p>}
      {notice&&<p className="destiny-link-notice" role="status">{notice}</p>}
      {!config?<p>{error?"Close and reopen the window to retry.":"Loading activity configuration…"}</p>:<>
        <nav className="destiny-link-tabs" aria-label="Activity linking sections">
          <button type="button" aria-pressed={tab==="browse"} onClick={()=>chooseTabs("browse")} disabled={busy}>Detected activities</button>
          <button type="button" aria-pressed={tab==="saved"} onClick={()=>chooseTabs("saved")} disabled={busy}>Saved links ({config.mappings.length})</button>
          <button type="button" aria-pressed={tab==="settings"} onClick={()=>chooseTabs("settings")} disabled={busy}>Category rewards</button>
        </nav>
        {selected&&<section ref={editor} className="destiny-link-editor" aria-label="Edit activity mapping">
          <h3>{selected.name}</h3><p className="destiny-link-muted">{selected.category} · Hash {selected.hash}</p>
          <div className="destiny-link-fields">
            <label>Discordiny category<select value={category} disabled={busy} onChange={e=>{setCategory(e.target.value as Category|"");setActivityId("");}}><option value="">Select category</option>{Object.entries(LABELS).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
            <label>Discordiny activity<select value={activityId} disabled={!category||busy} onChange={e=>setActivityId(e.target.value)}><option value="">General category (shared weapon pool)</option>{category&&config.targets[category].map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          </div>
          {policy&&<p className="destiny-link-muted">{policy.multiplier}× {category==="raid"?"featured raid":"normal category"} rewards · {policy.rolls} weapon roll attempts · {policy.fresh?"Fresh clear required":"Completed activity required"}. {activityId?"Specific weapon pool.":"All weapon pools in this category."}</p>}
          <div className="destiny-link-controls"><button type="button" disabled={!category||busy} onClick={async()=>{if(await write({action:"link",hash:selected.hash,name:selected.name,bungieCategory:selected.category,category,activityId:activityId||null},"Activity mapping saved."))setSelected(null);}}>{busy?"Saving…":"Save mapping"}</button><button type="button" disabled={busy} onClick={()=>setSelected(null)}>Cancel</button></div>
        </section>}
        {tab==="browse"&&<BungieApi picker={{onPick:pick,linkedHashes}}/>}
        {tab==="saved"&&<section>
          <div className="destiny-link-controls"><input aria-label="Search saved links" placeholder="Search saved mappings" value={search} onChange={e=>setSearch(e.target.value)}/></div>
          {!matches.length&&<p>No saved mappings match.</p>}
          {matches.map(m=><div key={m.hash} className="destiny-link-row"><div><strong>{m.name}</strong><small>{m.bungie_category} · {m.hash}</small><small>{LABELS[m.category]} → {config.targets[m.category].find(t=>t.id===m.activity_id)?.name??"General category"}</small></div><div className="destiny-link-controls"><button type="button" disabled={busy} onClick={()=>pick({hash:m.hash,name:m.name,category:m.bungie_category})}>Edit</button><button type="button" disabled={busy} onClick={async()=>{if(await write({action:"remove",hash:m.hash},"Mapping removed.")&&selected?.hash===m.hash)setSelected(null);}}>Remove</button></div></div>)}
        </section>}
        {tab==="settings"&&<section>
          <p>Reward settings apply to both specific and general mappings. Raid multipliers use the featured raid reward basis. Other categories use their normal completion reward basis. Vanguard is excluded.</p>
          {policyDraft.map(p=><form key={p.category} className="destiny-policy" onSubmit={async e=>{e.preventDefault();await write({action:"policy",...p},LABELS[p.category]+" settings saved.");}}>
            <h3>{LABELS[p.category]}</h3>
            <div className="destiny-link-fields">
              <label>Reward multiplier<input type="number" min="0" max="100" step="any" required value={Number.isNaN(p.multiplier)?"":p.multiplier} onChange={e=>setPolicyDraft(old=>old.map(x=>x.category===p.category?{...x,multiplier:e.target.valueAsNumber}:x))}/></label>
              <label>Weapon roll attempts<input type="number" min="0" max="20" step="1" required value={Number.isNaN(p.rolls)?"":p.rolls} onChange={e=>setPolicyDraft(old=>old.map(x=>x.category===p.category?{...x,rolls:e.target.valueAsNumber}:x))}/></label>
              <label className="destiny-link-check"><input type="checkbox" checked={p.fresh} onChange={e=>setPolicyDraft(old=>old.map(x=>x.category===p.category?{...x,fresh:e.target.checked}:x))}/> Require fresh completion</label>
              <button type="submit" disabled={busy}>Save settings</button>
            </div>
          </form>)}
        </section>}
      </>}
    </div>
  </dialog>,document.body);
}
