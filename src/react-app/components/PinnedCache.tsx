import {CACHE_DEFINITIONS,isCacheKind,type CacheKind,type CacheProgress} from "../../shared/pinnacle-caches";
import {WEEKLY_DEFINITIONS,type WeeklyPinnedProgress,type WeeklyProgress} from "../../shared/weekly-caches";
import DirectorTooltip,{CompletedActivitiesHint} from "./DirectorTooltip";
import "./PinnedCache.css";

export type CachePin={period:"daily";kind:CacheKind;day?:number}|{period:"weekly";kind:CacheKind};
const STORAGE_KEY="discordiny:director-cache-pin:v1";
export function readCachePin():CachePin|null{
  try{
    const value=JSON.parse(localStorage.getItem(STORAGE_KEY)??"null");
    if(!value||!isCacheKind(value.kind))return null;
    if(value.period==="weekly")return {period:"weekly",kind:value.kind};
    if(value.period==="daily")return {period:"daily",kind:value.kind,...(Number.isSafeInteger(value.day)&&value.day>=0?{day:value.day}:{})};
  }catch{/* disabled or malformed storage */}
  return null;
}
export function saveCachePin(pin:CachePin|null){
  try{if(pin)localStorage.setItem(STORAGE_KEY,JSON.stringify(pin));else localStorage.removeItem(STORAGE_KEY);}catch{/* preference remains valid in memory */}
}
export function sameCachePin(a:CachePin|null,b:CachePin){
  return !!a&&a.period===b.period&&a.kind===b.kind&&(a.period!=="daily"||b.period!=="daily"||a.day===b.day);
}
export function pinnedDailyProgress(caches:CacheProgress[],pin:Extract<CachePin,{period:"daily"}>){
  const available=caches.filter(c=>c.kind===pin.kind).sort((a,b)=>b.day-a.day);
  return available.find(c=>c.day===pin.day)??available[0];
}
export function toPinnedWeekly(cache:WeeklyProgress):WeeklyPinnedProgress{
  const {kind,weekStart,website,inGame,ready,receipt,choiceReceipt}=cache;
  return {kind,weekStart,website,inGame,ready,opened:!!receipt,choiceRedeemed:!!choiceReceipt};
}
function PinIcon(){return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M16 9V4l1-1H7l1 1v5c0 1-3 2-3 4v1h14v-1c0-2-3-3-3-4z"/><path d="M12 14v7"/></svg>;}
export function CachePinButton({active,onClick,label}:{active:boolean;onClick:()=>void;label:string}){
  return <button type="button" className="cache-pin-button" aria-pressed={active} aria-label={(active?"Unpin ":"Pin ")+label} title={(active?"Unpin ":"Pin ")+label} onClick={onClick}><PinIcon/><span>{active?"Pinned":"Pin"}</span></button>;
}
function Objective({label,completed,required,names,eligibleNames}:{label:string;completed:number;required:number;names?:string[];eligibleNames?:string[]}){
  const line=<span className="pinned-cache-objective"><span><span>{label}{(names||eligibleNames)&&<span className="director-info-symbol" aria-hidden="true">i</span>}</span><b>{completed}/{required}</b></span><progress max={required} value={completed} aria-label={label}/></span>;
  if(names)return <CompletedActivitiesHint names={names}>{line}</CompletedActivitiesHint>;
  if(eligibleNames)return <DirectorTooltip className="director-objective-hint" focusable content={eligibleNames.length?<span className="director-tooltip-list">{[...new Set(eligibleNames)].sort().map(name=><span key={name}>{name}</span>)}</span>:<span>No matching activities yet.</span>}>{line}</DirectorTooltip>;
  return line;
}
export default function PinnedCache({pin,daily,weekly,error,onOpen,onUnpin}:{pin:CachePin;daily?:CacheProgress;weekly?:WeeklyPinnedProgress;error:string;onOpen:()=>void;onUnpin:()=>void}){
  const isWeekly=pin.period==="weekly",name=isWeekly?WEEKLY_DEFINITIONS[pin.kind].name:CACHE_DEFINITIONS[pin.kind].name;
  const status=isWeekly?weekly?.opened?(weekly.choiceRedeemed?"REDEEMED":"SELECTION AVAILABLE"):weekly?.ready?"READY TO OPEN":weekly?"IN PROGRESS":"LOADING…":daily?.claimed?"REDEEMED":daily?.ready?"READY TO OPEN":daily?"IN PROGRESS":"LOADING…";
  return <section className={`director-pinned-cache cache-${pin.kind}`} aria-label="Pinned cache objectives">
    <div className="pinned-cache-header"><img src={`/api/game/cache/icon?kind=${pin.kind}${isWeekly?"&weekly=1":""}`} alt=""/><div><h2>{name}</h2><small>{status}</small></div><CachePinButton active onClick={onUnpin} label={name}/></div>
    {!isWeekly&&daily&&daily.objectives.map(o=><Objective key={o.key} label={o.label} completed={Math.min(o.required,o.completed.length)} required={o.required} names={o.completed.map(a=>a.name)}/>)}
    {isWeekly&&weekly&&<><h3>Discordiny</h3>{weekly.website.map(o=><Objective key={o.key+":"+o.count} label={o.label} completed={o.completed} required={o.required} names={o.completedActivities}/>)}<h3>Destiny 2</h3>{weekly.inGame.map(o=><Objective key={o.key} label={o.label} completed={o.completed} required={o.required} eligibleNames={o.eligibleActivities.map(a=>a.name)}/>)}</>}
    {error&&isWeekly&&<small role="status" className="pinned-cache-error">{error}</small>}
    <button className="pinned-cache-open" type="button" onClick={onOpen}>{(isWeekly?weekly?.ready:daily?.ready)?"VIEW CACHE":"VIEW OBJECTIVES"} <span aria-hidden="true">›</span></button>
  </section>;
}
