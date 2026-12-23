import OrbitExploration from "../components/OrbitExploration";
import {EXPLORATION_DESTINATIONS as DESTINATIONS} from "../../shared/exploration-rewards";
import ExplorationTokenReward from "../components/ExplorationTokenReward";
import {invalidateProfileSnapshot} from "../lib/profileRequest";
import { dailyResetIndex, secondsUntilDailyReset } from "../../shared/daily-reset";
import { useEffect, useRef, useState } from "react";
import "./Home.css";
import background from "../assets/background.jpg";
import TopBar from "../components/TopBar";
import { getDestinationBanner as imageForDestination } from "../lib/destinationBanners";
import { getPinnacleBanner, getPinnacleImage } from "../lib/pinnacleBanners";
import { getEndgameBanner } from "../lib/endgameBanners";
import { getUiIcon } from "../lib/uiIcons";
import { CACHE_DEFINITIONS, type CacheProgress } from "../../shared/pinnacle-caches";
import type { WeeklyStatus } from "../../shared/weekly-caches";
import { dailyCacheEntries, weeklyCacheEntries, remainingCaches, type HomeCacheEntry } from "../lib/homeCacheProgress";
import ActivityLootOverlay, { type ActivityLootPayload, type LevelProgress } from "../components/ActivityLootOverlay";

type User = { id: number; username: string; global_name: string | null; avatar: string | null };
type Profile = {
  profile: { level: number; power: number; zone: string };
  level: { percentage: number; currentXp: number; nextXp: number };
  weapons: { owned: number; masterworked: number; total: number };
};
type FeaturedActivity = { id: string; name: string; type: string; weapon_source?: string };
type Exploration = {
  serverTime: number;
  player: { destination: string; explore: { elapsedSeconds: number; maxSeconds: number; tokenIntervalSeconds?:number }; showdown?: { daily: {remainingCharges:number;maxCharges:number} } };
  rotation?: {dailyShowdown:{activity:FeaturedActivity|null;remainingSeconds:number}};
  featuredEndgame?: { raids:FeaturedActivity[];dungeons:FeaturedActivity[];remainingSeconds:number };
  pinnacleCaches?: CacheProgress[];
};
type NewsItem = { id: number; slug: string; title: string; subtitle?: string; category: string; status: string; published_at: string | null };
function formatDuration(seconds: number) { const s = Math.max(0,Math.floor(seconds)); return `${String(Math.floor(s/3600)).padStart(2,'0')}:${String(Math.floor(s%3600/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`; }
function DailyCountdown() {
  const [remaining,setRemaining] = useState(() => secondsUntilDailyReset(Math.floor(Date.now()/1000)));
  useEffect(() => { const update = () => setRemaining(secondsUntilDailyReset(Math.floor(Date.now()/1000))); update(); const id = window.setInterval(update,1000); return () => window.clearInterval(id); },[]);
  return <span className="dh-rotation-timer" aria-label="Time until next daily rotation">ROTATES IN {formatDuration(remaining)} UTC</span>;
}
function NewsPreview() {
  const [items,setItems] = useState<NewsItem[]>([]);
  useEffect(() => { const controller = new AbortController(); fetch('/api/news/articles',{ credentials:'include',signal:controller.signal }).then(r => r.ok ? r.json() : null).then(data => { if(!controller.signal.aborted) setItems((data?.articles ?? []).filter((item: NewsItem) => item.status === 'published')); }).catch(() => {}); return () => controller.abort(); },[]);
  const latestArticle = items.find(item => item.category !== 'PATCHNOTES');
  const latestPatch = items.find(item => item.category === 'PATCHNOTES');
  return <section className="dh-news-preview dh-section" aria-labelledby="dh-news-title"><div className="dh-section-heading"><div><SectionLabel>TRANSMISSIONS</SectionLabel><h2 id="dh-news-title">LATEST NEWS</h2></div></div><div className="dh-news-grid">{[{item:latestArticle, label:'ARTICLES',path:'/articles'},{item:latestPatch,label:'PATCHNOTES',path:'/patchnotes'}].map(({item,label,path}) => <a key={label} className="dh-news-card" href={item ? `${path}/${encodeURIComponent(item.slug)}` : path}><SectionLabel>{label}</SectionLabel><h3>{item?.title ?? (label === 'ARTICLES' ? 'READ ARTICLES' : 'READ PATCHNOTES')}</h3><p>{item?.subtitle ?? 'See the latest published updates from Discordiny.'}</p><span>READ {label} ↗</span></a>)}</div></section>;
}
type Session = { status: "loading" | "guest" | "authenticated" | "error"; user?: User };


const fishBackground = getPinnacleImage("fishbg.png");
function ActionLink({ href, children, primary = false }: { href: string; children: React.ReactNode; primary?: boolean }) {
  return <a className={`dh-action ${primary ? "dh-action-primary" : ""}`} href={href}>{children}<span aria-hidden="true">↗</span></a>;
}
function SectionLabel({ children }: { children: React.ReactNode }) {
  return <span className="dh-eyebrow">{children}</span>;
}
function FeaturedOperation() {
  return <section className="dh-operation dh-home-events" aria-label="Events"><div className="dh-operation-header"><h2>EVENTS</h2><span className="dh-muted">UNAVAILABLE</span></div><div className="dh-operation-copy"><h3>Coming soon</h3></div></section>;
}
function CacheTrack({entries, weekly, loading, resetAt}: {entries:HomeCacheEntry[];weekly?:boolean;loading:boolean;resetAt?:number}) {
  const remaining=remainingCaches(entries);
  return <div className="dh-cache-track">
    <div className="dh-track-heading"><a href={weekly?"/activities?panel=weekly":"/activities?panel=caches"}>{weekly?"Weekly caches":"Daily caches"} <span aria-hidden="true">↗</span></a><span>{remaining===null?(loading?"Loading…":"Unavailable"):`${remaining} of 4 left`}{weekly&&resetAt? ` · ${Math.max(0,Math.floor((resetAt-Date.now())/86400000))}d ${Math.max(0,Math.floor((resetAt-Date.now())/3600000))%24}h until reset`:""}</span></div>
    <div className="dh-cache-nodes">{entries.map(entry=>{
      const label=entry.status==="claimed"?"Claimed":entry.status==="ready"?"Ready to open":entry.status==="unavailable"?(loading?"Loading":"Unavailable"):`${entry.completed}/${entry.required}`;
      const percent=entry.status==="claimed"||entry.status==="ready"?100:entry.required?100*entry.completed/entry.required:0;
      return <a key={entry.kind} className={`dh-cache-node dh-cache-${entry.kind} ${entry.status}`} href={weekly?"/activities?panel=weekly":"/activities?panel=caches"} title={`${weekly?"Weekly ":""}${CACHE_DEFINITIONS[entry.kind].name}: ${label}`}><img src={`/api/game/cache/icon?kind=${entry.kind}${weekly?"&weekly=1":""}`} alt=""/><strong>{CACHE_DEFINITIONS[entry.kind].name.replace(" Cache","")}</strong><div className="dh-home-meter"><i style={{width:`${percent}%`}}/></div><small>{label}</small></a>;
    })}</div>
  </div>;
}
function bannerStyle(url?:string) {return url?{backgroundImage:`linear-gradient(180deg,rgba(8,12,19,.22),rgba(8,12,19,.92)),url("${url}")`}:undefined;}
function GuestLanding() {
  return <div className="dh-container dh-guest">
    <section className="dh-hero" aria-labelledby="dh-hero-title"><div className="dh-hero-copy"><SectionLabel>DISCORDINY // THE FRONTIER AWAITS</SectionLabel><h1 id="dh-hero-title">BECOME<br/><em>LEGEND.</em></h1><p>Explore distant destinations. Collect Legendary weapons. Conquer challenging activities. Discover the secrets of Discordiny.</p><div className="dh-actions"><ActionLink href="/api/auth/login" primary>BEGIN YOUR JOURNEY</ActionLink><ActionLink href="/about">EXPLORE THE UNIVERSE</ActionLink></div></div><div className="dh-hero-image" role="img" aria-label="Europa, a frozen destination"/><div className="dh-hero-index">01 / DISCOVER YOUR PATH</div></section>
    <section className="dh-section dh-guest-operations" aria-labelledby="dh-guest-operations-title"><div className="dh-section-heading"><div><SectionLabel>YOUR NEXT ADVENTURE</SectionLabel><h2 id="dh-guest-operations-title">ACTIVITIES & OPERATIONS</h2></div><p>A preview of the experiences waiting for your Guardian.</p></div><div className="dh-guest-operations-grid"><div className="dh-guest-activity-card"><SectionLabel>01 / ACTIVITIES</SectionLabel><h3>ACTIVITIES</h3><p>Vanguard operations, challenging encounters, and rewards to earn.</p><span className="dh-guest-card-bottom">GUARDIAN OPERATIONS</span></div><div className="dh-guest-activity-card dh-guest-daily"><SectionLabel>02 / DAILY ROTATION</SectionLabel><h3>DAILY ACTIVITIES</h3><p>Showdowns, Dungeons and Raids rotate daily. Check back for new challenges.</p><DailyCountdown/></div><FeaturedOperation/></div></section>
    <section className="dh-section dh-experience" aria-labelledby="dh-experience-title"><div className="dh-section-heading"><div><SectionLabel>YOUR LEGEND, YOUR WAY</SectionLabel><h2 id="dh-experience-title">THE EXPERIENCE</h2></div></div><div className="dh-feature-grid"><div className="dh-feature"><span className="dh-feature-icon">◇</span><SectionLabel>01 / PROGRESSION</SectionLabel><h3>GROW YOUR GUARDIAN</h3><p>Earn experience, build Power and track your journey across the system.</p></div><div className="dh-feature"><span className="dh-feature-icon">✦</span><SectionLabel>02 / ARSENAL</SectionLabel><h3>COLLECT YOUR LEGACY</h3><p>Discover Legendary weapons, develop your loadout and build your collection.</p></div><div className="dh-feature"><span className="dh-feature-icon">⌁</span><SectionLabel>03 / EXPLORATION</SectionLabel><h3>EXPLORE THE FRONTIER</h3><p>Travel to destinations and collect offline exploration rewards.</p></div></div></section>
    <NewsPreview/>
    <section className="dh-final-cta"><SectionLabel>THE NEXT CHAPTER IS YOURS</SectionLabel><h2>YOUR LEGEND STARTS HERE.</h2><ActionLink href="/api/auth/login" primary>ENTER DISCORDINY</ActionLink></section>
    <footer className="dh-footer"><span>DISCORDINY // SYSTEM ONLINE</span><span>YOUR LEGEND AWAITS</span></footer>
  </div>;
}

function GuardianDashboard({ user }: { user: User }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileError, setProfileError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [exploration, setExploration] = useState<Exploration | null>(null);
  const [weekly,setWeekly] = useState<WeeklyStatus|null>(null);
  const [weeklyLoading,setWeeklyLoading] = useState(true);
  const [activityLoading,setActivityLoading] = useState(true);
  const [explorationError, setExplorationError] = useState("");
  const [claiming, setClaiming] = useState(false);
  const [travelOpen, setTravelOpen] = useState(false);
  const [traveling, setTraveling] = useState(false);
  const travelRef = useRef<HTMLDivElement>(null);
  const [claimMessage, setClaimMessage] = useState("");
  const [lootDrop, setLootDrop] = useState<{ id: number; loot: ActivityLootPayload; before: LevelProgress | null } | null>(null);
  const lootDropCounter = useRef(0);
  const [terminalUnlocked, setTerminalUnlocked] = useState(false);
  const [elapsedTick, setElapsedTick] = useState(0);
  useEffect(() => {
    const interval = window.setInterval(() => setElapsedTick(t => t + 1), 1000);
    return () => window.clearInterval(interval);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/terminal/status", { credentials: "include", signal: controller.signal })
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (!controller.signal.aborted) setTerminalUnlocked(data?.terminalUnlocked === true); })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const refresh=()=>setRetry(n=>n+1);
    const visibleRefresh=()=>{if(document.visibilityState==="visible")refresh();};
    window.addEventListener("discordiny-tracker-loot",refresh);
    document.addEventListener("visibilitychange",visibleRefresh);
    const interval=window.setInterval(visibleRefresh,60000);
    return ()=>{window.removeEventListener("discordiny-tracker-loot",refresh);document.removeEventListener("visibilitychange",visibleRefresh);window.clearInterval(interval);};
  },[]);
  async function loadExploration(signal?: AbortSignal) {
    const response = await fetch("/api/game/activities", { credentials: "include", signal });
    if (!response.ok) throw new Error("Exploration status unavailable");
    const data = await response.json() as Exploration;
    if (!data.player?.explore) throw new Error("Exploration status unavailable");
    if (!signal?.aborted) { setExploration(data); setElapsedTick(0); setExplorationError(""); }
  }
  useEffect(() => {
    const controller = new AbortController();
    loadExploration(controller.signal).catch(() => { if (!controller.signal.aborted) setExplorationError("Exploration status unavailable. Open Activities to check your rewards."); }).finally(()=>{if(!controller.signal.aborted)setActivityLoading(false);});
    return () => controller.abort();
  }, [retry]);
  useEffect(() => {
    function onOutsideClick(event: MouseEvent) {
      if (travelRef.current && !travelRef.current.contains(event.target as Node)) setTravelOpen(false);
    }
    function onEscape(event: KeyboardEvent) { if (event.key === "Escape") setTravelOpen(false); }
    document.addEventListener("mousedown", onOutsideClick);
    document.addEventListener("keydown", onEscape);
    return () => { document.removeEventListener("mousedown", onOutsideClick); document.removeEventListener("keydown", onEscape); };
  }, []);
  async function travel(destination: string) {
    if (!exploration || traveling || destination === exploration.player.destination) { setTravelOpen(false); return; }
    setTraveling(true); setTravelOpen(false); setExplorationError("");
    try {
      const response = await fetch("/api/game/travel", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ destination }),
      });
      const result = await response.json() as { success?: boolean; error?: string };
      if (!response.ok || !result.success) throw new Error(result.error || "Failed to travel.");
      await Promise.all([
        loadExploration(),
        fetch("/api/game/profile?view=overview", { credentials: "include" }).then(r => r.ok ? r.json() : null).then(data => { if (data) setProfile(data); }),
      ]);
    } catch (error) {
      setExplorationError(error instanceof Error ? error.message : "Failed to travel.");
    } finally { setTraveling(false); }
  }
  async function claimExploration() {
    if (!exploration || claiming || elapsed < 300) return;
    setClaiming(true); setClaimMessage("");
    let before: LevelProgress | null = null;
    try {
      const profileResponse = await fetch("/api/game/profile?view=level", { credentials: "include" });
      if (profileResponse.ok) {
        const profileData = await profileResponse.json();
        before = profileData?.level ?? null;
      }
    } catch { /* Loot notification still displays if profile lookup fails. */ }
    try {
      const response = await fetch("/api/game/explore/claim", { method: "POST", credentials: "include" });
      const result = await response.json() as { success?: boolean; error?: string; destination?: string; elapsedSeconds?: number; xp?: number; weapon?: { dropped?: boolean; name?: string | null }; weapons?: Array<{name:string;rarity:string|null;adept:boolean}>; rewards?: Record<string, number> };
      if (!response.ok || !result.success) throw new Error(result.error || "Unable to claim exploration rewards");
      invalidateProfileSnapshot();
      const weapons = result.weapons ?? (result.weapon?.dropped && result.weapon.name
        ? [{ name: result.weapon.name, rarity: null, adept: /\(Adept\)$/i.test(result.weapon.name) }]
        : []);
      setLootDrop({
        id: ++lootDropCounter.current,
        before,
        loot: {
          weapons: weapons.map((weapon: { name: string; rarity: string | null; adept: boolean }) => ({
            dropped: true,
            name: weapon.name,
            rarity: weapon.rarity,
            adept: weapon.adept,
          })),
          materials: result.rewards ?? {},
          xp: result.xp ?? 0,
          source:"Exploration",
        },
      });
      await Promise.all([loadExploration(), fetch("/api/game/profile?view=overview", { credentials: "include" }).then(r => r.ok ? r.json() : null).then(data => { if (data) setProfile(data); })]);
    } catch (error) { setClaimMessage(error instanceof Error ? error.message : "Claim failed"); }
    finally { setClaiming(false); }
  }
  useEffect(() => {
    const controller = new AbortController();
    setProfileError(false);
    fetch("/api/game/profile?view=overview", { credentials: "include", signal: controller.signal })
      .then(async response => { if (!response.ok) throw new Error("Profile unavailable"); return response.json() as Promise<Profile>; })
      .then(data => { if (!controller.signal.aborted) setProfile(data); })
      .catch(() => { if (!controller.signal.aborted) setProfileError(true); });
    return () => controller.abort();
  }, [retry]);
  useEffect(()=>{
    const controller=new AbortController();
    fetch("/api/game/weekly-cache/status",{credentials:"include",cache:"no-store",signal:controller.signal})
      .then(r=>r.ok?r.json() as Promise<WeeklyStatus>:null)
      .then(result=>{if(!controller.signal.aborted)setWeekly(result);})
      .catch(()=>{if(!controller.signal.aborted)setWeekly(null);})
      .finally(()=>{if(!controller.signal.aborted)setWeeklyLoading(false);});
    return ()=>controller.abort();
  },[retry]);
  const displayName = user.global_name || user.username;
  const zone = exploration?.player.destination || profile?.profile.zone || "Cosmodrome";
  const elapsed = Math.min(exploration?.player.explore.maxSeconds ?? 86400, (exploration?.player.explore.elapsedSeconds ?? 0) + elapsedTick);
  const maxSeconds = exploration?.player.explore.maxSeconds || 86400;
  const explorePercentage = Math.min(100, Math.max(0, elapsed / maxSeconds * 100));
  const hours = Math.floor(elapsed / 3600);
  const minutes = Math.floor((elapsed % 3600) / 60);
  const seconds = Math.floor(elapsed % 60);
  const explorationTime = `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  const collectionPercent=profile?.weapons.total?Math.min(100,100*profile.weapons.owned/profile.weapons.total):0;
  const cacheDay=dailyResetIndex(exploration?.serverTime??Math.floor(Date.now()/1000));
  const daily=dailyCacheEntries(exploration?.pinnacleCaches,cacheDay);
  const olderReady=exploration?.pinnacleCaches?.filter(c=>c.day<cacheDay&&c.ready&&!c.claimed).length??0;
  const weeklyEntries=weeklyCacheEntries(weekly);
  const showdown=exploration?.rotation?.dailyShowdown.activity;
  const charges=exploration?.player.showdown?.daily;
  const featured=exploration?.featuredEndgame;
  return <div className="dh-container dh-dashboard dh-home-dashboard">
    <header className="dh-home-heading"><h1>Welcome back, <span>{displayName}</span></h1><a href="/activities">OPEN DIRECTOR ↗</a></header>
    {profileError && <div className="dh-error" role="alert">Guardian data couldn't be loaded. <button type="button" onClick={()=>setRetry(n=>n+1)}>RETRY</button></div>}
    <div className="dh-home-overview">
      <a href="/profile" className="dh-home-panel dh-profile-shortcut">
        <div className="dh-home-panel-heading"><h2>YOUR GUARDIAN</h2><span>Profile ↗</span></div>
        <div className="dh-profile-metrics">
          <div><img src={getUiIcon("progression/power.png")} alt=""/><span>Power<strong>{profile?.profile.power.toLocaleString()??"—"}</strong></span></div>
          <div><img src={getUiIcon("progression/level.png")} alt=""/><span>Level<strong>{profile?.profile.level??"—"}</strong></span></div>
        </div>
        <div className="dh-profile-xp"><span>Level progress</span><strong>{profile?`${Math.floor(profile.level.percentage)}%`:"—"}</strong></div><div className="dh-home-meter"><i style={{width:`${Math.max(0,Math.min(100,profile?.level.percentage??0))}%`}}/></div>
        <div className="dh-collection-heading"><img src={getUiIcon("general/weapon.png")} alt=""/><span>Weapon collection<strong>{profile?`${profile.weapons.owned.toLocaleString()} / ${profile.weapons.total?.toLocaleString()??"—"}`:"—"}</strong></span><b>{profile?.weapons.total?`${collectionPercent.toFixed(1)}%`:"—"}</b></div>
        <div className="dh-home-meter"><i style={{width:`${collectionPercent}%`}}/></div>
      </a>
      <section className="dh-home-panel dh-home-caches"><div className="dh-home-panel-heading"><h2>CACHE PROGRESSION</h2><DailyCountdown/></div>
        <CacheTrack entries={daily} loading={activityLoading}/>
        {olderReady>0&&<a href="/activities?panel=caches" className="dh-pending-choice">{olderReady} previous daily {olderReady===1?"cache":"caches"} ready to claim ↗</a>}
        <CacheTrack entries={weeklyEntries} weekly loading={weeklyLoading} resetAt={weekly?.resetAt}/>
      </section>
    </div>
    <nav className="dh-home-shortcuts" aria-label="Quick access">
      <a href="/activities"><span className="dh-shortcut-symbol" aria-hidden="true">◇</span><strong>Activities</strong><span>↗</span></a>
      <a className="dh-fishing-shortcut" href="/activities#director-fishing" style={bannerStyle(fishBackground)}><div><strong>Fishing</strong><small>Coming soon</small></div><span>↗</span></a>
      {([{name:"Vault",href:"/vault",icon:"general/weapon.png"},{name:"Armory",href:"/armory",icon:"general/armor.png"},{name:"Artifacts",href:"/artifacts",icon:"general/artifact.png"}] as const).map(item=><a key={item.name} href={item.href}><img src={getUiIcon(item.icon)} alt=""/><strong>{item.name}</strong><span>↗</span></a>)}
    </nav>
    <div className="dh-home-rotations">
      {window.location.hostname==="beta.discordiny.com"?<OrbitExploration surface="home" onReward={()=>setRetry(n=>n+1)}/>:
      <section className="dh-current-destination exploration-rewards dh-home-exploration" style={{ backgroundImage: `linear-gradient(100deg,rgba(8,11,17,.87),rgba(8,11,17,.35)),url('${imageForDestination(zone)}')` }}>
      <div className="dh-exploration-content">
        <SectionLabel>EXPLORATION</SectionLabel>
        <div className="dh-destination-title-row"><h2>{exploration || profile ? zone : "CONNECTING..."}</h2>
          <div className="activity-travel dh-travel" ref={travelRef}>
            <button type="button" className="activity-travel-button" disabled={!exploration || traveling} aria-expanded={travelOpen} aria-haspopup="true" onClick={() => setTravelOpen(open => !open)}>
              {traveling ? "TRAVELING..." : "TRAVEL"}{!traveling && <span className={`activity-travel-arrow ${travelOpen ? "open" : ""}`}>▼</span>}
            </button>
            {travelOpen && <div className="activity-travel-menu">{DESTINATIONS.map(destination => <button key={destination} type="button" className={["activity-travel-option",destination === zone ? "active" : ""].filter(Boolean).join(" ")} onClick={() => void travel(destination)}><span>{destination}</span>{destination === zone && <small>CURRENT</small>}</button>)}</div>}
          </div></div>
        <p>Rewards accumulate while exploring, up to {Math.round(maxSeconds/3600)} hours.</p>
        <div className="dh-exploration-time"><strong>{exploration ? explorationTime : "--:--:--"}</strong><span> / {Math.round(maxSeconds/3600)}h</span></div>
        {exploration?.player.explore.tokenIntervalSeconds&&<ExplorationTokenReward elapsedSeconds={elapsed}/>} 
        <div className="exploration-progress"><div className="exploration-progress-fill" style={{ width: `${explorePercentage}%` }}><span /></div></div>
        <div className="dh-exploration-footer"><span>{exploration ? (explorePercentage >= 100 ? "MAXIMUM REWARDS READY" : "EXPLORING") : "LOADING EXPLORATION"} · {Math.floor(explorePercentage)}%</span>
          <button type="button" className="exploration-claim-button" disabled={!exploration || claiming || elapsed < 300} onClick={() => void claimExploration()}>{claiming ? "CLAIMING..." : "CLAIM"}</button>
        </div>
        {explorationError && <p className="dh-exploration-message" role="alert">{explorationError}</p>}
        {claimMessage && <p className="dh-exploration-message" role="status">{claimMessage}</p>}
      </div>
    </section>}

      <a className="dh-home-showdown dh-home-panel" href="/activities#director-daily-showdown" style={bannerStyle(getPinnacleBanner(showdown?.weapon_source))}>
        <div className="dh-home-panel-heading"><h2>DAILY SHOWDOWN</h2><DailyCountdown/></div>
        <div className="dh-showdown-copy"><h3>{showdown?.name??(activityLoading?"Loading…":"Unavailable")}</h3>{charges&&<div className="dh-showdown-charges"><span>{charges.remainingCharges} / {charges.maxCharges} charges</span><div>{Array.from({length:charges.maxCharges},(_,i)=><i key={i} className={i<charges.remainingCharges?"full":""}/>)}</div></div>}<span className="dh-home-link-label">VIEW SHOWDOWN ↗</span></div>
      </a>
    </div>
    <section className="dh-home-featured"><div className="dh-home-panel-heading"><h2>FEATURED ENDGAME</h2><DailyCountdown/></div>
      {featured?<div className="dh-featured-grid">{(["raids","dungeons"] as const).flatMap(kind=>featured[kind].map(activity=><a key={activity.id} href={`/activities#director-featured-${kind}`} className="dh-featured-card" style={bannerStyle(getEndgameBanner(activity.weapon_source))}><span>{kind==="raids"?"RAID":"DUNGEON"}</span><div><h3>{activity.name}</h3><small>2× materials ↗</small></div></a>))}</div>:<div className="dh-home-panel">{activityLoading?"Loading featured activities…":"Featured activities unavailable."}</div>}
    </section>
    <div className="dh-home-lower"><FeaturedOperation/><section className="dh-home-panel dh-home-news"><h2>NEWS & UPDATES</h2><a href="/patchnotes">Patch notes ↗</a><a href="/articles">Latest articles ↗</a></section></div>
    {terminalUnlocked && <a className="dh-terminal-fab" href="https://terminal.discordiny.com" aria-label="Open Terminal" title="Open Terminal"><span aria-hidden="true">&gt;_</span> TERMINAL</a>}
    {lootDrop && (
      <ActivityLootOverlay
        key={lootDrop.id}
        loot={lootDrop.loot}
        before={lootDrop.before}
        onDone={() => setLootDrop(current => current?.id === lootDrop.id ? null : current)}
      />
    )}
    <footer className="dh-footer"><span>DISCORDINY // GUARDIAN ONLINE</span><div><a href="/about">ABOUT</a><a href="/patchnotes">PATCH NOTES</a><a href="/articles">ARTICLES</a></div></footer>
  </div>;
}
export default function Home() {
  const [session, setSession] = useState<Session>({ status: "loading" });
  const sivaAnimationDisabled = (() => { try { return window.localStorage.getItem("discordiny:siva-animation") === "off"; } catch { return false; } })();
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/auth/me", { credentials: "include", signal: controller.signal })
      .then(async response => {
        if (response.status === 401) { setSession({ status: "guest" }); return; }
        if (!response.ok) throw new Error("Authentication unavailable");
        const data = await response.json() as { authenticated?: boolean; user?: User };
        if (!controller.signal.aborted) setSession(data.authenticated && data.user ? { status: "authenticated", user: data.user } : { status: "guest" });
      })
      .catch(() => { if (!controller.signal.aborted) setSession({ status: "error" }); });
    return () => controller.abort();
  }, []);
  return <main className={`home-page dh-page ${sivaAnimationDisabled ? "home-siva-animation-off" : ""}`} style={{ backgroundImage: `linear-gradient(180deg,rgba(5,8,13,.24),rgba(5,8,13,.34)),url(${background})` }}><TopBar />
    {session.status === "loading" ? <div className="dh-loading" role="status">ESTABLISHING CONNECTION<span className="dh-cursor">_</span></div> : null}
    {session.status === "error" ? <div className="dh-loading" role="alert">NETWORK CONNECTION UNAVAILABLE <button type="button" onClick={() => window.location.reload()}>RETRY</button></div> : null}
    {session.status === "guest" ? <GuestLanding /> : null}
    {session.status === "authenticated" && session.user ? <GuardianDashboard user={session.user} /> : null}
  </main>;
}
