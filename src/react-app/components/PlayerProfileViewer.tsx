import {useEffect,useId,useRef,useState,type FormEvent} from "react";
import {createPortal} from "react-dom";
import type {PlayerDirectoryEntry,PlayerProfile,PlayerSearchResponse} from "../../shared/player-profile";
import {getUiIcon} from "../lib/uiIcons";
import {getExplorationEngramIcon} from "../lib/explorationIcons";
import "./PlayerProfileViewer.css";

export const playerViewerEnabled=()=>window.location.hostname==="beta.discordiny.com"||import.meta.env.DEV;
export function FeedPlayerLink({playerId,player,avatarUrl,onOpen}:{playerId?:number;player:string;avatarUrl?:string|null;onOpen:(id:number)=>void}){
  const identity=<>{avatarUrl&&<img className="global-activity-event-avatar" src={avatarUrl} alt=""/>}<strong className="global-activity-event-player">{player}</strong></>;
  return playerViewerEnabled()&&typeof playerId==="number"&&playerId>0
    ?<button type="button" className="global-activity-event-player-row feed-player-link" aria-label={`View ${player}'s profile`} title={`View ${player}'s profile`} onClick={()=>onOpen(playerId)}>{identity}</button>
    :<div className="global-activity-event-player-row">{identity}</div>;
}

const fmt=(n:number)=>Number(n||0).toLocaleString();
const progress=(n:number,total:number)=>total>0?Math.max(0,Math.min(100,n/total*100)):0;
function Meter({value,total,label}:{value:number;total:number;label:string}){
  return <div className="player-viewer-meter" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={Math.max(1,total)} aria-valuenow={Math.max(0,Math.min(value,Math.max(1,total)))}><span style={{width:progress(value,total)+"%"}}/></div>;
}
async function request<T>(url:string,signal:AbortSignal):Promise<T>{
  const response=await fetch(url,{credentials:"include",cache:"no-store",signal});
  const body=await response.json().catch(()=>null);
  if(!response.ok||!body)throw new Error(body?.error||"Unable to load player information. Please try again.");
  return body as T;
}
function Identity({player}:{player:PlayerDirectoryEntry}){
  return <><img src={player.avatarUrl} alt="" className="player-viewer-avatar"/><div className="player-viewer-identity"><strong>{player.name}</strong><small>@{player.username}</small></div></>;
}
function Stats({profile}:{profile:PlayerProfile}){
  const {player,level,power,weapons,orbitProgress,activityStats}=profile;
  const orbit=orbitProgress.orbits.find(o=>o.id===orbitProgress.currentOrbit);
  return <div className="player-viewer-stats">
    <div className="player-viewer-hero">
      <div className="player-viewer-person"><Identity player={player}/></div>
      <div className="player-viewer-power"><small>POWER</small><strong><img src={getUiIcon("progression/power.png")} alt=""/>{fmt(power.total)}</strong></div>
    </div>
    <div className="player-viewer-section">
      <div className="player-viewer-section-head"><h3>Guardian progression</h3><strong>Level {fmt(level.current)}</strong></div>
      <Meter value={level.currentXp} total={level.nextXp} label="Level experience"/>
      <div className="player-viewer-subline"><span>{fmt(level.currentXp)} / {fmt(level.nextXp)} XP</span><span>{fmt(level.totalXp)} total XP</span></div>
      <div className="player-viewer-metrics player-viewer-power-breakdown">{(["weapons","armor","artifacts","level"] as const).map(key=><div key={key}><small>{key} power</small><strong>{fmt(power.breakdown[key])}</strong></div>)}</div>
    </div>
    <div className="player-viewer-section">
      <div className="player-viewer-section-head"><h3>Weapon collection</h3><strong>{fmt(weapons.owned)} / {fmt(weapons.total)}</strong></div>
      <Meter value={weapons.owned} total={weapons.total} label="Weapons unlocked"/>
      <div className="player-viewer-section-head player-viewer-masterwork"><span>Masterworked</span><strong>{fmt(weapons.masterworked)} / {fmt(weapons.total)}</strong></div>
      <Meter value={weapons.masterworked} total={weapons.total} label="Weapons masterworked"/>
    </div>
    <div className="player-viewer-section">
      <div className="player-viewer-section-head"><h3>Orbital exploration</h3><strong>{orbit?.name??"Awaiting deployment"}</strong></div>
      <div className="player-viewer-orbits">{orbitProgress.orbits.map(o=><div className="player-viewer-orbit" key={o.id} data-orbit={o.id} data-active={o.id===orbitProgress.currentOrbit}>
        <div><img src={getExplorationEngramIcon(o.id)} alt=""/><span>{o.name}</span><b>{o.unlocked}/{o.total}</b></div>
        <Meter value={o.unlocked} total={o.total} label={o.name+" destinations unlocked"}/>
      </div>)}</div>
      <div className="player-viewer-subline"><span>{orbitProgress.unlocked}/{orbitProgress.total} destinations unlocked</span><span>{orbitProgress.nextDestination?`Next: ${orbitProgress.nextDestination}`:"All destinations unlocked"}</span></div>
    </div>
    <div className="player-viewer-section">
      <h3>Activity statistics</h3>
      <div className="player-viewer-metrics"><div><small>Recorded runs</small><strong>{activityStats?fmt(activityStats.runs):"—"}</strong></div><div><small>Active days</small><strong>{activityStats?fmt(activityStats.activeDays):"—"}</strong></div><div><small>Estimated activity time</small><strong>{activityStats?`${fmt(Math.floor(activityStats.activitySeconds/3600))}h ${Math.floor(activityStats.activitySeconds%3600/60)}m`:"—"}</strong></div></div>
      <p className="player-viewer-hint">Time is estimated from recorded raid and dungeon durations.</p>
    </div>
  </div>;
}
export default function PlayerProfileViewer({initialPlayerId,onClose}:{initialPlayerId?:number;onClose:()=>void}){
  const ref=useRef<HTMLDialogElement>(null),heading=useId();
  const [query,setQuery]=useState("");
  const [submitted,setSubmitted]=useState<{query:string}|null>(null);
  const [selected,setSelected]=useState<number|null>(initialPlayerId??null);
  const [profile,setProfile]=useState<PlayerProfile|null>(null);
  const [results,setResults]=useState<PlayerDirectoryEntry[]|null>(null);
  const [searchError,setSearchError]=useState("");
  const [profileError,setProfileError]=useState("");
  const [searchLoading,setSearchLoading]=useState(false);
  const [profileLoading,setProfileLoading]=useState(!!initialPlayerId);
  useEffect(()=>{
    const dialog=ref.current;
    if(dialog&&!dialog.open)dialog.showModal();
    return ()=>{if(dialog?.open)dialog.close();};
  },[]);
  useEffect(()=>{
    if(!submitted)return;
    const controller=new AbortController();
    setSearchLoading(true);setSearchError("");setResults(null);
    request<PlayerSearchResponse>("/api/game/players/search?q="+encodeURIComponent(submitted.query),controller.signal)
      .then(data=>{if(!controller.signal.aborted)setResults(data.players);})
      .catch(error=>{if(!controller.signal.aborted)setSearchError(error.message);})
      .finally(()=>{if(!controller.signal.aborted)setSearchLoading(false);});
    return ()=>controller.abort();
  },[submitted]);
  useEffect(()=>{
    if(selected===null){setProfile(null);setProfileLoading(false);setProfileError("");return;}
    const controller=new AbortController();
    setProfile(null);setProfileError("");setProfileLoading(true);
    request<PlayerProfile>("/api/game/players/"+selected,controller.signal)
      .then(data=>{if(!controller.signal.aborted)setProfile(data);})
      .catch(error=>{if(!controller.signal.aborted)setProfileError(error.message);})
      .finally(()=>{if(!controller.signal.aborted)setProfileLoading(false);});
    return ()=>controller.abort();
  },[selected]);
  function search(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const value=query.trim();
    if(value.length<2)return;
    setSelected(null);setSubmitted({query:value});
  }
  function open(id:number){setProfile(null);setProfileLoading(true);setSelected(id);}
  return createPortal(<dialog ref={ref} className="player-viewer" aria-labelledby={heading} onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <div className="player-viewer-inner">
      <header className="player-viewer-header"><h2 id={heading}>Player profiles</h2><button className="player-viewer-close" type="button" aria-label="Close profile viewer" onClick={onClose}>×</button></header>
      <form className="player-viewer-search" onSubmit={search}><input aria-label="Search by player name or username" placeholder="Search name or username" value={query} onChange={e=>setQuery(e.target.value)} minLength={2} maxLength={80} required/><button type="submit" disabled={query.trim().length<2||searchLoading}>Search</button></form>
      {selected===null&&<p className="player-viewer-hint">Search by the beginning of a player’s name or username.</p>}
      {selected!==null?<>{submitted&&<button type="button" className="player-viewer-back" onClick={()=>setSelected(null)}>← Search results</button>}{profileLoading?<p className="player-viewer-status" role="status">Loading profile…</p>:profileError?<p className="player-viewer-status player-viewer-error" role="alert">{profileError}</p>:profile&&profile.player.id===selected?<Stats profile={profile}/>:null}</>:<div className="player-viewer-results" aria-live="polite">
        {searchLoading?<p className="player-viewer-status">Searching…</p>:searchError?<p className="player-viewer-status player-viewer-error">{searchError}</p>:results?.length===0?<p className="player-viewer-status">No matching Beta players found.</p>:results?.map(player=><button type="button" className="player-viewer-result" key={player.id} onClick={()=>open(player.id)}><Identity player={player}/><span aria-hidden="true">›</span></button>)}
      </div>}
    </div>
  </dialog>,document.body);
}
