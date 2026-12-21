import {useEffect,useRef,useState} from "react";
import type {ActivityLootPayload} from "./ActivityLootOverlay";
import "./EndgameSlotRunner.css";
type EncounterStatus={name:string;cleared:boolean};
type Encounter=EncounterStatus&{rewards:Record<string,number>};
type Result={encounters:Encounter[];totalEncounters:number;fullClear:boolean;xp:number;weapon?:ActivityLootPayload["weapons"][number];weapons?:ActivityLootPayload["weapons"];rewards?:Record<string,number>};
type RunState={startedAt:number;encounters:string[];resolvedEncounters:EncounterStatus[];nextEncounterSeconds:number;featured?:boolean;result?:Result};
type Props={activity:{id:string|number;name:string;type:string};backgroundImage?:string;featured?:boolean;onClose:()=>void;onEncounterLoot:(materials:Record<string,number>)=>void;onFinished:(loot:ActivityLootPayload)=>void};
class RequestError extends Error{constructor(message:string,readonly status:number){super(message);}}
export default function EndgameSlotRunner(props:Props){
 const latest=useRef(props);latest.current=props;
 const [result,setResult]=useState<Result|null>(null);
 const [encounterNames,setEncounterNames]=useState<string[]>([]);
 const [resolved,setResolved]=useState<EncounterStatus[]>([]);
 const [remaining,setRemaining]=useState(0);
 const [featured,setFeatured]=useState(props.featured);
 const [error,setError]=useState("");
 const startRequest=useRef<Promise<RunState>|null>(null);
 const delivered=useRef(false);
 useEffect(()=>{
  let live=true;let timer:number|undefined;
  const post=async(phase:"start"|"advance",startedAt?:number):Promise<RunState>=>{
   const response=await fetch("/api/game/activity/run",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({activityId:props.activity.id,phase,startedAt})});
   const data=await response.json().catch(()=>({}));
   if(!response.ok||!data.success)throw new RequestError(data.error??"Activity failed",response.status);
   return data;
  };
  const fail=(e:unknown)=>{if(live)setError(e instanceof Error?e.message:"Activity failed");};
  const render=(state:RunState)=>{
   if(!live)return;
   setEncounterNames(state.encounters??[]);
   setResolved(state.resolvedEncounters??[]);
   if(state.featured!==undefined)setFeatured(state.featured);
   if(state.result){
    const run=state.result;
    setResult(run);setRemaining(0);
    if(!delivered.current){
     delivered.current=true;
     run.encounters.forEach(encounter=>{if(Object.values(encounter.rewards??{}).some(n=>n>0))latest.current.onEncounterLoot(encounter.rewards);});
     const weapons=(run.weapons?.length?run.weapons:run.weapon?[run.weapon]:[]).filter(w=>w.dropped&&w.name);
     latest.current.onFinished({weapons,materials:run.encounters.length?{}:run.rewards??{},xp:run.xp??0});
    }
    timer=window.setTimeout(()=>latest.current.onClose(),3000);
    return;
   }
   if(!Number.isFinite(state.nextEncounterSeconds)){fail(new Error("Missing encounter timer. Reload to resume."));return;}
   // Browser time only animates the current encounter. The Worker decides
   // whether that encounter cleared or wiped before another can start.
   const endAt=Date.now()+Math.max(0,state.nextEncounterSeconds)*1000;
   const advance=async()=>{
    if(!live)return;
    try{render(await post("advance",state.startedAt));}
    catch(e){
     if(!live)return;
     // Retry a transient network/settlement failure with the very same run ID.
     if(!(e instanceof RequestError)||e.status>=500||e.status===429)timer=window.setTimeout(advance,2000);
     else fail(e);
    }
   };
   const tick=()=>{
    if(!live)return;
    const left=Math.max(0,Math.ceil((endAt-Date.now())/1000));
    setRemaining(left);
    if(left>0){timer=window.setTimeout(tick,250);return;}
    void advance();
   };
   tick();
  };
  if(!startRequest.current)startRequest.current=post("start");
  startRequest.current.then(render).catch(fail);
  return()=>{live=false;if(timer!==undefined)window.clearTimeout(timer);};
 },[props.activity.id]);
 const failedEncounter=result?.encounters.find(encounter=>!encounter.cleared);
 const visible=resolved.length;
 const total=result?.totalEncounters??encounterNames.length;
 return <section className="endgame-slot-runner" style={props.backgroundImage?{backgroundImage:`linear-gradient(180deg,rgba(10,15,23,.82),#101620 85%),url("${props.backgroundImage}")`}:undefined}>
 <header><small>{featured?"FEATURED · 2× MATERIALS":props.activity.type.toUpperCase()}</small><h3>{props.activity.name}</h3></header>
 {!!encounterNames.length&&<div className="endgame-slot-progress" aria-label="Encounter progress">{encounterNames.map((name,i)=><i key={i} className={resolved[i]?(resolved[i].cleared?"clear":"wipe"):""} title={`${name}: ${resolved[i]?(resolved[i].cleared?"Cleared":"Wiped"):"Pending"}`}/>)}</div>}
 {error?<div className="endgame-slot-error"><p>{error}</p><button onClick={props.onClose}>Dismiss</button></div>:!result?<>{encounterNames.length?<><small>ENCOUNTER {Math.min(visible+1,total)}/{total}</small><div className="endgame-slot-current"><strong>{encounterNames[visible]??"Resolving activity"}</strong><span>{remaining>0?`${Math.floor(remaining/60)}:${String(remaining%60).padStart(2,"0")} REMAINING`:"Resolving encounter…"}</span></div></>:<div className="endgame-slot-status">Launching activity…</div>}</>:<>
 <small>ENCOUNTER {visible}/{total}</small>
 <div className="endgame-slot-current endgame-slot-result" role="status"><strong className={result.fullClear?"clear":"wipe"}>{result.fullClear?"ACTIVITY CLEARED":failedEncounter?`Wiped at ${failedEncounter.name}`:"Fireteam wiped"}</strong></div>
 </>}
 </section>;
}
