import {difficultyForTier} from "../../shared/destiny-tier.ts";
import {useEffect,useMemo,useRef,useState} from "react";
import {identifyDifficulty,isEndgameCategory,activityVerificationStatus} from "../lib/destinyDifficulty";
import {activityLinkKey,activityLinkTitle,isQuickplayName,opsCatalogueLabel,quickplayOpsCategory} from "../../shared/destiny-link-categories.ts";
type Definition={modeType?:number;displayProperties?:{name?:string;description?:string};activityTypeHash?:number;activityModeHashes?:number[];directActivityModeHash?:number;activityModeTypes?:number[];activityLightLevel?:number;originalDisplayProperties?:{name?:string;description?:string};selectionScreenDisplayProperties?:{name?:string;description?:string};redacted?:boolean};
type Assignment={hash:string;category:string;name:string;mode_ids:string};
type Row={hash:string;name:string;category:string;modes:string;modeIds:string;power:number;description:string;redacted:boolean;available:boolean};
type Report={instance:string;reference_hash:string;director_hash:string;mode:number};
const PVP_MODES=new Set([5,10,12,15,19,25,31,32,35,37,38,39,40,41,42,43,44,45,48,50,51,52,53,54,55,56,59,60,61,62,65,66,68,69,70,71,72,73,74,75,76,77,78,79,80,81,83,84,85,86,87,88,89,90,91,93,94,95,96,97,98]);
function activityTitle(report:Report,definitions:Record<string,Definition>,modeDefinitions:Record<string,Definition>,typeDefinitions:Record<string,Definition>){
 const defs=[definitions[report.reference_hash],definitions[report.director_hash]].filter(Boolean);
 const names=[...new Set(defs.flatMap(d=>[d.displayProperties?.name,d.originalDisplayProperties?.name]).filter((n):n is string=>!!n?.trim()))];
 const modeDef=Object.values(modeDefinitions).find(d=>d.modeType===report.mode);
 const modeName=modeDef?.displayProperties?.name||"";
 const isPvp=PVP_MODES.has(report.mode)&&(report.mode===5||/crucible|pvp/i.test(modeName+" "+defs.map(d=>typeDefinitions[String(d.activityTypeHash)]?.displayProperties?.name??"").join(" "))||defs.some(d=>d.activityModeTypes?.includes(5))||[10,12,15,19,25,31,32,35,37,38,39,40,41,42,43,44,45,48,50,51,52,53,54,55,56,59,60,61,62,65,66,84].includes(report.mode));
 const generic=/^(unknown(?: activity)?|activity|crucible|all pvp|all pve|strike|raid|dungeon|patrol|story|nightfall|private match)$/i;
 if(isPvp){
 const mode=modeName||({5:"Crucible",10:"Control",12:"Clash",19:"Iron Banner",31:"Supremacy",48:"Rumble",84:"Trials of Osiris"} as Record<number,string>)[report.mode]||"Crucible mode "+report.mode;
 const map=names.find(n=>!generic.test(n)&&n.toLowerCase()!==mode.toLowerCase()&&!Object.values(modeDefinitions).some(d=>d.displayProperties?.name?.toLowerCase()===n.toLowerCase()));
 return map?(map.toLowerCase().includes(mode.toLowerCase())?map:mode+" — "+map):mode+" — Unknown map";
 }
 return names.find(n=>!generic.test(n))||names[0]||modeName||"Unknown activity (mode "+report.mode+")";
}
const CATEGORY_ORDER=["Solo Ops","Fireteam Ops","Arena Ops","Pinnacle Ops","Conquests","Crucible Ops","Trials of Osiris","Iron Banner","Gambit","Lawless Frontier","Dungeons","Raids","Lost Sectors","Patrol","Story Missions","Misc"];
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
 const quickplayEvidence=[name,a.originalDisplayProperties?.name??"",a.selectionScreenDisplayProperties?.name??"",type,modeNames];
 const quickplay=quickplayEvidence.some(isQuickplayName);
 const quickplayCategory=quickplayOpsCategory(quickplayEvidence,[a.displayProperties?.description??"",a.originalDisplayProperties?.description??"",a.selectionScreenDisplayProperties?.description??""]);
 if(quickplayCategory)return quickplayCategory;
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
 if(quickplay){
   // PvP Quickplay stays PvP. Generic PvE queue names require explicit Ops evidence.
   if(ids.some(id=>[5,51,52,54].includes(id))||/crucible|pvp/i.test(type+" "+modeNames+" "+name))return "Crucible Ops";
   if(label.includes("pinnacle ops"))return "Pinnacle Ops";
   return "Needs review";
 }
 for(const category of ["Solo Ops","Fireteam Ops","Arena Ops","Pinnacle Ops","Crucible Ops"])if(label.includes(category.toLowerCase()))return category;
 if(ids.includes(5)||/crucible|pvp/i.test(type+" "+modeNames))return "Crucible Ops";
 if(ids.includes(6)||/patrol/i.test(type))return "Patrol";
 if(ids.includes(2)||/story|campaign/i.test(type))return "Story Missions";
 if(ids.includes(3)||ids.includes(46)||/strike|nightfall/i.test(type))return "Fireteam Ops";
 return "Misc";
}
export type BungieSignature = {reference_hash:string;director_hash:string;mode:number;tier:number};
type VariantEvidence = Report & {tier:number|null;count:number};
export const bungieSignatureKey=(s:{reference_hash:string;director_hash:string;mode:number;tier:number|null})=>JSON.stringify([s.reference_hash,s.director_hash,s.mode,s.tier]);
export type BungieDifficultyChoice={label:string;signatures:BungieSignature[]};
export type BungieGroupChoice={name:string;category:string;difficulties:BungieDifficultyChoice[];unresolved:BungieSignature[]};
type PickerProps={onStart:(choice:BungieGroupChoice)=>void;linkedKeys:ReadonlySet<string>;disabled:boolean;legacyHash?:string};
const baseActivityName=(name:string)=>{
 let base=name.trim(),previous="";
 while(previous!==base){previous=base;base=base.replace(/(?:\s*[:–—-]\s*|\s*\()(?:customize|matchmade|normal|advanced|expert|master|grandmaster|legend|legendary|hero|adept|ultimate|standard|challenging|contest)\)?\s*$/i,"").trim();}
 return base||name.trim();
};
export default function BungieApi({checklist=false,picker}:{checklist?:boolean;picker?:PickerProps}){
 const [variants,setVariants]=useState<VariantEvidence[]>([]);
 const [pickerCatalogue,setPickerCatalogue]=useState<Row[]>([]);
 const isPicker=!!picker;
 const [assignments,setAssignments]=useState<Assignment[]>([]),[choices,setChoices]=useState<Record<string,string>>({}),[saving,setSaving]=useState(""),[assignmentError,setAssignmentError]=useState("");
 const [reports,setReports]=useState<{instance:string;reference_hash:string;director_hash:string;mode:number}[]>([]),[scanState,setScanState]=useState<{activated:string;cursor:string;last_scan:string|null;processed:number;error:string|null}|null>(null),[syncError,setSyncError]=useState(""),[aliases,setAliases]=useState<Record<string,string[]>>({}),[definitions,setDefinitions]=useState<Record<string,Definition>>({}),[modeDefinitions,setModeDefinitions]=useState<Record<string,Definition>>({}),[typeDefinitions,setTypeDefinitions]=useState<Record<string,Definition>>({});

 const [rows,setRows]=useState<Row[]>([]),[version,setVersion]=useState(""),[error,setError]=useState(""),[loading,setLoading]=useState(true),[query,setQuery]=useState(""),[category,setCategory]=useState("All"),[page,setPage]=useState(0),[reload,setReload]=useState(0);
 const assignmentRevision=useRef(0);
 useEffect(()=>{
 if(!checklist)return;
 const controller=new AbortController();let busy=false;
 const sync=async()=>{
 if(busy||controller.signal.aborted||document.visibilityState!=="visible")return;
 busy=true;const revision=assignmentRevision.current;
 try{
 const res=await fetch("/api/dev/bungie-checklist",{signal:controller.signal});
 const data=await res.json();if(!res.ok)throw Error(data.error||"Sync failed");
 if(!controller.signal.aborted){
 setReports(data.reports??[]);
 if(revision===assignmentRevision.current)setAssignments(data.assignments??[]);
 setScanState(data.state??null);setSyncError((data.errors??[]).join("; "));
 }
 }catch(e){if(!controller.signal.aborted)setSyncError(String(e));}finally{busy=false;}
 };
 void sync();const timer=setInterval(sync,60000);
 const onVisibility=()=>{if(document.visibilityState==="visible")void sync();};
 document.addEventListener("visibilitychange",onVisibility);
 return()=>{controller.abort();clearInterval(timer);document.removeEventListener("visibilitychange",onVisibility);};
 },[checklist]);
 useEffect(()=>{const controller=new AbortController();const signal=controller.signal;setLoading(true);setError("");(async()=>{
 const res=await fetch("/api/dev/bungie-catalogue"+(checklist?"":"?includeDetections=1"+(isPicker?"&includeVariants=1":"")),{signal});const meta=await res.json();if(!res.ok)throw Error(meta.error||"Catalogue unavailable");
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
 return (isPicker&&isQuickplayName(name)&&(group==="Needs review"||!!opsCatalogueLabel(group)))||isEndgameCategory(group)||["Arena Ops","Pinnacle Ops","Lawless Frontier","Conquests"].includes(group)||/\b(the message|destiny calls|veil containment)\b/i.test(name)||/savath.n.s spire|world tier|solo ops|fireteam ops/i.test(label)||(["Crucible Ops","Trials of Osiris","Iron Banner"].includes(group)&&CRUCIBLE.test(label)&&!/private match|trials of the nine|crimson doubles/i.test(label));
 }).map(([hash,a])=>({hash,name:a.displayProperties?.name||a.originalDisplayProperties?.name||"(Unnamed activity)",category:classify(a,types[String(a.activityTypeHash)]?.displayProperties?.name||"",[...(a.activityModeHashes??[]),...(a.directActivityModeHash?[a.directActivityModeHash]:[])].map(h=>modes[String(h)]?.displayProperties?.name||"").join(" ")),modes:[...new Set([...(a.activityModeHashes??[]),...(a.directActivityModeHash?[a.directActivityModeHash]:[])])].map(h=>modes[String(h)]?.displayProperties?.name||String(h)).join(", "),modeIds:(a.activityModeTypes??[]).join(", "),power:a.activityLightLevel??0,description:a.displayProperties?.description??"",redacted:!!a.redacted,available:active.has(hash)}));
 if(isPicker&&!signal.aborted)setPickerCatalogue(result);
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
 if(checklist){
 const index:Record<string,string[]>={};
 const all=Object.entries(activities).map(([hash,a])=>({hash,name:normalize(a.displayProperties?.name||a.originalDisplayProperties?.name||""),category:classify(a,types[String(a.activityTypeHash)]?.displayProperties?.name||"",[...(a.activityModeHashes??[]),...(a.directActivityModeHash?[a.directActivityModeHash]:[])].map(h=>modes[String(h)]?.displayProperties?.name||"").join(" "))}));
 for(const row of result){const name=normalize(row.name),custom=/:\s*customize$/.test(name)&&customizeCategories.has(row.category),base=name.replace(/:\s*customize$/,"");index[row.hash]=all.filter(a=>a.category===row.category&&(a.name===name||(custom&&(a.name===base||a.name.startsWith(base+":")||a.name.startsWith(base+" - ")||a.name.startsWith(base+" ("))))).map(a=>a.hash);}
 if(!signal.aborted){setAliases(index);setDefinitions(activities);}
 }
 result.sort((a,b)=>CATEGORY_ORDER.indexOf(a.category)-CATEGORY_ORDER.indexOf(b.category)||a.name.localeCompare(b.name)||a.hash.localeCompare(b.hash));if(!signal.aborted){setRows(result);setDefinitions(activities);setModeDefinitions(modes);setTypeDefinitions(types);setVersion(meta.version);setPage(0);if(!checklist){setReports(meta.reports??[]);setAssignments(meta.assignments??[]);setVariants(meta.variants??[]);}}
 })().catch(e=>{if(!signal.aborted)setError(String(e.message??e));}).finally(()=>{if(!signal.aborted)setLoading(false);});return()=>controller.abort();},[reload,checklist,isPicker]);
 const catalogueRows=useMemo(()=>{
 const assigned=new Set(assignments.map(a=>a.hash));
 const merged=rows.filter(r=>!assigned.has(r.hash));
 for(const a of assignments){
 const existing=rows.find(r=>r.hash===a.hash),d=definitions[a.hash],report=reports.find(r=>r.reference_hash===a.hash||r.director_hash===a.hash);
 merged.push({hash:a.hash,name:report?activityTitle(report,definitions,modeDefinitions,typeDefinitions):d?.displayProperties?.name||d?.originalDisplayProperties?.name||a.name,category:a.category,modes:existing?.modes??"",modeIds:existing?.modeIds||a.mode_ids,power:d?.activityLightLevel??0,description:d?.displayProperties?.description??"Manually classified from a verified PGCR",redacted:!!d?.redacted,available:existing?.available??false});
 }
 return merged.sort((a,b)=>CATEGORY_ORDER.indexOf(a.category)-CATEGORY_ORDER.indexOf(b.category)||a.name.localeCompare(b.name)||a.hash.localeCompare(b.hash));
 },[rows,assignments,definitions,reports,modeDefinitions,typeDefinitions]);
 const moveExtra=async(r:Row)=>{
 const target=choices[r.hash];if(!target||saving)return;
 setSaving(r.hash);setAssignmentError("");
 try{const res=await fetch("/api/dev/bungie-checklist/category",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({hash:r.hash,name:r.name,category:target})});const data=await res.json();if(!res.ok)throw Error(data.error||"Assignment failed");assignmentRevision.current++;setAssignments(data.assignments);setPage(0);}
 catch(e){setAssignmentError(String(e));}finally{setSaving("");}
 };
 const extras=useMemo(()=>{
 if(!checklist||loading||error)return [];
 const known=new Set(catalogueRows.flatMap(r=>[r.hash,...(aliases[r.hash]??[])]));
 const found=new Map<string,Row>();
 for(const report of reports){
 const hashes=[report.reference_hash,report.director_hash].filter(h=>h&&h!=="0");
 if(hashes.some(h=>known.has(h)))continue;
 const hash=hashes.find(h=>definitions[h]?.displayProperties?.name||definitions[h]?.originalDisplayProperties?.name)||hashes[0]||"unknown:"+report.instance;
 if(found.has(hash))continue;
 const a=definitions[hash];
 found.set(hash,{hash,name:activityTitle(report,definitions,modeDefinitions,typeDefinitions),category:"Extras",modes:"",modeIds:String(report.mode),power:a?.activityLightLevel??0,description:(a?.displayProperties?.description??"")+" · PGCR "+report.instance+" · Reference "+report.reference_hash+" · Director "+report.director_hash,redacted:!!a?.redacted,available:false});
 }
 return [...found.values()].sort((a,b)=>a.name.localeCompare(b.name)||a.hash.localeCompare(b.hash));
 },[checklist,loading,error,catalogueRows,aliases,reports,definitions,modeDefinitions,typeDefinitions]);
 const displayRows=useMemo(()=>[...catalogueRows,...extras],[catalogueRows,extras]);
 const categories=useMemo(()=>{const counts=new Map<string,number>();for(const row of displayRows)counts.set(row.category,(counts.get(row.category)??0)+1);return [...CATEGORY_ORDER,...(counts.has("Needs review")?["Needs review"]:[]),...(checklist?["Extras"]:[])].map(name=>[name,counts.get(name)??0] as const);},[displayRows,checklist]);
 const filtered=useMemo(()=>displayRows.filter(r=>(category==="All"||r.category===category)&&[r.name,r.hash,r.modes,r.modeIds,r.category,r.description].join(" ").toLowerCase().includes(query.toLowerCase())),[displayRows,category,query]);
 const detectedHashes=useMemo(()=>new Set(reports.flatMap(r=>[r.reference_hash,r.director_hash]).filter(Boolean)),[reports]);
 const detected=(r:Row)=>r.category==="Extras"||assignments.some(a=>a.hash===r.hash)||detectedHashes.has(r.hash)||(aliases[r.hash]??[]).some(h=>detectedHashes.has(h));
 const control={background:"#202936",color:"#e5edf8",border:"1px solid #485568",padding:"10px",borderRadius:6};
 const [hideConfigured,setHideConfigured]=useState(false);
 const [pickerDetection,setPickerDetection]=useState<"all"|"detected"|"undetected">("all");
 const pickerGroups=useMemo(()=>{
 if(!isPicker)return [];
 type Group={key:string;name:string;category:string;variants:VariantEvidence[];catalogue:Row[];text:string};
 const groups=new Map<string,Group>();
 const catalogue=new Map([...pickerCatalogue,...catalogueRows].map(r=>[r.hash,r]));
 const assigned=new Map(assignments.map(r=>[r.hash,r]));
 const observed=new Set<string>();
 const groupFor=(name:string,category:string,disambiguate="")=>{
 const base=baseActivityName(name),key=JSON.stringify([category,activityLinkKey(base,category),disambiguate]);
 let group=groups.get(key);if(!group){group={key,name:base,category,variants:[],catalogue:[],text:""};groups.set(key,group);}return group;
 };
 const ambiguous=/^(?:unknown(?: activity)?|activity|customize|matchmade|raid|dungeon|strike|patrol|standard|normal|advanced|expert|master|grandmaster|legend|legendary|ultimate|contest|(?:solo|fireteam|arena|pinnacle|crucible) ops)$/i;
 const seen=new Set<string>();
 for(const variant of variants){
 const key=bungieSignatureKey(variant);if(seen.has(key))continue;seen.add(key);
 const hashes=[...new Set([variant.director_hash,variant.reference_hash])].filter(h=>h&&h!=="0");
 hashes.forEach(h=>observed.add(h));
 const candidates=hashes.map(hash=>{
 const d=definitions[hash],r=catalogue.get(hash),manual=assigned.get(hash);
 const name=manual?.name||r?.name||d?.displayProperties?.name||d?.originalDisplayProperties?.name||"";
 const type=d?typeDefinitions[String(d.activityTypeHash)]?.displayProperties?.name??"":"";
 const modes=d?[...(d.activityModeHashes??[]),...(d.directActivityModeHash?[d.directActivityModeHash]:[])].map(h=>modeDefinitions[String(h)]?.displayProperties?.name??"").join(" "):"";
 const explicitOps=manual?opsCatalogueLabel(manual.category):quickplayOpsCategory(
   ["Quickplay",name,type,modes,d?.originalDisplayProperties?.name??"",d?.selectionScreenDisplayProperties?.name??""],
   [d?.displayProperties?.description??"",d?.originalDisplayProperties?.description??"",d?.selectionScreenDisplayProperties?.description??""]);
 return {name,category:manual?.category||r?.category||(d?classify(d,type,modes):"Extras"),manual:!!manual,explicitOps};
 });
 // A single report goes into exactly one presentation group, even when both
 // identifier definitions appear in the catalogue. Conflicting manual
 // classifications are kept in Review, not automatically merged.
 const manualCategories=new Set(candidates.filter(c=>c.manual).map(c=>c.category));
 const named=candidates.filter(c=>c.name&&!ambiguous.test(baseActivityName(c.name)));
 const namedEndgame=named.filter(c=>isEndgameCategory(c.category));
 // Prefer a named endgame activity over a generic/internal definition from
 // its paired hash. Two conflicting named raids/dungeons still require review.
 // One paired definition can simply say Quickplay while its companion
 // explicitly identifies the queue. Prefer that explicit category, but
 // conflicting explicit Ops categories still require owner review.
 const quickplayCandidates=named.filter(c=>isQuickplayName(c.name));
 const quickplayOnly=quickplayCandidates.length>0&&quickplayCandidates.length===named.length;
 const quickplayOps=quickplayCandidates.filter(c=>!!c.explicitOps);
 const quickplayCategories=new Set((quickplayOnly?candidates:quickplayOps).map(c=>c.explicitOps).filter(Boolean));
 const specific=named.find(c=>c.manual)??namedEndgame[0]??quickplayOps[0]??named[0];
 const label=specific?.name||activityTitle(variant,definitions,modeDefinitions,typeDefinitions);
 const inferredCategory=quickplayOnly&&manualCategories.size===1?[...manualCategories][0]:quickplayOnly&&!manualCategories.size&&quickplayCategories.size===1?[...quickplayCategories][0]:specific?.category;
 const opsCategory=opsCatalogueLabel(inferredCategory??"");
 const specificNames=new Set((namedEndgame.length?namedEndgame:named).map(c=>{
   const base=baseActivityName(c.name);
   return opsCategory&&isQuickplayName(base)?activityLinkKey(base,opsCategory):base.toLowerCase();
 }));
 const needsReview=manualCategories.size>1||specificNames.size>1||ambiguous.test(baseActivityName(label))||(!manualCategories.size&&quickplayCategories.size>1)||inferredCategory==="Needs review";
 const category=needsReview?"Needs review":inferredCategory??"Extras";
 const group=groupFor(label,category,needsReview?JSON.stringify([variant.reference_hash,variant.director_hash,variant.mode]):"");
 group.variants.push(variant);
 group.text+=" "+hashes.join(" ")+" "+candidates.map(c=>c.name).join(" ")+" "+variant.mode+" "+(variant.tier??"unknown");
 }
 // Only add catalogue suggestions not already represented by a PGCR pair.
 for(const row of catalogue.values()){
 if(observed.has(row.hash))continue;
 const group=groupFor(row.name,row.category);group.catalogue.push(row);group.text+=" "+row.name+" "+row.hash+" "+row.description;
 }
 return [...groups.values()].sort((a,b)=>a.category.localeCompare(b.category)||a.name.localeCompare(b.name));
 },[isPicker,variants,pickerCatalogue,catalogueRows,assignments,definitions,modeDefinitions,typeDefinitions]);
 const [reviewOnly,setReviewOnly]=useState(false);
 const choicesByGroup=useMemo(()=>pickerGroups.map(g=>{
 const labels=new Map<string,BungieSignature[]>();
 const evidence=g.variants.map(v=>({v,label:identifyDifficulty(definitions[v.director_hash],definitions[v.reference_hash],g.category,v.tier)}));
 // For tiers outside the confirmed mapping, ambiguous display-name evidence
 // still requires review. The mapped 6–11 tiers have an explicit label.
 const labelTiers=new Map<string,Set<number>>();
 for(const {v,label} of evidence){if(!label||v.tier===null)continue;const tiers=labelTiers.get(label)??new Set<number>();tiers.add(v.tier);labelTiers.set(label,tiers);}
 const unresolved:BungieSignature[]=[];
 for(const {v,label} of evidence){
 if(label&&!labels.has(label))labels.set(label,[]);
 if(v.tier===null)continue;
 const signature={reference_hash:v.reference_hash,director_hash:v.director_hash,mode:v.mode,tier:v.tier};
 if(!label||g.category==="Needs review"||(!difficultyForTier(v.tier)&&(labelTiers.get(label)?.size??0)>1)){unresolved.push(signature);continue;}
 labels.get(label)!.push(signature);
 }
 for(const row of g.catalogue){const label=identifyDifficulty(definitions[row.hash],undefined,g.category);if(label&&!labels.has(label))labels.set(label,[]);}
 // Show an explicitly unverified Standard draft for recognizable endgame
 // parents even when the manifest has no difficulty display name.
 if(!labels.size&&isEndgameCategory(g.category))labels.set("Standard",[]);
 const difficulties=[...labels].map(([label,signatures])=>({label,signatures})).sort((a,b)=>a.label.localeCompare(b.label));
  const status=activityVerificationStatus(g.category,g.variants.length,difficulties.filter(d=>d.signatures.length).length,unresolved.length,difficulties.filter(d=>!d.signatures.length).length);
 return {group:g,choice:{name:g.name,category:g.category,difficulties,unresolved},status,needsReview:status!=="Difficulty confirmed"};
 }),[pickerGroups,definitions]);
 if(picker){
 const categories=[...new Set(pickerGroups.map(g=>g.category))];
 const matches=choicesByGroup.filter(({group:g,needsReview})=>(!hideConfigured||!picker.linkedKeys.has(activityLinkKey(g.name,g.category)))&&(!reviewOnly||needsReview)&&(pickerDetection==="all"||(pickerDetection==="detected"&&g.variants.length>0)||(pickerDetection==="undetected"&&!g.variants.length))&&(category==="All"||category===g.category)&&[g.name,g.category,g.text].join(" ").toLowerCase().includes(query.trim().toLowerCase())&&(!picker.legacyHash||g.variants.some(v=>v.reference_hash===picker.legacyHash||v.director_hash===picker.legacyHash)||g.catalogue.some(r=>r.hash===picker.legacyHash)));
 const visiblePage=Math.min(page,Math.max(0,Math.ceil(matches.length/24)-1));
 return <section className="destiny-picker">
 {loading?<p>Loading Bungie activities…</p>:error?<div role="alert">{error} <button type="button" onClick={()=>setReload(n=>n+1)}>Retry</button></div>:<>
 <div className="destiny-link-controls"><button type="button" aria-pressed={!reviewOnly} onClick={()=>{setReviewOnly(false);setPage(0);}}>All activities</button><button type="button" aria-pressed={reviewOnly} onClick={()=>{setReviewOnly(true);setPage(0);}}>Needs verification ({choicesByGroup.filter(g=>g.needsReview).length})</button><button type="button" aria-pressed={hideConfigured} onClick={()=>{setHideConfigured(value=>!value);setPage(0);}}>Hide configured activities</button></div>
 <div className="destiny-link-controls"><input aria-label="Search Bungie activities" placeholder="Search activity name" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/><select aria-label="Bungie category" value={category} onChange={e=>{setCategory(e.target.value);setPage(0);}}><option value="All">All Bungie categories</option>{categories.map(g=><option key={g}>{g}</option>)}</select><select aria-label="Detection status" value={pickerDetection} onChange={e=>{setPickerDetection(e.target.value as "all"|"detected"|"undetected");setPage(0);}}><option value="all">All activities</option><option value="detected">Detected</option><option value="undetected">Catalogue only</option></select></div>
 <p className="destiny-link-muted">{matches.length.toLocaleString()} activity groups{hideConfigured?" · Configured activities hidden":""}. Unconfirmed activities can be configured as drafts.</p>
 <div className="destiny-picker-results">{matches.slice(visiblePage*24,visiblePage*24+24).map(({group:g,choice,status})=><article className="destiny-activity-group" key={g.key}>
 <div className="destiny-link-row destiny-friendly-row"><div><strong>{activityLinkTitle(g.name,g.category)}</strong><small>{g.category} · {choice.difficulties.map(d=>d.label+(d.signatures.length?"":" (draft)")).join(" / ")||"Difficulty not confirmed"} · {status}</small></div><button type="button" disabled={picker.disabled} onClick={()=>picker.onStart(choice)}>{picker.linkedKeys.has(activityLinkKey(g.name,g.category))?"Edit activity":"Configure activity"}</button></div>
 <details className="destiny-advanced"><summary>Advanced details</summary>
 {g.variants.map(v=><p className="destiny-link-muted" key={bungieSignatureKey(v)}>Director {v.director_hash||"—"} · Reference {v.reference_hash||"—"} · Mode {v.mode} · Tier {v.tier??"unknown"} · {v.count} samples · PGCR {v.instance}</p>)}
 {g.catalogue.map(r=><p className="destiny-link-muted" key={r.hash}>{r.name} · {r.hash} · catalogue only</p>)}
 </details></article>)}</div>
 {!matches.length&&<p>No activity groups match the current filters.</p>}
 <div className="destiny-link-controls"><button type="button" disabled={!visiblePage} onClick={()=>setPage(visiblePage-1)}>Previous</button><span>Page {visiblePage+1} / {Math.max(1,Math.ceil(matches.length/24))}</span><button type="button" disabled={(visiblePage+1)*24>=matches.length} onClick={()=>setPage(visiblePage+1)}>Next</button></div></>}
 </section>;
 }
 return <main style={{minHeight:"100vh",background:"#10151e",color:"#e5edf8",padding:"24px",fontFamily:"system-ui,sans-serif"}}>
 <a href="/account" style={{color:"#9cc8ff"}}>Back to Account</a><h1>{checklist?"DESTINY 2 // ACTIVITY DETECTION CHECKLIST":"BUNGIE API // ACTIVITY CATALOGUE"}</h1>{checklist?<p>{catalogueRows.filter(detected).length} / {catalogueRows.length} detected · {extras.length} extras · {scanState?.processed??0} global PGCRs sampled · Dashboard refreshes every 60 seconds while visible</p>:<a href="/checklist" style={{color:"#9cc8ff"}}>Open detection checklist</a>}{checklist&&<p>Global scanner · {scanState?("Activated "+scanState.activated+" · Cursor "+scanState.cursor+" · Last scan "+(scanState.last_scan??"Pending")):"Awaiting first scheduled scan"}</p>}{checklist&&syncError&&<p role="alert" style={{color:"#ff9292"}}>{syncError}</p>}<p>Developer only · Current and rotating activities · {catalogueRows.length.toLocaleString()} definitions</p><p style={{overflowWrap:"anywhere",color:"#aab8ca"}}>{version}</p>
 {!checklist&&<button style={control} onClick={()=>setReload(n=>n+1)} disabled={loading}>Reload Manifest</button>}{assignmentError&&<p role="alert" style={{color:"#ff9292"}}>{assignmentError}</p>}
 {loading?<p>Loading Bungie activity definitions…</p>:error?<p role="alert" style={{color:"#ff9292"}}>{error}</p>:<>
 <p>Includes Director availability and curated rotating activity candidates from the Manifest. Off-Director definitions may include historical variants; their current rotation eligibility is not independently verified.</p>
 <div style={{display:"flex",gap:10,flexWrap:"wrap",margin:"18px 0"}}><input aria-label="Search activities" style={{...control,flex:"1 1 220px"}} placeholder="Search name, hash, mode…" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/><select aria-label="Category" style={control} value={category} onChange={e=>{setCategory(e.target.value);setPage(0);}}><option value="All">All categories ({displayRows.length})</option>{categories.map(([name,count])=><option key={name} value={name}>{name} ({count})</option>)}</select></div>
 <div style={{display:"flex",flexWrap:"wrap",gap:6}}>{categories.map(([name,count])=><button key={name} style={{...control,borderColor:category===name?"#9cc8ff":"#485568"}} onClick={()=>{setCategory(category===name?"All":name);setPage(0);}}>{name} · {checklist?displayRows.filter(r=>r.category===name&&detected(r)).length+"/":""}{count}</button>)}</div>
 <p>{filtered.length.toLocaleString()} matching definitions · Page {page+1} / {Math.max(1,Math.ceil(filtered.length/100))}</p>
 <div style={{overflowX:"auto"}}><table style={{width:"100%",borderCollapse:"collapse",textAlign:"left"}}><thead><tr>{["Activity","Category","Modes / IDs","Hash",checklist?"Detection":"Power"].map(h=><th key={h} style={{padding:10,borderBottom:"1px solid #485568"}}>{h}</th>)}</tr></thead><tbody>{filtered.slice(page*100,page*100+100).map(r=><tr key={r.hash} style={{borderBottom:"1px solid #303b4b"}}><td style={{padding:10}}><strong>{activityLinkTitle(r.name,r.category)}</strong>{r.redacted?" [Redacted]":""}<div style={{fontSize:12,color:"#aab8ca",maxWidth:480}}>{r.description}</div></td><td>{r.category}<div style={{fontSize:12,color:r.available?"#9de2b2":"#aab8ca"}}>{r.category==="Extras"?"Unmatched PGCR":assignments.some(a=>a.hash===r.hash)?"Manually classified":r.available?"In Director":"Manifest candidate"}</div></td><td>{r.modes||"—"}<div style={{fontSize:12}}>{r.modeIds}</div></td><td><button style={control} title="Copy activity hash" onClick={()=>void navigator.clipboard.writeText(r.hash).catch(()=>setError("Clipboard unavailable"))}>{r.hash}</button></td><td>{checklist?<strong style={{color:detected(r)?"#9de2b2":"#aab8ca"}}>{detected(r)?"Detected":"Undetected"}</strong>:r.power||"—"}{checklist&&r.category==="Extras"&&/^\d+$/.test(r.hash)&&<div style={{display:"flex",gap:6,flexWrap:"wrap",marginTop:8}}><select aria-label={"Category for "+r.name} style={control} value={choices[r.hash]??""} onChange={e=>setChoices(prev=>({...prev,[r.hash]:e.target.value}))}><option value="">Select category</option>{CATEGORY_ORDER.map(name=><option key={name} value={name}>{name}</option>)}</select><button style={control} disabled={!choices[r.hash]||!!saving} onClick={()=>void moveExtra(r)}>{saving===r.hash?"Saving…":"Move to category"}</button></div>}</td></tr>)}</tbody></table></div>
 <div style={{display:"flex",gap:10,marginTop:16}}><button style={control} disabled={page===0} onClick={()=>setPage(p=>p-1)}>Previous</button><button style={control} disabled={(page+1)*100>=filtered.length} onClick={()=>setPage(p=>p+1)}>Next</button></div></>}
 </main>;
}
