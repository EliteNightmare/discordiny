import {useEffect,useMemo,useState} from "react";
type Definition={displayProperties?:{name?:string;description?:string};activityTypeHash?:number;activityModeHashes?:number[];directActivityModeHash?:number;activityModeTypes?:number[];activityLightLevel?:number;originalDisplayProperties?:{name?:string};redacted?:boolean};
type Row={hash:string;name:string;category:string;modes:string;modeIds:string;power:number;description:string;redacted:boolean;available:boolean};
const CATEGORY_ORDER=["Solo Ops","Fireteam Ops","Arena Ops","Pinnacle Ops","Conquests","Crucible Ops","Trials of Osiris","Iron Banner","Gambit","Lawless Frontier","Dungeons","Raids","Patrol","Story Missions","Misc"];
const ARENA=/\b(override|ketchcrash|nightmare containment|astral alignment)\b/i;
const PINNACLE=/\b(pinnacle ops|the whisper|zero hour|presage|harbinger|operation: seraph.s shield|avalon|starcrossed|encore|kell.s fall|derealize|the message|the encore)\b/i;
const CRUCIBLE=/\b(control|clash|supremacy|supermacy|rumble|mayhem|momentum control|team scorched|scorched|countdown|survival|elimination|showdown|lockdown|breakthrough|rift|collision|hardware|checkmate|relic|trials of osiris|iron banner|competitive|crucible ops)\b/i;
function classify(a:Definition,type:string,modeNames:string){
 const name=a.displayProperties?.name||a.originalDisplayProperties?.name||"";
 if(/\bconquests?\b/i.test(name+" "+type+" "+modeNames))return "Conquests";
 if(/\b(supremacy|supermacy)\b/i.test(name))return "Crucible Ops";
 if(/\b(the message|destiny calls|veil containment)\b/i.test(name))return "Story Missions";
 if(/\b(contest of elders|heliostat|oblation|vox obscura|midtown|(?:the )?coil)\b/i.test(name))return "Pinnacle Ops";
 const ids=a.activityModeTypes??[];
 const label=(type+" "+modeNames+" "+(a.displayProperties?.name??"")).toLowerCase();
 if(/lawless frontier/i.test(label))return "Lawless Frontier";
 if(/world tier/i.test(label))return "Patrol";
 if(/savath.n.s spire/i.test(label))return "Fireteam Ops";
 if(ARENA.test(label))return "Arena Ops";
 if(PINNACLE.test(label))return "Pinnacle Ops";
 if(ids.includes(84)||/trials of osiris/.test(label))return "Trials of Osiris";
 if(ids.includes(19)||/iron banner/.test(label))return "Iron Banner";
 if(ids.includes(63)||ids.includes(64)||/gambit/.test(label))return "Gambit";
 if(ids.includes(82)||/\bdungeon\b/.test(type.toLowerCase()))return "Dungeons";
 if(ids.includes(4)||/\braid\b/.test(type.toLowerCase()))return "Raids";
 for(const category of ["Solo Ops","Fireteam Ops","Arena Ops","Pinnacle Ops","Crucible Ops"])if(label.includes(category.toLowerCase()))return category;
 if(ids.includes(5)||/crucible|pvp/i.test(type+" "+modeNames))return "Crucible Ops";
 if(ids.includes(6)||/patrol/i.test(type))return "Patrol";
 if(ids.includes(2)||/story|campaign/i.test(type))return "Story Missions";
 if(ids.includes(3)||ids.includes(46)||/strike|nightfall/i.test(type))return "Fireteam Ops";
 return "Misc";
}
export default function BungieApi(){
 const [rows,setRows]=useState<Row[]>([]),[version,setVersion]=useState(""),[error,setError]=useState(""),[loading,setLoading]=useState(true),[query,setQuery]=useState(""),[category,setCategory]=useState("All"),[page,setPage]=useState(0),[reload,setReload]=useState(0);
 useEffect(()=>{const controller=new AbortController();const signal=controller.signal;setLoading(true);setError("");(async()=>{
 const res=await fetch("/api/dev/bungie-catalogue",{signal});const meta=await res.json();if(!res.ok)throw Error(meta.error||"Catalogue unavailable");
 const load=async(key:string):Promise<Record<string,Definition>>=>{const response=await fetch(meta.urls[key],{signal});if(!response.ok)throw Error(key+" HTTP "+response.status);return response.json();};
 const [activities,types,modes]=await Promise.all([load("DestinyActivityDefinition"),load("DestinyActivityTypeDefinition"),load("DestinyActivityModeDefinition")]);
 const active=new Set<string>(meta.activeHashes);
 let result=Object.entries(activities).filter(([hash,a])=>{
 const name=a.displayProperties?.name||a.originalDisplayProperties?.name||"";
 if(a.redacted||!name)return false;
 if(active.has(hash))return true;
 const type=types[String(a.activityTypeHash)]?.displayProperties?.name||"";
 const modeNames=[...(a.activityModeHashes??[]),...(a.directActivityModeHash?[a.directActivityModeHash]:[])].map(h=>modes[String(h)]?.displayProperties?.name||"").join(" ");
 const group=classify(a,type,modeNames);
 const label=name+" "+type+" "+modeNames;
 return ["Arena Ops","Pinnacle Ops","Lawless Frontier","Conquests"].includes(group)||/\b(the message|destiny calls|veil containment)\b/i.test(name)||/savath.n.s spire|world tier|solo ops|fireteam ops/i.test(label)||(["Crucible Ops","Trials of Osiris","Iron Banner"].includes(group)&&CRUCIBLE.test(label)&&!/private match|trials of the nine|crimson doubles/i.test(label));
 }).map(([hash,a])=>({hash,name:a.displayProperties?.name||a.originalDisplayProperties?.name||"(Unnamed activity)",category:classify(a,types[String(a.activityTypeHash)]?.displayProperties?.name||"",[...(a.activityModeHashes??[]),...(a.directActivityModeHash?[a.directActivityModeHash]:[])].map(h=>modes[String(h)]?.displayProperties?.name||"").join(" ")),modes:[...new Set([...(a.activityModeHashes??[]),...(a.directActivityModeHash?[a.directActivityModeHash]:[])])].map(h=>modes[String(h)]?.displayProperties?.name||String(h)).join(", "),modeIds:(a.activityModeTypes??[]).join(", "),power:a.activityLightLevel??0,description:a.displayProperties?.description??"",redacted:!!a.redacted,available:active.has(hash)}));
 const customizeCategories=new Set(["Solo Ops","Fireteam Ops","Arena Ops","Pinnacle Ops"]);
 const normalize=(name:string)=>name.trim().toLowerCase().replace(/\s+/g," ");
 const customizeBases=new Map<string,Set<string>>();
 for(const row of result){
 if(!customizeCategories.has(row.category)||!/:\s*customize\s*$/i.test(row.name))continue;
 const base=normalize(row.name.replace(/:\s*customize\s*$/i,""));
 if(!base)continue;
 const bases=customizeBases.get(row.category)??new Set<string>();
 bases.add(base);customizeBases.set(row.category,bases);
 }
 result=result.filter(row=>{
 if(!customizeCategories.has(row.category)||/:\s*customize\s*$/i.test(row.name))return true;
 const name=normalize(row.name);
 return ![...(customizeBases.get(row.category)??[])].some(base=>name===base||name.startsWith(base+":")||name.startsWith(base+" - ")||name.startsWith(base+" ("));
 });
 const directorNames=new Set(result.filter(row=>row.available).map(row=>row.category+"\u0000"+normalize(row.name)));
 result=result.filter(row=>row.available||!directorNames.has(row.category+"\u0000"+normalize(row.name)));
 result.sort((a,b)=>CATEGORY_ORDER.indexOf(a.category)-CATEGORY_ORDER.indexOf(b.category)||a.name.localeCompare(b.name)||a.hash.localeCompare(b.hash));if(!signal.aborted){setRows(result);setVersion(meta.version);setPage(0);}
 })().catch(e=>{if(!signal.aborted)setError(String(e.message??e));}).finally(()=>{if(!signal.aborted)setLoading(false);});return()=>controller.abort();},[reload]);
 const categories=useMemo(()=>{const counts=new Map<string,number>();for(const row of rows)counts.set(row.category,(counts.get(row.category)??0)+1);return CATEGORY_ORDER.map(name=>[name,counts.get(name)??0] as const);},[rows]);
 const filtered=useMemo(()=>rows.filter(r=>(category==="All"||r.category===category)&&[r.name,r.hash,r.modes,r.modeIds,r.category,r.description].join(" ").toLowerCase().includes(query.toLowerCase())),[rows,category,query]);
 const control={background:"#202936",color:"#e5edf8",border:"1px solid #485568",padding:"10px",borderRadius:6};
 return <main style={{minHeight:"100vh",background:"#10151e",color:"#e5edf8",padding:"24px",fontFamily:"system-ui,sans-serif"}}>
 <a href="/account" style={{color:"#9cc8ff"}}>Back to Account</a><h1>BUNGIE API // ACTIVITY CATALOGUE</h1><p>Developer only · Current and rotating activities · {rows.length.toLocaleString()} definitions</p><p style={{overflowWrap:"anywhere",color:"#aab8ca"}}>{version}</p>
 <button style={control} onClick={()=>setReload(n=>n+1)} disabled={loading}>Reload Manifest</button>
 {loading?<p>Loading Bungie activity definitions…</p>:error?<p role="alert" style={{color:"#ff9292"}}>{error}</p>:<>
 <p>Includes Director availability and curated rotating activity candidates from the Manifest. Off-Director definitions may include historical variants; their current rotation eligibility is not independently verified.</p>
 <div style={{display:"flex",gap:10,flexWrap:"wrap",margin:"18px 0"}}><input aria-label="Search activities" style={{...control,flex:"1 1 220px"}} placeholder="Search name, hash, mode…" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/><select aria-label="Category" style={control} value={category} onChange={e=>{setCategory(e.target.value);setPage(0);}}><option value="All">All categories ({rows.length})</option>{categories.map(([name,count])=><option key={name} value={name}>{name} ({count})</option>)}</select></div>
 <div style={{display:"flex",flexWrap:"wrap",gap:6}}>{categories.map(([name,count])=><button key={name} style={{...control,borderColor:category===name?"#9cc8ff":"#485568"}} onClick={()=>{setCategory(category===name?"All":name);setPage(0);}}>{name} · {count}</button>)}</div>
 <p>{filtered.length.toLocaleString()} matching definitions · Page {page+1} / {Math.max(1,Math.ceil(filtered.length/100))}</p>
 <div style={{overflowX:"auto"}}><table style={{width:"100%",borderCollapse:"collapse",textAlign:"left"}}><thead><tr>{["Activity","Category","Modes / IDs","Hash","Power"].map(h=><th key={h} style={{padding:10,borderBottom:"1px solid #485568"}}>{h}</th>)}</tr></thead><tbody>{filtered.slice(page*100,page*100+100).map(r=><tr key={r.hash} style={{borderBottom:"1px solid #303b4b"}}><td style={{padding:10}}><strong>{r.name}</strong>{r.redacted?" [Redacted]":""}<div style={{fontSize:12,color:"#aab8ca",maxWidth:480}}>{r.description}</div></td><td>{r.category}<div style={{fontSize:12,color:r.available?"#9de2b2":"#aab8ca"}}>{r.available?"In Director":"Manifest candidate"}</div></td><td>{r.modes||"—"}<div style={{fontSize:12}}>{r.modeIds}</div></td><td><button style={control} title="Copy activity hash" onClick={()=>void navigator.clipboard.writeText(r.hash).catch(()=>setError("Clipboard unavailable"))}>{r.hash}</button></td><td>{r.power||"—"}</td></tr>)}</tbody></table></div>
 <div style={{display:"flex",gap:10,marginTop:16}}><button style={control} disabled={page===0} onClick={()=>setPage(p=>p-1)}>Previous</button><button style={control} disabled={(page+1)*100>=filtered.length} onClick={()=>setPage(p=>p+1)}>Next</button></div></>}
 </main>;
}
