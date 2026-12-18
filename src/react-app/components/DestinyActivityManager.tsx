import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import BungieApi, { bungieSignatureKey, type BungieGroupChoice, type BungieSignature } from "../pages/BungieApi";
import "./DestinyActivityManager.css";

type Category="infiltration"|"showdown"|"crawl"|"dungeon"|"raid"|"daily_showdown";
const LABELS:Record<Category,string>={infiltration:"Infiltration",showdown:"Showdown",crawl:"Crawl",dungeon:"Dungeon",raid:"Raid",daily_showdown:"Daily Showdown"};
type Rewards={multiplier:number;rolls:number;fresh:boolean};
type Rule=Rewards&{id:string;name:string;difficulty:string;category:Category;activityId:string|null;signatures:BungieSignature[]};
type Legacy=Rewards&{hash:string;tier:number|null;name:string;bungie_category:string;category:Category;activity_id:string|null};
type Draft=Rewards&{id:string|null;name:string;difficulty:string;category:Category|"";activityId:string|null;signatures:BungieSignature[]};
type Target={id:string;name:string;source:string};
type Config={targets:Record<Category,Target[]>;rules:Rule[];legacyMappings:Legacy[];payoutsEnabled:boolean};
const defaults=(category:Category|""):Rewards=>({multiplier:category==="raid"?2:1,rolls:category==="raid"?2:1,fresh:category==="raid"||category==="dungeon"});
const rewardLabel=(r:Rewards)=>r.multiplier+"× regular rewards · "+r.rolls+" weapon rolls · "+(r.fresh?"Fresh clear":"Completion");

export default function DestinyActivityManager({onClose}:{onClose:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null),editor=useRef<HTMLElement>(null);
 const [config,setConfig]=useState<Config|null>(null);
 const [error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
 const [tab,setTab]=useState<"browse"|"saved"|"legacy">("browse");
 const [draft,setDraft]=useState<Draft|null>(null),[search,setSearch]=useState(""),[legacyHash,setLegacyHash]=useState<string|undefined>();
 useEffect(()=>{
 const el=dialog.current;if(el&&!el.open)el.showModal();
 const controller=new AbortController();
 fetch("/api/dev/destiny-rules",{signal:controller.signal}).then(async res=>{const data=await res.json();if(!res.ok)throw Error(data.error||"Unable to load rules");if(!controller.signal.aborted)setConfig(data);}).catch(e=>{if(!controller.signal.aborted)setError(String(e.message??e));});
 return()=>controller.abort();
 },[]);
 const owners=useMemo(()=>new Map((config?.rules??[]).flatMap(r=>r.signatures.map(s=>[bungieSignatureKey(s),r.id] as const))),[config]);
 const selected=useMemo(()=>new Set((draft?.signatures??[]).map(bungieSignatureKey)),[draft]);
 const savedGroups=useMemo(()=>{
 const grouped=new Map<string,Rule[]>();
 for(const rule of config?.rules??[]){
 if(![rule.name,rule.difficulty,LABELS[rule.category],rule.signatures.map(bungieSignatureKey).join(" ")].join(" ").toLowerCase().includes(search.toLowerCase()))continue;
 const rules=grouped.get(rule.name)??[];rules.push(rule);grouped.set(rule.name,rules);
 }
 return [...grouped].sort(([a],[b])=>a.localeCompare(b));
 },[config,search]);
 function edit(next:Draft,filter?:string){setDraft(next);setTab("browse");setLegacyHash(filter);setError("");setNotice("");requestAnimationFrame(()=>editor.current?.scrollIntoView({block:"start"}));}
 function start(choice:BungieGroupChoice){
 // Previously saved difficulty rules for the same display activity may
 // suggest the category, but the owner still approves each rule separately.
 const existing=config?.rules.find(r=>r.name===choice.name);
 const category=existing?.category??"";
 edit({id:null,name:choice.name,difficulty:choice.difficulty,category,activityId:existing?.activityId??null,...defaults(category),signatures:choice.signatures});
 }
 function toggle(signature:BungieSignature){
 setDraft(old=>{
 if(!old)return old;
 const key=bungieSignatureKey(signature);
 if(old.signatures.some(s=>bungieSignatureKey(s)===key))return {...old,signatures:old.signatures.filter(s=>bungieSignatureKey(s)!==key)};
 if(old.signatures.length>=60)return old;
 return {...old,signatures:[...old.signatures,signature]};
 });
 }
 function patch(value:Partial<Draft>){setDraft(old=>old?{...old,...value}:old);}
 async function write(body:Record<string,unknown>,message:string){
 if(busy)return false;setBusy(true);setError("");setNotice("");
 try{const res=await fetch("/api/dev/destiny-rules",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const next=await res.json();if(!res.ok)throw Error(next.error||"Save failed");setConfig(next);setNotice(message);return true;}
 catch(e){setError(e instanceof Error?e.message:String(e));return false;}finally{setBusy(false);}
 }
 function chooseTab(next:typeof tab){setTab(next);setError("");setNotice("");setSearch("");}
 const valid=!!draft&&!!draft.category&&!!draft.name.trim()&&!!draft.difficulty.trim()&&draft.name.length<=300&&draft.difficulty.length<=100&&Number.isFinite(draft.multiplier)&&draft.multiplier>=0&&draft.multiplier<=100&&Number.isInteger(draft.rolls)&&draft.rolls>=0&&draft.rolls<=20;
 return createPortal(<dialog ref={dialog} className="destiny-link-dialog" aria-labelledby="destiny-link-title" onCancel={e=>{e.preventDefault();onClose();}}>
 <header className="destiny-link-header"><div><h2 id="destiny-link-title">Destiny 2 Activity Linking</h2><p>Owner tools · Beta · Automatic payouts disabled</p></div><button type="button" className="destiny-link-close" aria-label="Close activity linking" onClick={onClose}>×</button></header>
 <div className="destiny-link-body">
 {error&&<p className="destiny-link-error" role="alert">{error}</p>}{notice&&<p className="destiny-link-notice" role="status">{notice}</p>}
 {!config?<p>{error?"Close and reopen the window to retry.":"Loading activity configuration…"}</p>:<>
 <nav className="destiny-link-tabs" aria-label="Activity linking sections">
 <button type="button" aria-pressed={tab==="browse"} onClick={()=>chooseTab("browse")} disabled={busy}>Activity groups</button>
 <button type="button" aria-pressed={tab==="saved"} onClick={()=>chooseTab("saved")} disabled={busy}>Saved difficulty rules ({config.rules.length})</button>
 <button type="button" aria-pressed={tab==="legacy"} onClick={()=>chooseTab("legacy")} disabled={busy}>Legacy review ({config.legacyMappings.length})</button>
 </nav>
 <p className="destiny-link-muted">Group by activity, then assign exact PGCR difficulty signatures to one reward rule. Vanguard and Exploration are deferred.</p>
 {draft&&<section ref={editor} className="destiny-link-editor" aria-label="Edit difficulty rule">
 <h3>{draft.id?"Edit difficulty rule":"New difficulty rule"}</h3>
 <div className="destiny-link-fields">
 <label>Activity group<input maxLength={300} value={draft.name} disabled={busy} onChange={e=>patch({name:e.target.value})}/></label>
 <label>Difficulty label<input maxLength={100} value={draft.difficulty} disabled={busy} onChange={e=>patch({difficulty:e.target.value})}/></label>
 </div>
 <div className="destiny-link-fields">
 <label>Discordiny activity type<select value={draft.category} disabled={busy} onChange={e=>{const category=e.target.value as Category|"";patch({category,activityId:null,...defaults(category)});}}><option value="">Select type</option>{Object.entries(LABELS).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
 <label>Discordiny activity<select value={draft.activityId??""} disabled={!draft.category||busy} onChange={e=>patch({activityId:e.target.value||null})}><option value="">General category (shared weapon pool)</option>{draft.category&&config.targets[draft.category].map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
 <label>Reward multiplier<input type="number" min="0" max="100" step="any" disabled={busy} value={Number.isNaN(draft.multiplier)?"":draft.multiplier} onChange={e=>patch({multiplier:e.target.valueAsNumber})}/></label>
 <label>Weapon roll attempts<input type="number" min="0" max="20" step="1" disabled={busy} value={Number.isNaN(draft.rolls)?"":draft.rolls} onChange={e=>patch({rolls:e.target.valueAsNumber})}/></label>
 <label className="destiny-link-check"><input type="checkbox" checked={draft.fresh} disabled={busy} onChange={e=>patch({fresh:e.target.checked})}/> Require fresh completion</label>
 </div>
 <h3>Associated signatures ({draft.signatures.length}/60)</h3>
 <p className="destiny-link-muted">{draft.signatures.length?"Remove identifiers below or include more in any expanded activity group.":"No verified signatures selected. Saving creates a draft that cannot match a completion."} Difficulty labels are your own labels, not guessed from Bungie tier numbers.</p>
 <div className="destiny-selected-signatures">{draft.signatures.map(s=><div className="destiny-signature" key={bungieSignatureKey(s)}><small>Director {s.director_hash||"—"} · Reference {s.reference_hash||"—"} · Mode {s.mode} · Tier {s.tier}</small><button type="button" disabled={busy} onClick={()=>toggle(s)}>Remove</button></div>)}</div>
 {legacyHash&&<div className="destiny-link-controls"><span className="destiny-link-muted">Reviewing legacy hash {legacyHash}</span><button type="button" disabled={busy} onClick={()=>setLegacyHash(undefined)}>Show all groups</button></div>}
 <div className="destiny-link-controls"><button type="button" disabled={!valid||busy} onClick={async()=>{if(await write({action:"save",rule:draft},draft.signatures.length?"Difficulty rule saved.":"Draft saved.")){setDraft(null);setLegacyHash(undefined);}}}>{busy?"Saving…":draft.signatures.length?"Save difficulty rule":"Save draft"}</button><button type="button" disabled={busy} onClick={()=>{setDraft(null);setLegacyHash(undefined);}}>Cancel</button>{tab!=="browse"&&<button type="button" onClick={()=>setTab("browse")}>Browse signatures</button>}</div>
 </section>}
 {tab==="browse"&&<BungieApi picker={{onStart:start,onToggle:toggle,selectedKeys:selected,owners,editingId:draft?.id??null,editing:!!draft,disabled:busy,legacyHash}}/>}
 {tab==="saved"&&<section>
 <div className="destiny-link-controls"><input aria-label="Search saved rules" placeholder="Search activity or difficulty" value={search} onChange={e=>setSearch(e.target.value)}/></div>
 {!savedGroups.length&&<p>No saved difficulty rules match.</p>}
 {savedGroups.map(([name,rules])=><details open className="destiny-activity-group" key={name}><summary className="destiny-saved-heading"><strong>{name}</strong> · {rules.length} difficulty rules</summary><div className="destiny-group-details">{rules.map(r=><div className="destiny-link-row" key={r.id}><div><strong>{r.difficulty}</strong><small>{LABELS[r.category]} → {config.targets[r.category].find(t=>t.id===r.activityId)?.name??"General category"}</small><small>{rewardLabel(r)} · {r.signatures.length?r.signatures.length+" verified signatures":"Draft / no evidence"}</small></div><div className="destiny-link-controls"><button type="button" disabled={busy||!!draft} onClick={()=>edit({...r})}>Edit</button><button type="button" disabled={busy||!!draft} onClick={()=>void write({action:"remove",id:r.id},"Difficulty rule removed.")}>Remove</button></div></div>)}</div></details>)}
 </section>}
 {tab==="legacy"&&<section>
 <p>Old single-hash links are retained for review. Copy their settings into a new rule, then explicitly select the verified signatures. Old links are not active grouped rules.</p>
 {!config.legacyMappings.length&&<p>No legacy mappings.</p>}
 {config.legacyMappings.map(m=><div className="destiny-link-row" key={m.hash+":"+(m.tier??"any")}><div><strong>{m.name}</strong><small>{m.bungie_category} · Hash {m.hash} · {m.tier===null?"Any tier":"Tier "+m.tier}</small><small>{LABELS[m.category]} · {rewardLabel(m)}</small></div><button type="button" disabled={busy||!!draft} onClick={()=>edit({id:null,name:m.name,difficulty:m.tier===null?"Review difficulty":"PGCR tier "+m.tier,category:m.category,activityId:m.activity_id,multiplier:m.multiplier,rolls:m.rolls,fresh:m.fresh,signatures:[]},m.hash)}>Review &amp; copy</button></div>)}
 </section>}
 </>}
 </div>
 </dialog>,document.body);
}
