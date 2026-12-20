import {useEffect,useState} from "react";
import {BETA_TRACKER_NOTICE} from "../../shared/weekly-caches";

type Health={lastContact:number|null};
const STALE_MS=5*60_000;
// Shared in-flight request: opening the weekly popup while the Director refreshes
// never creates two simultaneous requests for the same aggregate status.
let inflight:Promise<Health>|undefined;
function fetchHealth(){
  if(!inflight)inflight=fetch("/api/game/tracker-health",{credentials:"include",cache:"no-store"})
    .then(async r=>{
      if(!r.ok)throw Error("Tracker status unavailable");
      const data=await r.json() as Health;
      if(data.lastContact!==null&&(!Number.isFinite(data.lastContact)||data.lastContact<0))throw Error("Invalid tracker status");
      return data;
    }).finally(()=>{inflight=undefined;});
  return inflight;
}
export default function TrackerHealthNotice({className}:{className:string}){
  const [health,setHealth]=useState<Health|null>(null);
  const [clock,setClock]=useState(Date.now);
  useEffect(()=>{
    let mounted=true;
    const update=async()=>{
      if(document.visibilityState!=="visible")return;
      try{const status=await fetchHealth();if(mounted)setHealth(status);}
      catch{if(mounted)setHealth(null);}
      finally{if(mounted)setClock(Date.now());}
    };
    void update();
    const timer=window.setInterval(()=>void update(),60_000);
    document.addEventListener("visibilitychange",update);
    return()=>{mounted=false;window.clearInterval(timer);document.removeEventListener("visibilitychange",update);};
  },[]);
  const connected=health?.lastContact!=null&&clock-health.lastContact<STALE_MS;
  const title=connected?"TRACKER CONNECTED · BETA":health?"TRACKER UNAVAILABLE · BETA":"IN-GAME TRACKING · BETA";
  const detail=connected?"Collector recently contacted Discordiny. Bungie verification and rewards may still be delayed.":health?"No collector contact in the last five minutes. New in-game progress may be delayed; weekly caches may not be fully completable until tracking resumes.":BETA_TRACKER_NOTICE;
  return <div className={className+(connected?" tracker-connected":"")} role="status" aria-live="polite"><strong>{title}</strong><span>{detail}</span></div>;
}
