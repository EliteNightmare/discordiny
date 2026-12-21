import {useEffect,useRef,useState} from "react";
import type {ActivityLootPayload} from "./ActivityLootOverlay";
import "./EndgameSlotRunner.css";
type Encounter={name:string;cleared:boolean;rewards:Record<string,number>};
type Result={encounters:Encounter[];totalEncounters:number;fullClear:boolean;xp:number;weapon?:ActivityLootPayload["weapons"][number];weapons?:ActivityLootPayload["weapons"];rewards?:Record<string,number>};
type Props={activity:{id:string|number;name:string;type:string};backgroundImage?:string;featured?:boolean;onClose:()=>void;onEncounterLoot:(materials:Record<string,number>)=>void;onFinished:(loot:ActivityLootPayload)=>void};
export default function EndgameSlotRunner(props:Props){
 const latest=useRef(props);latest.current=props;
 const [result,setResult]=useState<Result|null>(null);
 const [encounterNames,setEncounterNames]=useState<string[]>([]);
 const [remaining,setRemaining]=useState(0);
 const [visible,setVisible]=useState(0);
 const [error,setError]=useState("");
 const [done,setDone]=useState(false);
 const startRequest=useRef<Promise<{remainingSeconds:number;durationSeconds:number;encounters:string[]}>|null>(null);
 const finishRequest=useRef<Promise<Result>|null>(null);
 useEffect(()=>{
  let live=true;let timer:number|undefined;
  const post=async(phase:string)=>{const response=await fetch("/api/game/activity/run",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({activityId:props.activity.id,phase})});const data=await response.json();if(!response.ok||!data.success)throw new Error(data.error??"Activity failed");return data;};
  const fail=(e:unknown)=>{if(live)setError(e instanceof Error?e.message:"Activity failed");};
  if(!startRequest.current)startRequest.current=post("start");
  startRequest.current.then(state=>{
   if(!live)return;
   setEncounterNames(state.encounters??[]);
   const duration=Math.max(1,state.durationSeconds);
   const endAt=Date.now()+Math.max(0,state.remainingSeconds)*1000+1000;
   const tick=()=>{
    if(!live)return;
    const left=Math.max(0,Math.ceil((endAt-Date.now())/1000));
    setRemaining(left);
    setVisible(Math.max(0,Math.min(state.encounters.length-1,Math.floor((duration-left)/(duration/state.encounters.length)))));
    if(left>0){timer=window.setTimeout(tick,500);return;}
    // Only the authoritative, time-gated finish call can commit loot, cache
    // objectives and announcements. Do not fetch a completed run up front.
    if(!finishRequest.current)finishRequest.current=post("finish").then(data=>{if(!data.result)throw new Error("Missing activity result");return data.result as Result;});
    finishRequest.current.then(run=>{
     if(!live)return;
     setResult(run);setVisible(run.encounters.length);setDone(true);
     run.encounters.forEach(encounter=>{if(Object.values(encounter.rewards??{}).some(n=>n>0))latest.current.onEncounterLoot(encounter.rewards);});
     const weapons=(run.weapons?.length?run.weapons:run.weapon?[run.weapon]:[]).filter(w=>w.dropped&&w.name);
     latest.current.onFinished({weapons,materials:run.encounters.length?{}:run.rewards??{},xp:run.xp??0});
     timer=window.setTimeout(()=>latest.current.onClose(),3000);
    }).catch(fail);
   };
   tick();
  }).catch(fail);
  return()=>{live=false;if(timer!==undefined)window.clearTimeout(timer);};
 },[props.activity.id]);
 const current=result?.encounters[visible-1];
 const total=result?.totalEncounters??result?.encounters.length??0;
 return <section className="endgame-slot-runner" style={props.backgroundImage?{backgroundImage:`linear-gradient(180deg,rgba(10,15,23,.82),#101620 85%),url("${props.backgroundImage}")`}:undefined}>
 <header><small>{props.featured?"FEATURED · 2× MATERIALS":props.activity.type.toUpperCase()}</small><h3>{props.activity.name}</h3></header>
 {error?<div className="endgame-slot-error"><p>{error}</p><button onClick={props.onClose}>Dismiss</button></div>:!result?<>{encounterNames.length?<><div className="endgame-slot-progress" aria-label="Encounter progress">{encounterNames.map((name,i)=><i key={i} style={i<visible?{background:"#93a9c5"}:undefined} title={name}/>)}</div><small>ENCOUNTER {Math.min(visible+1,encounterNames.length)}/{encounterNames.length}</small><div className="endgame-slot-current"><strong>{encounterNames[visible]??"Resolving activity"}</strong><span>{Math.floor(remaining/60)}:{String(remaining%60).padStart(2,"0")} REMAINING</span></div></>:<div className="endgame-slot-status">Launching activity…</div>}</>:<>
 <div className="endgame-slot-progress" aria-label="Encounter progress">{Array.from({length:total},(_,i)=><i key={i} className={i<visible?(result.encounters[i]?.cleared?"clear":"wipe"):""}/>)}</div>
 <small>ENCOUNTER {visible}/{total}</small>
 <div className="endgame-slot-current"><strong>{done?(result.fullClear?"ACTIVITY CLEARED":"FIRETEAM WIPED"):current?.name??"Preparing encounter"}</strong><span className={current?.cleared?"clear":"wipe"}>{current?(current.cleared?"CHECKPOINT CLEARED":"WIPE"):""}</span></div>
 <div className="endgame-slot-history">{result.encounters.slice(0,visible).map((e,i)=><div key={i}><span>{e.name}</span><b className={e.cleared?"clear":"wipe"}>{e.cleared?"✓":"×"}</b></div>)}</div>
 </>}
 </section>;
}
