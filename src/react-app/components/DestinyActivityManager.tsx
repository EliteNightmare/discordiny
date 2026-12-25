import {difficultyForTier,difficultyMatchesTier} from "../../shared/destiny-tier.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import BungieApi, { bungieSignatureKey, type BungieGroupChoice, type BungieSignature } from "../pages/BungieApi";
import { difficultyOptions } from "../lib/destinyDifficulty";
import "./DestinyActivityManager.css";
import DestinyTrackerStatus, {type TrackerActivitySeed} from "./DestinyTrackerStatus";
import PatrolDestinationManager from "./PatrolDestinationManager";
import DestinyPayoutManager from "./DestinyPayoutManager";
import DestinyRewardLedger from "./DestinyRewardLedger";

import { DESTINY_LINK_LABELS as LABELS, opsCategoryForCatalogue, activityLinkKey, activityLinkTitle, isQuickplayName, quickplayOpsCategory, type LinkCategory as Category } from "../../shared/destiny-link-categories.ts";
type Rewards={multiplier:number;rolls:number;fresh:boolean};
type Rule=Rewards&{id:string;name:string;difficulty:string;category:Category;activityId:string|null;signatures:BungieSignature[]};
type Legacy=Rewards&{hash:string;tier:number|null;name:string;bungie_category:string;category:Category;activity_id:string|null};
type DifficultyDraft=Rewards&{id:string|null;key:string;difficulty:string;signatures:BungieSignature[]};
type ActivityDraft={name:string;sourceCategory:string;category:Category|"";activityId:string|null;difficulties:DifficultyDraft[];available:BungieSignature[]};
type Target={id:string;name:string;source:string};
type Config={targets:Record<Category,Target[]>;rules:Rule[];legacyMappings:Legacy[];payoutsEnabled:boolean};
const defaults=(category:Category|""):Rewards=>({multiplier:category==="raid"?2:1,rolls:category==="raid"?2:1,fresh:category==="raid"||category==="dungeon"});
const mappedTier=(name:string)=>[6,7,8,9,10,11].find(tier=>difficultyMatchesTier(name,tier));
const rewardLabel=(r:Rewards)=>r.multiplier+"× regular rewards · "+r.rolls+" weapon rolls · "+(r.fresh?"Fresh clear":"Completion");
const keyOf=(s:BungieSignature)=>bungieSignatureKey(s);
const unique=(values:BungieSignature[])=>[...new Map(values.map(s=>[keyOf(s),s])).values()];
const blank=(category:Category|"",difficulty="",signatures:BungieSignature[]=[]):DifficultyDraft=>({id:null,key:crypto.randomUUID(),difficulty,signatures,...defaults(category)});
const technicalLabel=(name:string)=>/^(?:PGCR tier \d+|Unverified difficulty|Review difficulty)$/i.test(name.trim());
const fromRule=(r:Rule):DifficultyDraft=>({id:r.id,key:r.id,difficulty:r.difficulty,signatures:r.signatures,multiplier:r.multiplier,rolls:r.rolls,fresh:r.fresh});
const trackerGroupKey=(name:string)=>{
 let base=name.trim().toLowerCase(),previous="";
 while(previous!==base){previous=base;base=base.replace(/(?:\s*[:–—-]\s*|\s*\()(?:customize|matchmade|standard|normal|advanced|expert|master|grandmaster|legend|legendary|hero|adept|ultimate|contest|challenging|easy)(?: difficulty| mode)?\)?\s*$/i,"").trim();}
 return base.replace(/\s+/g," ");
};

export default function DestinyActivityManager({onClose}:{onClose:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null),editor=useRef<HTMLElement>(null);
 const [config,setConfig]=useState<Config|null>(null);
 const [error,setError]=useState(""),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
 const [tab,setTab]=useState<"browse"|"saved"|"legacy"|"tracker"|"simulation"|"payouts"|"patrol">("browse");
 const [patrolInstance,setPatrolInstance]=useState("");
 const [savedCategory,setSavedCategory]=useState<Category|"all">("all");
 const [draft,setDraft]=useState<ActivityDraft|null>(null),[search,setSearch]=useState(""),[legacyHash,setLegacyHash]=useState<string|undefined>(),[legacySeed,setLegacySeed]=useState<Legacy|null>(null);
 useEffect(()=>{
 const el=dialog.current;if(el&&!el.open)el.showModal();
 const controller=new AbortController();
 fetch("/api/dev/destiny-rules",{signal:controller.signal}).then(async res=>{const data=await res.json();if(!res.ok)throw Error(data.error||"Unable to load rules");if(!controller.signal.aborted)setConfig(data);}).catch(e=>{if(!controller.signal.aborted)setError(String(e.message??e));});
 return()=>controller.abort();
 },[]);
 const owners=useMemo(()=>new Map((config?.rules??[]).flatMap(r=>r.signatures.map(s=>[keyOf(s),r.id] as const))),[config]);
 const linkedKeys=useMemo(()=>new Set((config?.rules??[]).map(r=>activityLinkKey(r.name,r.category))),[config]);
 const savedGroups=useMemo(()=>{
 const grouped=new Map<string,Rule[]>();
 for(const rule of config?.rules??[]){
 // Previously saved rules with different targets remain separate until the
 // owner deliberately edits them together using the catalogue.
 const key=JSON.stringify([rule.name,rule.category,rule.activityId]);
 const rules=grouped.get(key)??[];rules.push(rule);grouped.set(key,rules);
 }
 return [...grouped].sort(([,a],[,b])=>a[0].name.localeCompare(b[0].name));
 },[config]);
 const savedSections=useMemo(()=>{
 const query=search.trim().toLowerCase();
 return (Object.keys(LABELS) as Category[]).filter(category=>savedCategory==="all"||category===savedCategory).map(category=>({
 category,
 groups:savedGroups.filter(([,rules])=>rules[0].category===category&&[rules[0].name,LABELS[category],config?.targets[category].find(t=>t.id===rules[0].activityId)?.name??"General category",...rules.map(r=>r.difficulty)].join(" ").toLowerCase().includes(query))
 })).filter(section=>section.groups.length>0);
 },[savedGroups,savedCategory,config,search]);
 function edit(next:ActivityDraft,filter?:string){setDraft(next);setTab("browse");setLegacyHash(filter);setError("");setNotice("");requestAnimationFrame(()=>editor.current?.scrollIntoView({block:"start"}));}
 function start(choice:BungieGroupChoice){
 const existing=(config?.rules??[]).filter(r=>activityLinkKey(r.name,r.category)===activityLinkKey(choice.name,choice.category));
 const sameLink=existing.every(r=>r.category===existing[0]?.category&&r.activityId===existing[0]?.activityId);
 const selectedExisting=sameLink?existing:[];
 const seed=legacySeed&&legacyHash===legacySeed.hash?legacySeed:null;
 const category=selectedExisting[0]?.category??seed?.category??opsCategoryForCatalogue(choice.category);
 const rows=selectedExisting.map(fromRule);
 const already=new Set(rows.flatMap(r=>r.signatures.map(keyOf)));
 const allowed=new Set(rows.map(r=>r.id));
 const available=unique([...choice.difficulties.flatMap(d=>d.signatures),...choice.unresolved,...rows.flatMap(r=>r.signatures)]);
 for(const suggestion of choice.difficulties){
 const signatures=suggestion.signatures.filter(s=>!already.has(keyOf(s))&&(!owners.has(keyOf(s))||allowed.has(owners.get(keyOf(s))!)));
 const linked=rows.filter(r=>r.signatures.some(s=>suggestion.signatures.some(v=>keyOf(v)===keyOf(s))));
 // Upgrade numeric-only old labels when their observed evidence has a single
 // explicit name. Never overwrite an owner's own chosen difficulty label.
 if(linked.length===1&&/^PGCR tier \d+$/i.test(linked[0].difficulty)&&linked[0].signatures.every(s=>suggestion.signatures.some(v=>keyOf(v)===keyOf(s))))linked[0].difficulty=suggestion.label;
 const target=rows.find(r=>r.difficulty.toLowerCase()===suggestion.label.toLowerCase())??(suggestion.label==="Standard"&&suggestion.signatures.some(s=>s.tier===6)?rows.find(r=>r.difficulty.toLowerCase()==="normal"):undefined);
 const remaining=Math.max(0,60-rows.reduce((n,r)=>n+r.signatures.length,0));
 const accepted=signatures.length<=remaining?signatures:[];
 if(target){target.signatures=unique([...target.signatures,...accepted]);}
 else if(!linked.length||accepted.length)rows.push(blank(category,suggestion.label,accepted));
 accepted.forEach(s=>already.add(keyOf(s)));
 }
 if(!rows.length)rows.push(blank(category));
 if(seed&&!selectedExisting.length)for(const row of rows){row.multiplier=seed.multiplier;row.rolls=seed.rolls;row.fresh=seed.fresh;}
 edit({name:selectedExisting[0]?.name??choice.name,sourceCategory:choice.category,category,activityId:selectedExisting[0]?.activityId??seed?.activity_id??null,difficulties:rows,available:available});setLegacySeed(null);
 if(!sameLink)setNotice("Existing links have different targets. Review them in Saved activities before consolidating.");
 }
 function patch(value:Partial<ActivityDraft>){setDraft(old=>old?{...old,...value}:old);}
 function patchRow(key:string,value:Partial<DifficultyDraft>){setDraft(old=>old?{...old,difficulties:old.difficulties.map(r=>r.key===key?{...r,...value}:r)}:old);}
 function toggle(rowKey:string,signature:BungieSignature){
 setDraft(old=>{
 if(!old)return old;const key=keyOf(signature),row=old.difficulties.find(r=>r.key===rowKey);if(!row)return old;
 const checked=row.signatures.some(s=>keyOf(s)===key);
 if(!checked&&old.difficulties.some(r=>r.key!==rowKey&&r.signatures.some(s=>keyOf(s)===key)))return old;
 if(!checked&&old.difficulties.reduce((n,r)=>n+r.signatures.length,0)>=60)return old;
 return {...old,difficulties:old.difficulties.map(r=>r.key===rowKey?{...r,signatures:checked?r.signatures.filter(s=>keyOf(s)!==key):[...r.signatures,signature]}:r)};
 });
 }
 async function write(body:Record<string,unknown>,message:string){
 if(busy)return false;setBusy(true);setError("");setNotice("");
 try{const res=await fetch("/api/dev/destiny-rules",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const next=await res.json();if(!res.ok)throw Error(next.error||"Save failed");setConfig(next);setNotice(message);return true;}
 catch(e){setError(e instanceof Error?e.message:String(e));return false;}finally{setBusy(false);}
 }
 function chooseTab(next:typeof tab){setTab(next);setError("");setNotice("");setSearch("");}
 async function refreshTrackerRules(){
   const response=await fetch("/api/dev/destiny-rules",{credentials:"include",cache:"no-store"});
   const data=await response.json();
   if(!response.ok)throw Error(data.error||"Unable to refresh saved difficulty rules");
   setConfig(data);
 }
 function configureFromTracker(seed:TrackerActivitySeed){
   if(draft){setError("Finish or cancel your existing activity draft before configuring a new PGCR.");return;}
   const quickplay=isQuickplayName(seed.name);
   const opsCategory=opsCategoryForCatalogue(quickplayOpsCategory([seed.name]));
   const existing=(config?.rules??[]).filter(r=>quickplay?
     (opsCategory&&activityLinkKey(r.name,r.category)===activityLinkKey(seed.name,opsCategory))||
       (isQuickplayName(r.name)&&r.signatures.some(s=>s.mode===seed.mode&&s.reference_hash===seed.reference_hash&&s.director_hash===seed.director_hash))
     :trackerGroupKey(r.name)===trackerGroupKey(seed.name));
   const sameLink=existing.every(r=>r.name===existing[0]?.name&&r.category===existing[0]?.category&&r.activityId===existing[0]?.activityId);
   if(!sameLink){chooseTab("saved");setSavedCategory("all");setSearch(seed.name);setNotice("Multiple saved activity groups share this name. Review the intended group first.");return;}
   const sourceCategory=seed.mode===82?"Dungeons":seed.mode===4?"Raids":opsCategory?LABELS[opsCategory]:"";
   const category=existing[0]?.category??(seed.mode===82?"dungeon":seed.mode===4?"raid":opsCategory);
   const signature=seed.tier===null?null:{reference_hash:seed.reference_hash,director_hash:seed.director_hash,mode:seed.mode,tier:seed.tier};
   const rows=existing.map(fromRule);
   if(signature){
     const used=rows.some(r=>r.signatures.some(s=>keyOf(s)===keyOf(signature)));
     if(!used){
       const named=seed.difficulty?(rows.find(r=>r.difficulty.toLowerCase()===seed.difficulty!.toLowerCase())??(seed.tier===6?rows.find(r=>r.difficulty.toLowerCase()==="normal"):undefined)):undefined;
       if(named)named.signatures=unique([...named.signatures,signature]);
       else rows.push(blank(category,seed.difficulty??"",[signature]));
     }
   }else if(!rows.length||(seed.difficulty&&!rows.some(r=>r.difficulty.toLowerCase()===seed.difficulty!.toLowerCase()))){
     rows.push(blank(category,seed.difficulty??""));
   }
   edit({name:existing[0]?.name??seed.name,sourceCategory,category,activityId:existing[0]?.activityId??null,difficulties:rows,available:unique([...rows.flatMap(r=>r.signatures),...(signature?[signature]:[])])});
   setNotice(signature?"Select the difficulty you played and save. This PGCR's observed tier is already selected in Advanced details.":"Save the matching difficulty rewards, then recheck this PGCR in Reward simulation. No numeric tier is invented.");
 }

 const total=draft?.difficulties.reduce((n,r)=>n+r.signatures.length,0)??0;
 const valid=!!draft&&!!draft.category&&!!draft.name.trim()&&draft.name.length<=300&&draft.difficulties.length>0&&draft.difficulties.length<=15&&total<=60&&draft.difficulties.every(r=>!!r.difficulty.trim()&&!technicalLabel(r.difficulty)&&r.difficulty.length<=100&&Number.isFinite(r.multiplier)&&r.multiplier>=0&&r.multiplier<=100&&Number.isInteger(r.rolls)&&r.rolls>=0&&r.rolls<=20&&r.signatures.every(s=>!difficultyForTier(s.tier)||difficultyMatchesTier(r.difficulty,s.tier)));
 const optionCategory=draft?.category==="raid"?"Raids":draft?.category==="dungeon"?"Dungeons":draft?.sourceCategory??"";
 return createPortal(<dialog ref={dialog} className="destiny-link-dialog" aria-labelledby="destiny-link-title" onCancel={e=>{e.preventDefault();onClose();}}>
 <header className="destiny-link-header"><div><h2 id="destiny-link-title">Destiny 2 Activity Linking</h2><p>Owner tools · Beta · Payout controls</p></div><button type="button" className="destiny-link-close" aria-label="Close activity linking" onClick={onClose}>×</button></header>
 <div className="destiny-link-body">
 {error&&<p className="destiny-link-error" role="alert">{error}</p>}{notice&&<p className="destiny-link-notice" role="status">{notice}</p>}
 {!config?<p>{error?"Close and reopen the window to retry.":"Loading activity configuration…"}</p>:<>
 <nav className="destiny-link-tabs" aria-label="Activity linking sections">
 <button type="button" aria-pressed={tab==="browse"} onClick={()=>chooseTab("browse")} disabled={busy}>Activity groups</button>
 <button type="button" aria-pressed={tab==="saved"} onClick={()=>chooseTab("saved")} disabled={busy}>Saved activities ({savedGroups.length})</button>
 <button type="button" aria-pressed={tab==="legacy"} onClick={()=>chooseTab("legacy")} disabled={busy}>Legacy review ({config.legacyMappings.length})</button>
 <button type="button" aria-pressed={tab==="patrol"} onClick={()=>{setPatrolInstance("");chooseTab("patrol");}} disabled={busy}>Patrol destinations</button>
 <button type="button" aria-pressed={tab==="tracker"} onClick={()=>chooseTab("tracker")} disabled={busy}>Python tracker</button>
 <button type="button" aria-pressed={tab==="simulation"} onClick={()=>chooseTab("simulation")} disabled={busy}>Reward simulation</button>
 <button type="button" aria-pressed={tab==="payouts"} onClick={()=>chooseTab("payouts")} disabled={busy}>Beta payouts</button>
 </nav>
 {tab==="tracker"?<DestinyTrackerStatus onReviewRule={name=>{chooseTab("saved");setSavedCategory("all");setSearch(name);}} onConfigureActivity={configureFromTracker} onRulesChanged={refreshTrackerRules} onLinkPatrol={instance=>{setPatrolInstance(instance);chooseTab("patrol");}}/>:tab==="patrol"?<PatrolDestinationManager initialInstance={patrolInstance}/>:tab==="simulation"?<DestinyRewardLedger/>:tab==="payouts"?<DestinyPayoutManager/>:<p className="destiny-link-muted">Choose an activity once, then set the rewards for its individual difficulties. Use Patrol destinations for exploration bonus credits.</p>}
 {draft&&tab!=="tracker"&&tab!=="simulation"&&tab!=="payouts"&&tab!=="patrol"&&<section ref={editor} className="destiny-link-editor" aria-label="Configure activity and difficulty rewards">
 <h3>{draft.name?activityLinkTitle(draft.name,draft.category||draft.sourceCategory):"Configure activity"}</h3>
 <div className="destiny-link-fields">
 <label>Activity group<input maxLength={300} value={draft.name} disabled={busy} onChange={e=>patch({name:e.target.value})}/></label>
 <label>Discordiny activity type<select value={draft.category} disabled={busy} onChange={e=>{const category=e.target.value as Category|"";patch({category,activityId:null,difficulties:draft.difficulties.map(r=>r.id?r:{...r,...defaults(category)})});}}><option value="">Select type</option>{Object.entries(LABELS).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
 <label>Discordiny activity<select value={draft.activityId??""} disabled={!draft.category||busy} onChange={e=>patch({activityId:e.target.value||null})}><option value="">General category (shared weapon pool)</option>{draft.category&&config.targets[draft.category].map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
 </div>
 <h3>Difficulty rewards</h3>
 <p className="destiny-link-muted">Tiers 6–11 automatically use the matching saved difficulty. Exact PGCR signature selection is optional for these tiers.</p>
 <datalist id="destiny-difficulty-options">{difficultyOptions(optionCategory).map(name=><option key={name} value={name}/>)}</datalist>
 {draft.difficulties.map(r=><article className="destiny-difficulty-card" key={r.key}>
 <div className="destiny-link-row"><div><strong>{!r.difficulty||technicalLabel(r.difficulty)?"Choose difficulty":r.difficulty}</strong><small>{mappedTier(r.difficulty)?"Auto-match tier "+mappedTier(r.difficulty):r.signatures.length?"Verified completion evidence":"No exact signatures assigned"}</small></div>{r.id===null&&draft.difficulties.length>1&&<button type="button" disabled={busy} onClick={()=>patch({difficulties:draft.difficulties.filter(d=>d.key!==r.key)})}>Remove</button>}</div>
 <div className="destiny-link-fields">
 <label>Difficulty name<input list="destiny-difficulty-options" placeholder="Choose or enter difficulty" maxLength={100} value={technicalLabel(r.difficulty)?"":r.difficulty} disabled={busy} onChange={e=>patchRow(r.key,{difficulty:e.target.value})}/></label>
 <label>Reward multiplier<input type="number" min="0" max="100" step="any" disabled={busy} value={Number.isNaN(r.multiplier)?"":r.multiplier} onChange={e=>patchRow(r.key,{multiplier:e.target.valueAsNumber})}/></label>
 <label>Weapon roll attempts<input type="number" min="0" max="20" step="1" disabled={busy} value={Number.isNaN(r.rolls)?"":r.rolls} onChange={e=>patchRow(r.key,{rolls:e.target.valueAsNumber})}/></label>
 <label className="destiny-link-check"><input type="checkbox" checked={r.fresh} disabled={busy} onChange={e=>patchRow(r.key,{fresh:e.target.checked})}/> Fresh completion only</label>
 </div>
 {r.signatures.some(s=>difficultyForTier(s.tier)&&!difficultyMatchesTier(r.difficulty,s.tier))&&<p className="destiny-link-error">One or more selected PGCR tiers do not belong to this difficulty. Move those signatures to the correct difficulty before saving.</p>}
 <details className="destiny-advanced"><summary>Advanced details ({r.signatures.length} selected)</summary>
 <p className="destiny-link-muted">Optional for tiers 6–11. Choose only evidence belonging to this difficulty. A signature can belong to one reward rule.</p>
 {unique([...draft.available,...r.signatures]).map(s=>{const key=keyOf(s),checked=r.signatures.some(v=>keyOf(v)===key),owner=owners.get(key),other=draft.difficulties.some(d=>d.key!==r.key&&d.signatures.some(v=>keyOf(v)===key)),external=owner&&!draft.difficulties.some(d=>d.id===owner);
 return <label className="destiny-signature" key={key}><small>Director {s.director_hash||"—"} · Reference {s.reference_hash||"—"} · Mode {s.mode} · Tier {s.tier}{difficultyForTier(s.tier)?" ("+difficultyForTier(s.tier)+")":""}{external?" · Linked elsewhere":other?" · Assigned to another difficulty":""}</small><input type="checkbox" checked={checked} disabled={busy||!!external||other||(!checked&&total>=60)} onChange={()=>toggle(r.key,s)}/></label>;})}
 </details></article>)}
 <div className="destiny-link-controls"><button type="button" disabled={busy||draft.difficulties.length>=15} onClick={()=>patch({difficulties:[...draft.difficulties,blank(draft.category)]})}>Add difficulty</button>{legacyHash&&<button type="button" disabled={busy} onClick={()=>{setLegacyHash(undefined);setLegacySeed(null);}}>Show all groups</button>}</div>
 {draft.available.length>total&&<p className="destiny-link-muted">Unassigned identifiers can use automatic difficulty matching when the activity group is unique. Exact signatures can still be assigned in Advanced details.</p>}
 <div className="destiny-link-controls"><button type="button" disabled={!valid||busy} onClick={async()=>{const rules=draft.difficulties.map(({key,...r})=>({...r,name:draft.name,category:draft.category,activityId:draft.activityId}));if(await write({action:"save-activity",rules},"Activity and difficulty rewards saved.")){setDraft(null);setLegacyHash(undefined);}}}>{busy?"Saving…":"Save activity"}</button><button type="button" disabled={busy} onClick={()=>{setDraft(null);setLegacyHash(undefined);}}>Cancel</button></div>
 </section>}
 {tab==="browse"&&legacyHash&&!draft&&<div className="destiny-link-controls"><button type="button" onClick={()=>{setLegacyHash(undefined);setLegacySeed(null);}}>Clear legacy filter</button></div>}
 {tab==="browse"&&<BungieApi picker={{onStart:start,linkedKeys,disabled:busy||!!draft,legacyHash}}/>}
 {tab==="saved"&&<section>
 <div className="destiny-link-controls">
 <input aria-label="Search saved activities" placeholder="Search activity or difficulty" value={search} onChange={e=>setSearch(e.target.value)}/>
 <select aria-label="Filter by Discordiny category" value={savedCategory} onChange={e=>setSavedCategory(e.target.value as Category|"all")}>
 <option value="all">All Discordiny categories</option>
 {(Object.keys(LABELS) as Category[]).map(category=><option key={category} value={category}>{LABELS[category]}</option>)}
 </select>
 </div>
 {!savedSections.length&&<p>No saved activities match.</p>}
 {savedSections.map(({category,groups})=><section className="destiny-saved-section" key={category}>
 <h3 className="destiny-saved-category">{LABELS[category]} <span>{groups.length} {groups.length===1?"activity":"activities"}</span></h3>
 {groups.map(([key,rules])=><details key={key} className="destiny-activity-group destiny-saved-activity">
 <summary className="destiny-saved-heading">
 <span className="destiny-saved-title"><strong>{activityLinkTitle(rules[0].name,category)}</strong><small>Linked to: {config.targets[category].find(t=>t.id===rules[0].activityId)?.name??"General category"}</small></span>
 <span className="destiny-saved-count">{rules.length} {rules.length===1?"difficulty":"difficulties"}</span>
 </summary>
 <div className="destiny-group-details">
 <div className="destiny-saved-actions"><button type="button" disabled={busy||!!draft} onClick={()=>edit({name:rules[0].name,sourceCategory:"",category:rules[0].category,activityId:rules[0].activityId,difficulties:rules.map(fromRule),available:unique(rules.flatMap(r=>r.signatures))})}>Edit activity</button></div>
 {rules.map(r=><div className="destiny-link-row" key={r.id}><div><strong>{technicalLabel(r.difficulty)?"Needs difficulty review":r.difficulty}</strong><small>{rewardLabel(r)} · {mappedTier(r.difficulty)?"Auto-match tier "+mappedTier(r.difficulty):r.signatures.length?"Verified signatures: "+r.signatures.length:"No exact signatures assigned"}</small></div><button type="button" disabled={busy||!!draft} onClick={()=>void write({action:"remove",id:r.id},"Difficulty removed.")}>Remove</button></div>)}
 </div></details>)}
 </section>)}
 </section>}
 {tab==="legacy"&&<section><p>Old single-hash links are retained for review. Copy settings to an activity, then select verified evidence before activation.</p>
 {!config.legacyMappings.length&&<p>No legacy mappings.</p>}
 {config.legacyMappings.map(m=><div className="destiny-link-row" key={m.hash+":"+(m.tier??"any")}><div><strong>{activityLinkTitle(m.name,m.category)}</strong><small>{m.bungie_category} · {LABELS[m.category]} · {rewardLabel(m)}</small></div><button type="button" disabled={busy||!!draft} onClick={()=>{setTab("browse");setLegacyHash(m.hash);setLegacySeed(m);setNotice("Find the activity to copy its old reward settings, then adjust the individual difficulties.");}}>Find activity</button></div>)}
 </section>}
 </>}
 </div>
 </dialog>,document.body);
}
