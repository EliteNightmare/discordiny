import ArmorySuggestionsButton from "../components/ArmorySuggestionsButton";
import PlayerProfileViewer,{FeedPlayerLink,playerViewerEnabled} from "../components/PlayerProfileViewer";
import type {OrbitProfileProgress} from "../../shared/live-orbit";
import {getExplorationEngramIcon} from "../lib/explorationIcons";
import {EXPLORATION_DESTINATIONS} from "../../shared/exploration-rewards";
import { cacheKindFromFeedType, cacheFeedIsWeekly } from "../../shared/pinnacle-caches";
import { getCurrencyIcon, getUpgradeMaterialIcon, getUiIcon } from "../lib/uiIcons";
import { getWeaponImage } from "../lib/weaponIcons";
import { getDestinationBanner as destinationImage } from "../lib/destinationBanners";
import { groupFeedEvents } from "../lib/groupFeedEvents";
import FeedWeaponIcon from "../components/FeedWeaponIcon";
import { fetchProfileSnapshot, invalidateProfileSnapshot } from "../lib/profileRequest";
import { fetchGlobalActivityFeed, subscribeGlobalFeedRefresh } from "../lib/globalFeedRequest";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import TopBar from "../components/TopBar";
import "./Profile.css";


type ProfileResponse = {
  authenticated: boolean;
  orbitProgress?: OrbitProfileProgress;
  activityStats?: {runs:number;activeDays:number;activitySeconds:number};
  user: { id:number; discord_id:string; username:string; global_name:string|null; avatar:string|null };
  profile: { level:number; exp:number; power:number; zone:string };
  level: { current:number; max:number|null; powerBonusCap?:number; totalXp:number; currentXp:number; nextXp:number; percentage:number };
  power: { total:number; breakdown:{ weapons:number; armor:number; artifacts:number; level:number } };
  weapons: { owned:number; total:number; masterworked?:number };
  currencies: Record<string,number>;
  upgradeMaterials: Record<string,number>;
};
type FeedEvent = { id:number; playerId?:number; player:string; avatarUrl:string|null; activity:string; activityType:string; bundleId?:string; origin?:"destiny2"|"discordiny"; result:string; weapon:{name:string;adept:boolean}|null; createdAt:string };
const DESTINATIONS = EXPLORATION_DESTINATIONS.map(name=>[name,name.toLowerCase().replace(/ /g,"_")] as const);
function formatFeedTime(createdAt:string, now:number):string {
  const parsed=Date.parse(createdAt.includes("T")?createdAt:`${createdAt.replace(" ","T")}Z`);
  if(!Number.isFinite(parsed))return "";
  const seconds=Math.max(0,Math.floor((now-parsed)/1000));
  if(seconds<60)return "JUST NOW";
  const minutes=Math.floor(seconds/60);if(minutes<60)return `${minutes}M AGO`;
  const hours=Math.floor(minutes/60);if(hours<24)return `${hours}H AGO`;
  const days=Math.floor(hours/24);if(days<7)return `${days}D AGO`;
  return new Date(parsed).toLocaleDateString(undefined,{month:"short",day:"numeric"}).toUpperCase();
}
const fmt=(value:number)=>Number(value||0).toLocaleString();
const pretty=(s:string)=>s.replace(/[_-]/g," ").replace(/\b\w/g,c=>c.toUpperCase());
function ProfileOrbitProgress({progress}:{progress:OrbitProfileProgress|undefined}){
  const current=progress?.orbits.find(orbit=>orbit.id===progress.currentOrbit);
  return <section className="profile-block profile-orbits" data-orbit={progress?.currentOrbit??undefined} aria-label="Orbital exploration progress">
    <div className="profile-block-header"><div><div className="profile-eyebrow">EXPLORATION</div><h2>{current?.name??"Orbital Exploration"}</h2></div>
      {progress&&<span className="profile-orbit-total"><strong>{progress.unlocked}/{progress.total}</strong><small>Destinations unlocked</small></span>}
    </div>
    {progress?<><div className="profile-orbit-grid">{progress.orbits.map(orbit=>{
      const active=orbit.id===progress.currentOrbit;
      const complete=orbit.unlocked===orbit.total;
      return <div key={orbit.id} data-orbit={orbit.id} className={"profile-orbit-card"+(active?" current":"")+(orbit.unlocked?" unlocked":"")}>
        <div className="profile-orbit-card-heading"><img src={getExplorationEngramIcon(orbit.id)} alt=""/><div><strong>{orbit.name}</strong><small>{active?(complete?"Current · Complete":"Current orbit"):complete?"Complete":orbit.unlocked?"Unlocked":"Locked"}</small></div><b>{orbit.unlocked}/{orbit.total}</b></div>
        <div className="profile-orbit-meter" role="progressbar" aria-label={orbit.name+" destination unlocks"} aria-valuenow={orbit.unlocked} aria-valuemax={orbit.total} aria-valuemin={0}>
          {Array.from({length:orbit.total},(_,i)=><span key={i} className={i<orbit.unlocked?"filled":""}/>)}
        </div>
      </div>;
    })}</div><p className="profile-orbit-next">{progress.nextDestination?<><span>{progress.unlocked===0?"Awaiting deployment":"Next destination"}</span><strong>{progress.nextDestination}</strong></>:<strong>✓ All destinations unlocked</strong>}</p></>:<p className="profile-help">Orbit progress temporarily unavailable.</p>}
  </section>;
}
function Profile(){
  const [profileViewer,setProfileViewer]=useState<{playerId?:number}|null>(null);
  const [data,setData]=useState<ProfileResponse|null>(null);
  const [feed,setFeed]=useState<FeedEvent[]>([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const [traveling,setTraveling]=useState(false);
  const [travelOpen,setTravelOpen]=useState(false);
  const [titleOpen,setTitleOpen]=useState(false);
  const [settingsOpen,setSettingsOpen]=useState(false);
  const [sivaEnabled,setSivaEnabled]=useState(()=>{try{return window.localStorage.getItem("discordiny:siva-animation")!=="off";}catch{return true;}});
  const [feedError,setFeedError]=useState(false);
  const [feedLoading,setFeedLoading]=useState(true);
  const [feedClock,setFeedClock]=useState(Date.now());
  const feedRefreshingRef=useRef(false);
  const profileMainRef=useRef<HTMLDivElement|null>(null);
  const globalFeedRef=useRef<HTMLElement|null>(null);
  useEffect(()=>{
    let active=true;
    async function load(){
      try {
        const result=await fetchProfileSnapshot<ProfileResponse>(0);
        if(!result.authenticated)throw new Error("Please sign in to view your profile.");
        if(active){setData(result);}
      }catch(e){if(active)setError(e instanceof Error?e.message:"Could not load profile");}
      finally{if(active)setLoading(false);}
    }
    void load();
    const refresh=()=>void load();
    window.addEventListener("discordiny-tracker-loot",refresh);
    return ()=>{active=false;window.removeEventListener("discordiny-tracker-loot",refresh);};
  },[]);
  const loadGlobalActivityFeed=useCallback(async()=>{
    if(feedRefreshingRef.current)return;
    feedRefreshingRef.current=true;
    try{
      const response=await fetchGlobalActivityFeed();
      const result=await response.json() as {authenticated?:boolean;events?:FeedEvent[]};
      if(!response.ok||!result.authenticated)throw new Error("Unable to load feed");
      setFeed(Array.isArray(result.events)?result.events:[]);setFeedError(false);
    }catch{setFeedError(true);}
    finally{feedRefreshingRef.current=false;setFeedLoading(false);}
  },[]);
  useEffect(()=>{
    if(!data)return;
    const stop=subscribeGlobalFeedRefresh(()=>void loadGlobalActivityFeed());
    const clock=window.setInterval(()=>setFeedClock(Date.now()),30000);
    return ()=>{stop();window.clearInterval(clock);};
  },[data?.user.id,loadGlobalActivityFeed]);

  useEffect(()=>{
    if(!data)return;
    const main=profileMainRef.current,rail=globalFeedRef.current;
    if(!main||!rail)return;
    const sync=()=>rail.style.setProperty("--global-feed-max-height",`${Math.max(0,Math.floor(main.getBoundingClientRect().height))}px`);
    sync();
    const observer=new ResizeObserver(sync);observer.observe(main);
    window.addEventListener("resize",sync);
    return ()=>{observer.disconnect();window.removeEventListener("resize",sync);};
  },[data,travelOpen]);
  const currencies=useMemo(()=>Object.entries(data?.currencies||{}).sort(([a],[b])=>a.localeCompare(b)),[data]);
  const materials=useMemo(()=>Object.entries(data?.upgradeMaterials||{}).sort(([a],[b])=>a.localeCompare(b)),[data]);
  async function travel(destination:string){
    if(!data||destination===data.profile.zone||traveling)return;
    setTraveling(true);setError("");
    try{
      const response=await fetch("/api/game/travel",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({destination})});
      const result=await response.json() as {success?:boolean;zone?:string;error?:string};
      if(!response.ok||!result.success)throw new Error(result.error||"Travel failed");
      invalidateProfileSnapshot();
      setData(previous=>previous?{...previous,profile:{...previous.profile,zone:result.zone||destination}}:previous);
      setTravelOpen(false);
    }catch(e){setError(e instanceof Error?e.message:"Travel failed");}
    finally{setTraveling(false);}
  }
  if(loading)return <><TopBar/><main className="profile-page profile-page-static"><div className="profile-loading">Loading Guardian profile…</div></main></>;
  if(!data)return <><TopBar/><main className="profile-page profile-page-static"><div className="profile-error">{error||"Profile unavailable"}</div></main></>;
  const name=data.user.global_name||data.user.username;
  const avatar=data.user.avatar?`https://cdn.discordapp.com/avatars/${data.user.discord_id}/${data.user.avatar}.png?size=128`:null;
  const capped=data.level.current>=250;
  function changeSivaEnabled(enabled:boolean){setSivaEnabled(enabled);try{window.localStorage.setItem("discordiny:siva-animation",enabled?"on":"off");}catch{/* Storage may be unavailable. */}}
  return <div className="profile-screen"><TopBar/><main className="profile-page profile-page-static"><div className="profile-container profile-redesign">
    <div className="profile-main-and-feed"><div className="profile-main-stack" ref={profileMainRef}>
    <header className="guardian-hero">
      <div className="guardian-identity">{avatar?<img className="profile-avatar" src={avatar} alt=""/>:<div className="profile-avatar profile-avatar-placeholder">{name.slice(0,1)}</div>}
        <div><div className="profile-eyebrow">GUARDIAN DOSSIER</div><h1>{name}</h1><div className="profile-title">NO TITLE EQUIPPED</div><div className="guardian-subtitle">LEVEL {fmt(data.level.current)}</div><div className="profile-collection-stats"><span>{fmt(data.weapons.owned)} / {fmt(data.weapons.total)} Unlocked</span><span>{data.weapons.masterworked===undefined?"—":fmt(data.weapons.masterworked)} / {fmt(data.weapons.total)} Masterworked</span></div></div></div>
      <div className="guardian-power"><span className="profile-power-label"><img className="profile-power-icon" src={getUiIcon("progression/power.png")} alt=""/>TOTAL POWER</span><strong>{fmt(data.power.total)}</strong></div>
      <div className="profile-hero-actions" role="group" aria-label="Profile actions">
        {playerViewerEnabled()&&<button className="profile-find-player" type="button" onClick={()=>setProfileViewer({})}>Find Player</button>}
        <button type="button" onClick={()=>setTitleOpen(true)}>Change Title</button>
        <button type="button" onClick={()=>setSettingsOpen(true)}>⚙ Settings</button>
        <ArmorySuggestionsButton/>
      </div>
    </header>
    {error&&<div className="travel-error" role="alert">{error}</div>}
    <div className="profile-duo">
      <section className="profile-block guardian-level"><div className="profile-block-header"><div><div className="profile-eyebrow">PROGRESSION</div><h2>Level {fmt(data.level.current)}</h2></div></div>
        <div className="xp-header"><span>XP TO LEVEL {fmt(data.level.current+1)}</span><span>{fmt(data.level.currentXp)} / {fmt(data.level.nextXp)}</span></div>
        <div className="xp-bar"><div className="xp-bar-fill" style={{width:`${Math.min(100,Math.max(0,data.level.percentage))}%`}}/></div>
        <div className="guardian-metrics"><div><span>TOTAL XP</span><strong>{fmt(data.level.totalXp)}</strong></div><div><span>LEVEL POWER</span><strong>+{fmt(data.power.breakdown.level)}</strong></div></div>
        <p className="profile-help">{capped?"Level-based Power is capped at Level 250. You can continue leveling indefinitely.":"Every level grants Power until Level 250. XP progression continues after that."}</p>
      </section>
      <section className="profile-block"><div className="profile-block-header"><div><div className="profile-eyebrow">POWER SOURCES</div><h2>Power Breakdown</h2></div></div>
        <div className="guardian-metrics power-metrics">{Object.entries(data.power.breakdown).map(([key,value])=><div key={key}><span className="profile-power-label"><img className="profile-power-icon" src={getUiIcon(({weapons:"general/weapon.png",armor:"general/armor.png",artifacts:"general/artifact.png",level:"progression/level.png"} as const)[key as keyof typeof data.power.breakdown])} alt=""/>{pretty(key)}</span><strong>{fmt(value)}</strong></div>)}</div>
      </section>
    </div>
    {window.location.hostname==="beta.discordiny.com"?<ProfileOrbitProgress progress={data.orbitProgress}/>:
    <section className="profile-block travel-director"><div className="profile-block-header"><div><div className="profile-eyebrow">DESTINATION DIRECTOR</div><h2>Travel</h2></div></div>
      <button className="travel-director-trigger" type="button" aria-expanded={travelOpen} onClick={()=>setTravelOpen(open=>!open)}>
        <span className="travel-trigger-image" style={{backgroundImage:`linear-gradient(90deg,rgba(5,12,22,.1),rgba(5,12,22,.85)),url("${destinationImage(data.profile.zone)}")`}}/>
        <span className="travel-trigger-copy"><small>CURRENT DESTINATION</small><strong>{data.profile.zone}</strong><em>{travelOpen?"CLOSE DIRECTOR ↑":"SELECT DESTINATION ↓"}</em></span>
      </button>
      {travelOpen&&<div className="travel-director-menu"><div className="travel-destination-grid">{DESTINATIONS.map(([name,image])=><button key={name} type="button" className={`travel-destination-tile ${data.profile.zone===name?"travel-destination-tile-selected":""}`} onClick={()=>void travel(name)} disabled={traveling||data.profile.zone===name} aria-pressed={data.profile.zone===name}>
        <span className="travel-tile-image" style={{backgroundImage:`linear-gradient(0deg,rgba(4,9,18,.9),rgba(4,9,18,.04)),url("${destinationImage(image)}")`}}/><span className="travel-tile-label">{name}</span>{data.profile.zone===name&&<span className="travel-tile-current">CURRENT</span>}
      </button>)}</div>
      <div className="travel-director-footer"><span>{traveling?"Traveling…":"Select a destination to travel immediately."}</span></div></div>}
    </section>}
    <div className="profile-duo profile-resource-duo"><section className="profile-block"><div className="profile-block-header"><div><div className="profile-eyebrow">WALLET</div><h2>All Currencies</h2></div></div>
      {currencies.length?<div className="currency-grid">{currencies.map(([name,amount])=><div className="currency-card" key={name}><div className="currency-card-label">{getCurrencyIcon(name)?<img className="currency-icon" src={getCurrencyIcon(name)} alt=""/>:<span className="currency-fallback">◆</span>}<span className="currency-name">{name}</span></div><strong>{fmt(amount)}</strong></div>)}</div>:<p className="profile-help">No currency balances recorded.</p>}
    </section>
    <section className="profile-block"><div className="profile-block-header"><div><div className="profile-eyebrow">RESOURCES</div><h2>Upgrade Materials</h2></div></div>
      {materials.length?<div className="currency-grid">{materials.map(([name,amount])=><div className="currency-card" key={name}><span className="currency-card-label">{getUpgradeMaterialIcon(name) && <img className="currency-icon" src={getUpgradeMaterialIcon(name)} alt="" loading="lazy" />}<span className="currency-name">{pretty(name)}</span></span><strong>{fmt(amount)}</strong></div>)}</div>:<p className="profile-help">No upgrade materials recorded.</p>}
    </section>
    </div>
    <section className="profile-block"><div className="profile-block-header"><div><div className="profile-eyebrow">GUARDIAN STATISTICS</div><h2>Playtime &amp; Activity</h2></div></div>
      <div className="guardian-metrics power-metrics"><div><span>RECORDED ACTIVITY TIME</span><strong>{data.activityStats ? Math.floor(data.activityStats.activitySeconds/3600)+"h "+Math.floor(data.activityStats.activitySeconds%3600/60)+"m" : "—"}</strong></div><div><span>ACTIVE DAYS</span><strong>{data.activityStats ? fmt(data.activityStats.activeDays) : "—"}</strong></div><div><span>RECORDED RUNS</span><strong>{data.activityStats ? fmt(data.activityStats.runs) : "—"}</strong></div></div><p className="profile-help">Estimated from recorded raid and dungeon durations. Active days and runs include other recorded activities.</p>
    </section></div>
    <aside ref={globalFeedRef} className="global-activity-feed profile-live-feed" aria-label="Global announcements">
      <div className="global-activity-feed-inner">
        <div className="global-activity-feed-heading"><span>LIVE ANNOUNCEMENTS</span><h2>Global Announcements</h2></div>
        {feedError&&<p className="profile-help">Feed temporarily unavailable. Retrying automatically.</p>}
        {groupFeedEvents(feed).slice(0,10).length>0?(
          <div className="global-activity-feed-events">
            {groupFeedEvents(feed).slice(0,10).map(event=><article className={`global-activity-event${event.activityType === "exotic_achievement" ? " global-activity-event-exotic" : event.activityType === "legendary_achievement" ? " global-activity-event-legendary" : event.activityType === "masterwork" ? " global-activity-event-achievement" : event.weapon ? " global-activity-event-drop" : ""}${cacheKindFromFeedType(event.activityType)?" global-cache-"+cacheKindFromFeedType(event.activityType):""}${event.origin==="destiny2"?" global-destiny2-drop":""}`} key={event.id}>
              {event.weapon && !["masterwork", "legendary_achievement", "exotic_achievement"].includes(event.activityType) ? (
                <div className="global-drop-line">
                  <div className="global-activity-event-top">
                    <FeedPlayerLink playerId={event.playerId} player={event.player} avatarUrl={event.avatarUrl} onOpen={id=>setProfileViewer({playerId:id})}/>
                    <span className="global-activity-event-time">{formatFeedTime(event.createdAt, feedClock)}</span>
                  </div>
                  <div className="global-drop-message">
                    <div className="global-drop-icons">{event.drops.map((weapon, index) => <FeedWeaponIcon key={index} name={weapon.name} adept={weapon.adept} image={getWeaponImage(weapon.name)} />)}</div>
                    <div className="global-drop-copy"><span className="global-drop-label">{event.activityType==="weapon_purchase"?(event.drops.length>1?`WEAPON PURCHASES · ${event.drops.length}`:"WEAPON PURCHASE"):event.origin==="destiny2"?(event.drops.length>1?`DESTINY 2 DROPS · ${event.drops.length}`:"DESTINY 2 DROP"):cacheKindFromFeedType(event.activityType)?"CACHE WEAPON DROP":event.activityType==="exploration"?(event.drops.length>1?`DESTINATION DROPS · ${event.drops.length}`:"DESTINATION DROP"):event.drops.length > 1 ? `WEAPON DROPS · ${event.drops.length}` : "WEAPON DROP"}</span><span className="global-drop-source">{cacheKindFromFeedType(event.activityType)?<><img className="global-cache-source-icon" src={`/api/game/cache/icon?kind=${cacheKindFromFeedType(event.activityType)}${cacheFeedIsWeekly(event.activityType)?"&weekly=1":""}`} alt=""/>{event.activity}</>:event.activity}</span></div>
                  </div>
                </div>
              ) : (<>
<div className="global-activity-event-top">
                <FeedPlayerLink playerId={event.playerId} player={event.player} avatarUrl={event.avatarUrl} onOpen={id=>setProfileViewer({playerId:id})}/>
                <span className="global-activity-event-time">{formatFeedTime(event.createdAt,feedClock)}</span>
              </div>
              <span className="global-activity-event-activity">{event.activityType === "masterwork" ? "✦ ACHIEVEMENT ✦" : event.activityType === "legendary_achievement" ? "✦ LEGENDARY ACHIEVEMENT ✦" : event.activityType === "exotic_achievement" ? "✦ EXOTIC ACHIEVEMENT ✦" : event.activity}</span>
              <span className={`global-activity-event-result ${event.result.toLowerCase()}`}>{event.activityType === "masterwork" ? (event.drops.length > 1 ? `✦ ${event.drops.length} WEAPONS MASTERWORKED ✦` : "✦ FULLY MASTERWORKED ✦") : event.activityType === "legendary_achievement" ? `SOURCE COMPLETED · ${event.activity}` : event.activityType === "exotic_achievement" ? `CATEGORY COMPLETED · ${event.activity}` : event.result}</span>
              {event.weapon&&<div className="global-activity-event-weapon global-drop-icons">{event.drops.map((weapon, index) => <FeedWeaponIcon key={index} name={weapon.name} adept={weapon.adept} image={getWeaponImage(weapon.name)} />)}</div>}
            
              </>)}
</article>)}
          </div>
        ):<div className="global-activity-feed-empty"><span className="global-activity-feed-pulse" aria-hidden="true"/><strong>{feedLoading?"CONNECTING TO FEED":"WAITING FOR WEAPON DROPS"}</strong><p>Weapon drops earned today by players appear here.</p></div>}
      </div>
    </aside></div>
    {titleOpen&&<div className="profile-modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setTitleOpen(false);}}><section className="profile-modal" role="dialog" aria-modal="true" aria-labelledby="profile-title-dialog"><div className="profile-modal-heading"><h2 id="profile-title-dialog">Change Title</h2><button type="button" aria-label="Close" onClick={()=>setTitleOpen(false)}>×</button></div><p>No titles are available yet.</p><div className="profile-coming-soon"><strong>Coming Soon</strong><p>Titles will appear here once they are added to Discordiny.</p></div></section></div>}
    {settingsOpen&&<div className="profile-modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setSettingsOpen(false);}}><section className="profile-modal" role="dialog" aria-modal="true" aria-labelledby="profile-settings-dialog"><div className="profile-modal-heading"><h2 id="profile-settings-dialog">Settings</h2><button type="button" aria-label="Close" onClick={()=>setSettingsOpen(false)}>×</button></div><label className="profile-setting-row"><span><strong>Homepage SIVA animation</strong><small>Show the animated SIVA effects on the homepage.</small></span><input type="checkbox" checked={sivaEnabled} onChange={e=>changeSivaEnabled(e.target.checked)}/></label><p className="profile-help">Your preference is saved on this device.</p></section></div>}
    {profileViewer&&<PlayerProfileViewer initialPlayerId={profileViewer.playerId} onClose={()=>setProfileViewer(null)}/>}
  </div></main></div>;
}
export default Profile;
