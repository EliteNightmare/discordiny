import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import BungieApi, { type BungieLinkChoice } from "../pages/BungieApi";
import "./DestinyActivityManager.css";

type Category = "infiltration"|"showdown"|"crawl"|"dungeon"|"raid"|"daily_showdown";
const LABELS: Record<Category,string> = {
  infiltration:"Infiltration", showdown:"Showdown", crawl:"Crawl", dungeon:"Dungeon",
  raid:"Raid", daily_showdown:"Daily Showdown"
};
type Rewards = {multiplier:number;rolls:number;fresh:boolean;featured:boolean};
type Mapping = Rewards & {hash:string;tier:number|null;name:string;bungie_category:string;category:Category;activity_id:string|null;updated_at:string};
type Target = {id:string;name:string;source:string};
type Config = {targets:Record<Category,Target[]>;mappings:Mapping[];payoutsEnabled:boolean};
const defaults=(category:Category|""):Rewards=>({multiplier:category==="raid"?2:1,rolls:category==="raid"?2:1,fresh:category==="raid"||category==="dungeon",featured:category==="raid"});
const tierLabel=(tier:number|null)=>tier===null?"Any difficulty (fallback)":"PGCR tier "+tier;
const ruleKey=(m:Mapping)=>m.hash+":"+(m.tier??"any");
const rewardLabel=(m:Mapping)=>m.multiplier+"× "+(m.featured?"featured":"normal")+" rewards · "+m.rolls+" weapon rolls · "+(m.fresh?"Fresh clear":"Completion");

export default function DestinyActivityManager({onClose}:{onClose:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const editor=useRef<HTMLElement>(null);
  const [config,setConfig]=useState<Config|null>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [tab,setTab]=useState<"browse"|"saved">("browse");
  const [selected,setSelected]=useState<BungieLinkChoice|null>(null);
  const [category,setCategory]=useState<Category|"">("");
  const [activityId,setActivityId]=useState("");
  const [search,setSearch]=useState("");
  const [rewards,setRewards]=useState<Rewards>(defaults(""));
  const [tier,setTier]=useState("");
  const [editingKey,setEditingKey]=useState<string|null>(null);
  useEffect(()=>{
    const el=dialog.current;if(el&&!el.open)el.showModal();
    const controller=new AbortController();
    fetch("/api/dev/destiny-links",{signal:controller.signal}).then(async res=>{
      const data=await res.json();if(!res.ok)throw Error(data.error||"Unable to load mappings");
      if(!controller.signal.aborted)setConfig(data);
    }).catch(e=>{if(!controller.signal.aborted)setError(String(e.message??e));});
    return()=>controller.abort();
  },[]);
  useEffect(()=>{if(selected)editor.current?.scrollIntoView({block:"nearest"});},[selected]);
  const linkedHashes=useMemo(()=>new Set(config?.mappings.map(m=>m.hash)??[]),[config]);
  function pick(row:BungieLinkChoice, existing?:Mapping|null){
    const mapping=existing===undefined?config?.mappings.find(m=>m.hash===row.hash):existing;
    const target=mapping?.category??(row.category==="Raids"?"raid":row.category==="Dungeons"?"dungeon":"");
    setSelected(row);setCategory(target);setActivityId(mapping?.activity_id??"");
    setRewards(mapping?{multiplier:mapping.multiplier,rolls:mapping.rolls,fresh:mapping.fresh,featured:mapping.featured}:defaults(target));
    setTier(mapping?.tier==null?"":String(mapping.tier));setEditingKey(mapping?ruleKey(mapping):null);
    setError("");setNotice("");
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
  const matches=config?.mappings.filter(m=>[m.name,m.hash,LABELS[m.category],m.bungie_category,tierLabel(m.tier),config.targets[m.category]?.find(t=>t.id===m.activity_id)?.name??""].join(" ").toLowerCase().includes(search.toLowerCase()))??[];
  const related=config?.mappings.filter(m=>m.hash===selected?.hash)??[];
  const tierValue=tier.trim()===""?null:Number(tier);
  const tierValid=tierValue===null||(Number.isInteger(tierValue)&&tierValue>=0&&tierValue<=2147483647);
  const duplicate=related.some(m=>m.tier===tierValue&&ruleKey(m)!==editingKey);
  const rewardValid=Number.isFinite(rewards.multiplier)&&rewards.multiplier>=0&&rewards.multiplier<=100&&Number.isInteger(rewards.rolls)&&rewards.rolls>=0&&rewards.rolls<=20;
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
        </nav>
        <p className="destiny-link-muted">Set rewards per activity or difficulty variant. Vanguard and time-based Exploration rewards are deferred.</p>
        {selected&&<section ref={editor} className="destiny-link-editor" aria-label="Edit activity mapping">
          <h3>{selected.name}</h3><p className="destiny-link-muted">{selected.category} · Hash {selected.hash}</p>
          {!!related.length&&<div className="destiny-link-controls">
            {related.map(m=><button key={ruleKey(m)} type="button" disabled={busy} aria-pressed={editingKey===ruleKey(m)} onClick={()=>pick(selected,m)}>{tierLabel(m.tier)}</button>)}
            <button type="button" disabled={busy} aria-pressed={editingKey===null} onClick={()=>pick(selected,null)}>Add difficulty rule</button>
          </div>}
          <div className="destiny-link-fields">
            <label>PGCR difficulty tier (optional)<input type="number" min="0" max="2147483647" step="1" value={tier} placeholder="Any difficulty" disabled={busy||editingKey!==null} onChange={e=>setTier(e.target.value)}/></label>
            <label>Discordiny activity type<select value={category} disabled={busy} onChange={e=>{const next=e.target.value as Category|"";setCategory(next);setActivityId("");setRewards(defaults(next));}}><option value="">Select type</option>{Object.entries(LABELS).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
            <label>Discordiny activity<select value={activityId} disabled={!category||busy} onChange={e=>setActivityId(e.target.value)}><option value="">General category (shared weapon pool)</option>{category&&config.targets[category].map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          </div>
          <p className="destiny-link-muted">Leave the tier blank for a fallback rule. Enter an exact Bungie PGCR tier only if the same hash is used for multiple difficulties. Tier-specific rules will take priority.</p>
          {category&&<>
            <h3>Individual completion rewards</h3>
            <div className="destiny-link-fields">
              {(category==="raid"||category==="dungeon")&&<label>Reward basis<select value={rewards.featured?"featured":"normal"} disabled={busy} onChange={e=>setRewards(old=>({...old,featured:e.target.value==="featured"}))}><option value="normal">Normal</option><option value="featured">Featured</option></select></label>}
              <label>Reward multiplier<input type="number" min="0" max="100" step="any" disabled={busy} value={Number.isNaN(rewards.multiplier)?"":rewards.multiplier} onChange={e=>setRewards(old=>({...old,multiplier:e.target.valueAsNumber}))}/></label>
              <label>Weapon roll attempts<input type="number" min="0" max="20" step="1" disabled={busy} value={Number.isNaN(rewards.rolls)?"":rewards.rolls} onChange={e=>setRewards(old=>({...old,rolls:e.target.valueAsNumber}))}/></label>
              <label className="destiny-link-check"><input type="checkbox" checked={rewards.fresh} disabled={busy} onChange={e=>setRewards(old=>({...old,fresh:e.target.checked}))}/> Require fresh completion</label>
            </div>
            <p className="destiny-link-muted">{activityId?"Specific activity weapon pool.":"All weapon pools in this activity type."} Settings apply only to this rule.</p>
          </>}
          {duplicate&&<p className="destiny-link-error">A rule for this hash and difficulty already exists. Select it above to edit.</p>}
          <div className="destiny-link-controls"><button type="button" disabled={!category||busy||!tierValid||!rewardValid||duplicate} onClick={async()=>{if(await write({action:"link",hash:selected.hash,tier:tierValue,name:selected.name,bungieCategory:selected.category,category,activityId:activityId||null,...rewards},"Activity rewards saved."))setSelected(null);}}>{busy?"Saving…":"Save activity rewards"}</button><button type="button" disabled={busy} onClick={()=>setSelected(null)}>Cancel</button></div>
        </section>}
        {tab==="browse"&&<BungieApi picker={{onPick:pick,linkedHashes}}/>}
        {tab==="saved"&&<section>
          <div className="destiny-link-controls"><input aria-label="Search saved links" placeholder="Search saved mappings" value={search} onChange={e=>setSearch(e.target.value)}/></div>
          {!matches.length&&<p>No saved mappings match.</p>}
          {matches.map(m=><div key={ruleKey(m)} className="destiny-link-row"><div><strong>{m.name}</strong><small>{m.bungie_category} · {m.hash} · {tierLabel(m.tier)}</small><small>{LABELS[m.category]} → {config.targets[m.category].find(t=>t.id===m.activity_id)?.name??"General category"}</small><small>{rewardLabel(m)}</small></div><div className="destiny-link-controls"><button type="button" disabled={busy} onClick={()=>pick({hash:m.hash,name:m.name,category:m.bungie_category},m)}>Edit</button><button type="button" disabled={busy} onClick={async()=>{if(await write({action:"remove",hash:m.hash,tier:m.tier},"Mapping removed.")&&editingKey===ruleKey(m))setSelected(null);}}>Remove</button></div></div>)}
        </section>}
      </>}
    </div>
  </dialog>,document.body);
}
