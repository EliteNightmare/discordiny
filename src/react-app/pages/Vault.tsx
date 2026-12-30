import ArmorySuggestionsButton from "../components/ArmorySuggestionsButton";
import {WEAPON_TOKEN,WEAPON_TOKEN_TOOLTIP,type ExchangeWallet} from "../../shared/weapon-tokens";
import {getUiIcon} from "../lib/uiIcons";
import DirectorTooltip from "../components/DirectorTooltip";
import ArsenalIcon from "../components/arsenal/ArsenalIcon";
import { findWeaponIcon, fallbackWeaponIconOnError } from "../lib/weaponIcons";
import { useEffect, useMemo, useRef, useState, type AnimationEvent } from "react";
import SimulatorCollection from "../components/SimulatorCollection";
import SimulatorPoolDrawer from "../components/SimulatorPoolDrawer";
import {applySimulatorAction,buildSimulatorOverview,simulatorDisplayWeapons,simulatorSvgUrl,toggleSimulatorFavorite,simulatorInspectionKey,readSimulatorInspections,simulatorUninspectedWeapons,simulatorUninspectedSourceCounts,simulatorCountUninspectedSources,type VaultSimulatorSnapshot,type SimulatorFavorite} from "../../shared/vault-simulator";
import TopBar from "../components/TopBar";
import { fetchProfileSnapshot, invalidateProfileSnapshot } from "../lib/profileRequest";
import ArsenalLayout from "../components/arsenal/ArsenalLayout";
import TokenStore from "../components/TokenStore";
import WeaponVault, { type WeaponTier } from "./WeaponVault";
import { VAULT_CATEGORIES, type VaultCategory, type VaultActivity } from "../data/vaultCategories";
import "./Vault.css";
import "./VaultCollections.css";

const SHORT_NAMES: Record<string, string> = {
  "Infiltrations":"Infils", "Pinnacle Showdowns":"Showdowns", "Daily Showdowns":"Daily SD",
  "Vow of the Disciple":"VotD", "Vault of Glass":"VoG", "Last Wish":"LW", "Leviathan":"Levi", "Cosmodrome":"Cosmo", "European Dead Zone":"EDZ",
  "Dreaming City":"DreamingC", "The Pale Heart":"PaleH", "Neomuna":"Neom", "Throne World":"ThroneW", "Warlord's Ruin":"WR",
  "Eater of Worlds":"EoW", "Crown of Sorrow":"CoS", "Spire of Stars":"SoS", "Grasp of Avarice":"GoA", "Spire of the Watcher":"SotW",
  "King's Fall":"KF", "Crota's End":"CE", "Garden of Salvation":"GoS", "Deep Stone Crypt":"DSC", "Root of Nightmares":"RoN",
  "Salvation's Edge":"SE", "Scourge of the Past":"SotP", "Ghosts of the Deep":"GotD", "Shattered Throne":"ST", "Pit of Heresy":"PoH",
  "Vesper's Host":"VH", "Sundered Doctrine":"SD", "Battlegrounds":"BGs", "Empire Hunt":"Empire", "Nightmare Hunt":"Nightmare",
  "Exo Challenge":"Exo", "The Sieve":"Sieve", "Savathûn's Spire":"Spire", "Kells Contest":"Kells", "The Nether":"Nether",
  "Solo Ops":"Solo", "Fireteam Ops":"Fireteam", "Arena Ops":"Arena", "Plaguelands":"Plague", "Equilibrium":"EQ", "Ultimate DP":"UDP",
};
const shortName = (name: string) => SHORT_NAMES[name] ?? name;
const isAdeptFavorite = (name: string) => /\((Adept|Timelost|Harrowed)\)\s*$/i.test(name);
type VaultRecentWeapon = { name: string; source: string; masterwork: number; acquiredAt: string };
type VaultOverview = {
  weaponTokens?: number;
  recent: VaultRecentWeapon[];
  favorites: string[];
  favoriteWeapons: { name: string; source: string; masterwork?: number }[];
  sources: Record<string, { normal: { owned: number; total: number; maxed: number }; adept: { owned: number; total: number; maxed: number } }>;
};

function sourceLocation(source: string): { category: VaultCategory; activity?: string } | null {
  for (const category of VAULT_CATEGORIES) {
    if (category.directSource?.toLowerCase() === source.toLowerCase()) return { category };
    const activity = category.activities?.find(item => item.weaponSource.toLowerCase() === source.toLowerCase());
    if (activity) return { category, activity: activity.slug };
  }
  return null;
}
type VaultProfileResponse = {
  authenticated: boolean;
  currencies: Record<string, number>;
  upgradeMaterials: Record<string, number>;
};

function SimulatorMiniArt({source,name}:{source:string;name:string}){
  const [failed,setFailed]=useState(false);
  const icon=findWeaponIcon(source,name);
  return failed?(icon?<img src={icon} alt="" onError={fallbackWeaponIconOnError}/>:<span>◆</span>):<img src={simulatorSvgUrl(source,name)} alt="" loading="lazy" onError={()=>setFailed(true)}/>;
}

function readSavedInspections(key:string|null){
  if(!key)return new Set<string>();
  try{return readSimulatorInspections(JSON.parse(localStorage.getItem(key)??"[]"));}catch{return new Set<string>();}
}
// A single document-timeline origin makes newly mounted pools, late-loaded
// artwork and existing navigation indicators join the same five-second sweep.
const pendingGlintSync=new WeakSet<HTMLDivElement>();
function syncSimulatorGlint(event:AnimationEvent<HTMLDivElement>){
  if(event.animationName!=="simulator-navigation-scan")return;
  const root=event.currentTarget;
  if(pendingGlintSync.has(root))return;
  pendingGlintSync.add(root);
  requestAnimationFrame(()=>{
    pendingGlintSync.delete(root);
    if(!root.isConnected)return;
    for(const animation of root.getAnimations({subtree:true})){
      if("animationName" in animation&&animation.animationName==="simulator-navigation-scan"&&animation.startTime!==0)animation.startTime=0;
    }
  });
}
function persistSimulatorInspections(key:string,inspected:ReadonlySet<string>,realOwnedKeys:ReadonlySet<string>){
  const saved=readSavedInspections(key);
  for(const key of inspected)if(realOwnedKeys.has(key))saved.add(key);
  try{localStorage.setItem(key,JSON.stringify([...saved]));}catch{/* Storage is optional. */}
}
function UninspectedMarker({count}:{count:number}){const label=count+" unviewed weapon"+(count===1?"":"s");return <span className="simulator-uninspected-marker" role="img" aria-label={label} title={label}>{count}</span>;}

function Vault({simulator}:{simulator?:VaultSimulatorSnapshot}={}) {
  const tokenRevision=useRef(0);
  const [liveOverview, setOverview] = useState<VaultOverview | null>(null);
  const [simulatorWeapons,setSimulatorWeapons]=useState(simulator?.weapons??[]);
  const inspectionStorageKey=simulator&&Number.isSafeInteger(simulator.playerId)?"discordiny-vault-inspected-v2-"+simulator.playerId:null;
  const realOwnedKeys=useMemo(()=>new Set(simulatorDisplayWeapons(simulator?.weapons??[]).filter(w=>w.owned).map(w=>simulatorInspectionKey(w.source,w.name))),[simulator]);
  const [inspected,setInspected]=useState(()=>new Set([...readSavedInspections(inspectionStorageKey)].filter(key=>realOwnedKeys.has(key))));
  const uninspected=useMemo(()=>simulatorUninspectedWeapons(simulatorWeapons,inspected),[simulatorWeapons,inspected]);
  const uninspectedKeys=useMemo(()=>new Set(uninspected.map(w=>simulatorInspectionKey(w.source,w.name))),[uninspected]);
  const uninspectedCounts=useMemo(()=>simulatorUninspectedSourceCounts(uninspected),[uninspected]);
  const latestInspected=useRef(inspected);latestInspected.current=inspected;
  useEffect(()=>{
    if(!inspectionStorageKey)return;
    const save=()=>persistSimulatorInspections(inspectionStorageKey,latestInspected.current,realOwnedKeys);
    window.addEventListener("pagehide",save);
    return()=>{save();window.removeEventListener("pagehide",save);};
  },[inspectionStorageKey,realOwnedKeys]);
  useEffect(()=>{
    if(!inspectionStorageKey)return;
    const timer=window.setTimeout(()=>persistSimulatorInspections(inspectionStorageKey,inspected,realOwnedKeys),250);
    return()=>window.clearTimeout(timer);
  },[inspectionStorageKey,inspected,realOwnedKeys]);
  const [simulatorFavorites,setSimulatorFavorites]=useState<SimulatorFavorite[]>(()=>simulator?buildSimulatorOverview(simulator.weapons,[],simulator.favorites??[]).favoriteWeapons.map(({name,source})=>({name,source})):[]);
  const simulatedOverview=useMemo(()=>simulator?buildSimulatorOverview(simulatorWeapons,[],simulatorFavorites):null,[simulator,simulatorWeapons,simulatorFavorites]);
  const overview:VaultOverview|null=simulator?simulatedOverview:liveOverview;
  const [overviewError, setOverviewError] = useState('');
  const [favoritesBusy, setFavoritesBusy] = useState(false);
  const [focusWeapon, setFocusWeapon] = useState<string | undefined>();
  const [profile, setProfile] = useState<VaultProfileResponse | null>(simulator?{authenticated:true,currencies:{},upgradeMaterials:{}}:null);
  const [loading, setLoading] = useState(!simulator);
  const [error, setError] = useState("");
  const [category, setCategory] = useState<VaultCategory>(VAULT_CATEGORIES[0]);
  const [activitySlug, setActivitySlug] = useState<string | undefined>(VAULT_CATEGORIES[0].activities?.[0]?.slug);
  const [animationKey, setAnimationKey] = useState(0);
  const [tier, setTier] = useState<WeaponTier>("normal");
  const [activeGroup, setActiveGroup] = useState<string | null>(VAULT_CATEGORIES[0].activities?.[0]?.group ?? null);
  const [simulatorExpanded,setSimulatorExpanded]=useState<string|null>(null);
  const [simulatorHovered,setSimulatorHovered]=useState<string|null>(null);
  const pendingScrollY = useRef<number | null>(null);
  const recentViewportRef = useRef<HTMLDivElement | null>(null);
  const recentCount=Math.min(15,overview?.recent.length??0);
  const [recentLoop,setRecentLoop]=useState(false);
  useEffect(()=>{
    const viewport=recentViewportRef.current;
    if(simulator||!viewport||recentCount<2){setRecentLoop(false);return;}
    const measure=()=>{
      const tiles=viewport.querySelectorAll<HTMLElement>(".collections-recent-tile");
      if(tiles.length<recentCount)return;
      const width=tiles[recentCount-1].getBoundingClientRect().right-tiles[0].getBoundingClientRect().left;
      setRecentLoop(width>viewport.clientWidth+1);
    };
    measure();
    const observer=new ResizeObserver(measure);observer.observe(viewport);
    return()=>observer.disconnect();
  },[recentCount,loading,profile,error,simulator]);
  useEffect(() => {
    const viewport = recentViewportRef.current;
    if (simulator || !viewport || !recentLoop || recentCount<2) return;
    let frame=0,last=0,pauseUntil=0,fraction=0;
    const reduced=window.matchMedia("(prefers-reduced-motion: reduce)");
    const normalize=()=>{
      const tiles=viewport.querySelectorAll<HTMLElement>(".collections-recent-tile");
      const half=tiles.length>recentCount?tiles[recentCount].getBoundingClientRect().left-tiles[0].getBoundingClientRect().left:0;
      if(half>0&&viewport.scrollLeft>=half)viewport.scrollLeft-=half;
    };
    const wheel=(event:WheelEvent)=>{
      if(viewport.scrollWidth<=viewport.clientWidth)return;
      if(Math.abs(event.deltaY)>Math.abs(event.deltaX))event.preventDefault();
      viewport.scrollLeft+=event.deltaX||event.deltaY;
      normalize();pauseUntil=performance.now()+1800;
    };
    const touch=()=>{pauseUntil=performance.now()+1800;};
    const tick=(now:number)=>{
      if(last&&now>=pauseUntil&&!reduced.matches&&!viewport.matches(":hover,:focus-within")){
        // Fractional deltas are rounded by some browsers (especially 120Hz+).
        // Accumulate them until an actual pixel can be scrolled.
        fraction+=Math.min(50,now-last)*.035;
        const pixels=Math.floor(fraction);
        if(pixels){viewport.scrollLeft+=pixels;fraction-=pixels;normalize();}
      }
      last=now;frame=requestAnimationFrame(tick);
    };
    viewport.addEventListener("wheel",wheel,{passive:false});
    viewport.addEventListener("touchstart",touch,{passive:true});
    viewport.addEventListener("touchmove",touch,{passive:true});
    frame=requestAnimationFrame(tick);
    return()=>{cancelAnimationFrame(frame);viewport.removeEventListener("wheel",wheel);viewport.removeEventListener("touchstart",touch);viewport.removeEventListener("touchmove",touch);};
  },[recentLoop,recentCount,loading,profile,error,simulator]);

  useEffect(() => {
    if(simulator)return;
    let active = true;
    (async () => {
      try {
        const result = await fetchProfileSnapshot<VaultProfileResponse>(8000, "materials");
        if (!result.authenticated) throw new Error("You must be logged in to view your Vault.");
        if (active) setProfile(result);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Failed to load Vault.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [simulator]);

  useEffect(() => {
    if(simulator)return;
    let active=true, busy=false, pending=false, lastFetch=0;
    const controller=new AbortController();
    async function refresh() {
      if(!active)return;
      if(busy){pending=true;return;}
      busy=true;lastFetch=Date.now();
      const revision=tokenRevision.current;
      try{
        const response=await fetch("/api/game/vault/overview",{credentials:"include",cache:"no-store",signal:controller.signal});
        if(!response.ok)throw new Error("Vault overview unavailable");
        const data=await response.json() as VaultOverview;
        if(active){setOverview(old=>tokenRevision.current!==revision&&old?.weaponTokens!==undefined?{...data,weaponTokens:old.weaponTokens}:data);setOverviewError("");}
      }catch{if(active)setOverviewError("Could not refresh recent drops and favourites. Retrying automatically.");}
      finally{busy=false;if(active&&pending){pending=false;void refresh();}}
    }
    const onLoot=()=>void refresh();
    const onVisible=()=>{if(document.visibilityState==="visible"&&Date.now()-lastFetch>=30000)void refresh();};
    void refresh();
    window.addEventListener("discordiny:weapon-masterworked",onLoot);
    window.addEventListener("discordiny-tracker-loot",onLoot);
    document.addEventListener("visibilitychange",onVisible);
    const interval=window.setInterval(onVisible,60000);
    return()=>{active=false;controller.abort();window.clearInterval(interval);window.removeEventListener("discordiny:weapon-masterworked",onLoot);window.removeEventListener("discordiny-tracker-loot",onLoot);document.removeEventListener("visibilitychange",onVisible);};
  },[simulator]);

  // Preserve viewport when swapping collections with different weapon counts.
  useEffect(() => {
    if (pendingScrollY.current === null) return;
    const previous = pendingScrollY.current;
    pendingScrollY.current = null;
    requestAnimationFrame(() => window.scrollTo({ top: previous, behavior: "instant" }));
  }, [category, activitySlug]);

  function openCategory(next: VaultCategory) {
    pendingScrollY.current = window.scrollY;
    setFocusWeapon(undefined);
    setCategory(next);
    setActivitySlug(next.activities?.[0]?.slug);
    setActiveGroup(next.activities?.[0]?.group ?? null);
    setTier("normal");
    setAnimationKey(value => value + 1);
  }

  function openSimulatorGroup(next:VaultCategory,group:string){
    setSimulatorExpanded(null);
    const first=next.activities?.find(activity=>activity.group===group);
    if(!first||category.slug===next.slug&&activeGroup===group)return;
    pendingScrollY.current=window.scrollY;
    setCategory(next);setActiveGroup(group);setActivitySlug(first.slug);
    setFocusWeapon(undefined);setAnimationKey(value=>value+1);
  }

  function selectSimulatorPool(next:VaultCategory,activity?:VaultActivity){
    setSimulatorExpanded(null);setSimulatorHovered(null);
    if(category.slug===next.slug&&activitySlug===activity?.slug)return;
    // The drawer commits the final activity directly. Opening intermediate
    // categories/groups does not make the projection load another SVG pool.
    pendingScrollY.current=window.scrollY;
    setCategory(next);setActiveGroup(activity?.group??null);setActivitySlug(activity?.slug);
    setFocusWeapon(undefined);setAnimationKey(value=>value+1);
  }

  function selectActivity(slug: string) {
    if (slug === activitySlug) return;
    pendingScrollY.current = window.scrollY;
    setFocusWeapon(undefined);
    setActivitySlug(slug);
    setAnimationKey(value => value + 1);
  }

  function jumpToWeapon(weapon: VaultRecentWeapon | { name: string; source: string }) {
    const location = sourceLocation(weapon.source);
    if (!location) return;
    setSimulatorExpanded(null);setSimulatorHovered(null);
    setCategory(location.category);
    setActiveGroup(location.category.activities?.find(a => a.slug === location.activity)?.group ?? null);
    setActivitySlug(location.activity);
    if(!simulator)setTier(/\((Adept|Timelost|Harrowed)\)$/i.test(weapon.name) ? 'adept' : 'normal');
    setFocusWeapon(weapon.name);
    setAnimationKey(value => value + 1);
  }

  function updateTokenBalance(balance:number){
    tokenRevision.current++;
    setOverview(old=>old?{...old,weaponTokens:balance}:old);
    setProfile(old=>old?{...old,currencies:{...old.currencies,[WEAPON_TOKEN]:balance}}:old);
  }
  function applyTokenExchange(receipt:ExchangeWallet){
    updateTokenBalance(receipt.balance);
    setProfile(old=>old?{...old,currencies:{...old.currencies,...receipt.currencies},upgradeMaterials:{...old.upgradeMaterials,...receipt.upgradeMaterials}}:old);
    invalidateProfileSnapshot();
    window.dispatchEvent(new CustomEvent<ExchangeWallet>("discordiny:token-material-exchanged",{detail:receipt}));
  }

  function simulateAction(name:string,action:"unlock"|number,source:string){
    const weapon=simulatorDisplayWeapons(simulatorWeapons).find(w=>w.source===source&&w.name===name);
    if(!weapon)return;
    setSimulatorWeapons(old=>applySimulatorAction(old,name,action,source));
    // A simulated unlock is new until the player opens it again after acquisition.
  }
  function inspectSimulatorWeapon(name:string,source:string){
    const key=simulatorInspectionKey(source,name);
    if(!uninspectedKeys.has(key))return;
    setInspected(old=>old.has(key)?old:new Set([...old,key]));
  }

  async function toggleFavorite(name: string,source?:string) {
    if(simulator){
      if(source)setSimulatorFavorites(old=>toggleSimulatorFavorite(simulatorWeapons,old,name,source));
      return;
    }
    if (favoritesBusy || !overview) return;
    setFavoritesBusy(true);
    try {
      const response = await fetch('/api/game/vault/favorites', {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weaponName: name, favorite: !overview.favorites.includes(name) }),
      });
      const data = await response.json() as { favorites?: string[]; favoriteWeapons?: { name: string; source: string; masterwork?: number }[]; error?: string };
      if (!response.ok || !data.favorites) throw new Error(data.error || 'Could not update favorites');
      setOverview(current => current ? { ...current, favorites: data.favorites!, favoriteWeapons: data.favoriteWeapons ?? current.favoriteWeapons } : current);
      setOverviewError('');
    } catch (error) { setOverviewError(error instanceof Error ? error.message : 'Could not update favorites'); }
    finally { setFavoritesBusy(false); }
  }

  const groups = Array.from(new Set((category.activities ?? []).map(activity => activity.group).filter((group): group is string => Boolean(group))));
  const visibleActivities = groups.length ? category.activities?.filter(activity => activity.group === (activeGroup ?? groups[0])) : category.activities;
  const normalFavorites = overview?.favoriteWeapons.filter(weapon => !isAdeptFavorite(weapon.name)) ?? [];
  const adeptFavorites = overview?.favoriteWeapons.filter(weapon=>isAdeptFavorite(weapon.name)) ?? [];
  const selectedActivity = category.activities?.find((item) => item.slug === activitySlug);
  const selectedSource = selectedActivity?.weaponSource ?? category.directSource;
  const selectedSimulatorWeapons=useMemo(()=>selectedSource?simulatorWeapons.filter(weapon=>weapon.source===selectedSource.toLowerCase()):[],[simulatorWeapons,selectedSource]);
  const selectedSourceStats = selectedSource ? overview?.sources[selectedSource.toLowerCase()] : undefined;
  const selectedStats = selectedSourceStats ? { total: selectedSourceStats.normal.total + selectedSourceStats.adept.total, owned: selectedSourceStats.normal.owned + selectedSourceStats.adept.owned, maxed: selectedSourceStats.normal.maxed + selectedSourceStats.adept.maxed } : undefined;
  const hasCollection = Boolean(category.directSource || selectedActivity);

  const recentWeapons = overview?.recent.slice(0, 15) ?? [];
  const collectionTotals = Object.values(overview?.sources ?? {}).reduce(
    (total, source) => ({
      owned: total.owned + source.normal.owned + source.adept.owned,
      maxed: total.maxed + source.normal.maxed + source.adept.maxed,
      possible: total.possible + source.normal.total + source.adept.total,
    }), { owned: 0, maxed: 0, possible: 0 },
  );
  const renderRecentStrip = () => (
    <section className="collections-recent-strip" aria-label="15 most recent weapon drops">
      <div className="collections-strip-label"><strong>RECENT DROPS</strong></div>
      {overviewError && <small className="vault-overview-error">{overviewError}</small>}
      <div className="collections-recent-viewport" ref={recentViewportRef} aria-label="Scroll recent weapons horizontally">
      <div className="collections-recent-slots" style={{ "--recent-duration": `${Math.max(18, recentWeapons.length * 4)}s` } as React.CSSProperties}>
        {(recentLoop ? [...recentWeapons, ...recentWeapons] : recentWeapons).map((weapon, index) => {
          const adept = isAdeptFavorite(weapon.name);
          const favorite = overview?.favorites.includes(weapon.name)??false;
          const full = (adept ? adeptFavorites : normalFavorites).length >= 4;
          const icon = findWeaponIcon(weapon.source, weapon.name);
          return <div key={`${weapon.name}-${index}`} className={`collections-recent-tile${adept ? " adept" : ""}`} aria-hidden={index>=recentWeapons.length?true:undefined}>
            <button type="button" className="collections-recent-open" tabIndex={index>=recentWeapons.length?-1:undefined} title={weapon.name} onClick={() => jumpToWeapon(weapon)}>
              {icon ? <img src={icon} onError={fallbackWeaponIconOnError} alt="" /> : <span>◆</span>}
              <span className="collections-recent-name">{weapon.name}</span>
            </button>
            <button type="button" className={`collections-recent-fav${favorite ? " active" : ""}`} tabIndex={index>=recentWeapons.length?-1:undefined} aria-label={`${favorite ? "Remove" : "Add"} ${weapon.name} ${favorite ? "from" : "to"} favourites`} disabled={favoritesBusy || (!favorite && full)} title={!favorite && full ? "Four favourites per tier" : "Toggle favourite"} aria-pressed={favorite} onClick={() => void toggleFavorite(weapon.name,weapon.source)}>{favorite ? "★" : "☆"}</button>
          </div>;
        })}
        {!recentWeapons.length && <span className="collections-recent-empty">{overview?"No recent drops yet":overviewError?"Recent drops unavailable":"Loading recent drops…"}</span>}
      </div>
      </div>
    </section>
  );

  const renderFavoriteSlots = () => (
    <div className="collections-favorite-slots" aria-label="Favourite weapons">
      <span className="collections-favorite-heading">★ FAVOURITED WEAPONS</span>
      {([['NORMAL', normalFavorites], ['ADEPT', adeptFavorites]] as const).map(([label, weapons]) => <div className="collections-favorite-tier" key={label}>
        <span className="collections-favorite-tier-label">{label}</span>
        <div className="collections-favorite-row">{Array.from({ length: 4 }, (_, index) => {
          const weapon = weapons[index];
          const name=weapon?.name;
          const icon = weapon ? findWeaponIcon(weapon.source, weapon.name) : undefined;
          const rank = Math.min(77, Math.max(0, weapon?.masterwork ?? 0));
          return <button type="button" key={`${label}-${index}`} className={`collections-favorite-slot${name ? " filled" : ""}${label === 'ADEPT' ? " adept" : ""}`} disabled={!weapon} title={name ? `${name} · ${rank}/77 masterworked` : `${label} slot ${index + 1}`} aria-label={name ? `View ${name}` : `Empty ${label} favourite slot`} onClick={() => weapon && jumpToWeapon(weapon)}>
            {icon ? <img src={icon} onError={fallbackWeaponIconOnError} alt="" /> : <span>{name ? "★" : "+"}</span>}
          </button>;
        })}</div>
      </div>) }
    </div>
  );

  return (
    <div className={"vault-screen"+(simulator?" vault-simulator-screen":"")} onAnimationStart={simulator?syncSimulatorGlint:undefined}>
      <TopBar />
      <div className="vault-page">
        {loading ? <div className="vault-status">Loading Vault...</div> : error || !profile ? (
          <div className="vault-status vault-status-error">{error || "Failed to load Vault."}</div>
        ) : (
          <ArsenalLayout left={null}
            right={null}>
            <div className="collections-page">
              <div className="collections-topline"><div className="collections-title-group"><ArsenalIcon kind="weapon" className="collections-emblem"/><div><span className="vault-eyebrow">{simulator?"ARSENAL / COLLECTIONS · SIMULATOR":"ARSENAL / COLLECTIONS"}</span><h1>WEAPON COLLECTIONS</h1><div className="collections-total-progress"><span><strong>{collectionTotals.owned}/{collectionTotals.possible}</strong> OBTAINED</span><span><strong>{collectionTotals.maxed}/{collectionTotals.possible}</strong> MASTERWORKED</span></div></div></div>{!simulator&&overview?.weaponTokens!==undefined&&<DirectorTooltip focusable content={WEAPON_TOKEN_TOOLTIP} className="vault-token-tooltip"><span className="vault-token-balance"><img src={getUiIcon("currencies/weapon-token.png")} alt=""/><span><strong>{overview.weaponTokens.toLocaleString()}</strong><small>WEAPON TOKENS</small></span></span></DirectorTooltip>}{!simulator&&overview?.weaponTokens!==undefined&&<div className="vault-collection-actions"><TokenStore balance={overview.weaponTokens} currencies={profile?.currencies??{}} materials={profile?.upgradeMaterials??{}} onWallet={applyTokenExchange}/><a className="vault-simulator-launch" href="/vault/simulator"><SimulatorMiniArt source="cosmodrome" name="Seventh Seraph Carbine"/><span>VAULT SIMULATOR</span><span className="vault-simulator-launch-arrow" aria-hidden="true">›</span></a><ArmorySuggestionsButton/></div>} {simulator?<><div className="vault-simulator-header-actions"><a href="/vault" className="vault-simulator-exit">Exit preview ›</a><button type="button" className="vault-simulator-mark-seen" disabled={uninspectedKeys.size===0} onClick={()=>setInspected(old=>new Set([...old,...uninspectedKeys]))} title="Clear all new weapon indicators">Mark all as seen</button></div><div className="vault-simulator-favorites">{renderFavoriteSlots()}</div></>:renderFavoriteSlots()}</div>
              {!simulator&&renderRecentStrip()}
              <div className="collections-layout">
                {simulator&&<SimulatorPoolDrawer category={category} activeGroup={activeGroup} activitySlug={activitySlug} sourceProgress={overview?.sources??{}} uninspectedCounts={uninspectedCounts} onChoose={selectSimulatorPool}/>}
                <nav className="collections-main-nav" aria-label="Collection categories">
                  <span className="collections-label">CATEGORIES</span>
                  {VAULT_CATEGORIES.map(item => {
                    const sources = item.directSource ? [item.directSource] : (item.activities ?? []).map(a => a.weaponSource);
                    const newCount=simulatorCountUninspectedSources(uninspectedCounts,sources);
                    const rows = sources.map(source => overview?.sources[source.toLowerCase()]).filter((row): row is NonNullable<typeof row> => Boolean(row));
                    const total = rows.reduce((n,row) => n + row.normal.total + row.adept.total, 0);
                    const owned = rows.reduce((n,row) => n + row.normal.owned + row.adept.owned, 0);
                    const maxed = rows.reduce((n,row) => n + row.normal.maxed + row.adept.maxed, 0);
                    const categoryClass=`collections-category${category.slug === item.slug ? " selected" : ""}${total > 0 && maxed >= total && rows.length === sources.length ? " mastered" : ""}${newCount>0?" has-uninspected":""}`;
                    const progress=overview&&total>0?<small>{owned>=total?`${maxed}/${total} MAXED`:`${owned}/${total} UNLOCKED`}</small>:null;
                    if(!simulator)return <button key={item.slug} type="button" aria-current={category.slug===item.slug?"page":undefined} className={categoryClass} onClick={()=>openCategory(item)}><strong>{item.name.toUpperCase()}</strong>{progress}</button>;
                    const itemGroups=[...new Set((item.activities??[]).map(activity=>activity.group).filter((group):group is string=>Boolean(group)))];
                    const expanded=itemGroups.length>0&&(simulatorHovered??simulatorExpanded)===item.slug;
                    return <div key={item.slug} className="simulator-category-item" onPointerEnter={event=>{if(event.pointerType==="mouse"&&itemGroups.length)setSimulatorHovered(item.slug);}} onPointerLeave={event=>{if(event.pointerType==="mouse")setSimulatorHovered(old=>old===item.slug?null:old);}}>
                      <button type="button" aria-current={category.slug===item.slug?"page":undefined} aria-expanded={itemGroups.length?expanded:undefined} className={categoryClass} onClick={()=>{if(itemGroups.length){setSimulatorExpanded(old=>old===item.slug?null:item.slug);}else{setSimulatorExpanded(null);setSimulatorHovered(null);openCategory(item);}}}><span className="simulator-category-name"><strong>{item.name.toUpperCase()}</strong>{progress}</span>{newCount>0&&<UninspectedMarker count={newCount}/>} {itemGroups.length>0&&<span className="simulator-category-caret" aria-hidden="true">{expanded?"▴":"▾"}</span>}</button>
                      {expanded&&<div className="simulator-category-dropdown" role="group" aria-label={item.name+" activity types"}>{itemGroups.map(group=>{
                        const newCount=simulatorCountUninspectedSources(uninspectedCounts,(item.activities??[]).filter(activity=>activity.group===group).map(activity=>activity.weaponSource));
                        const selected=category.slug===item.slug&&activeGroup===group;
                        return <button type="button" key={group} aria-pressed={selected} className={"simulator-category-group"+(selected?" selected":"")+(newCount>0?" has-uninspected":"")} onClick={()=>openSimulatorGroup(item,group)}><span>{group}</span>{newCount>0&&<UninspectedMarker count={newCount}/>}</button>;
                      })}</div>}
                    </div>;
                  })}
                </nav>
                <div className="collections-main">
                  {!simulator&&<header className="collections-heading">
                    <div className="collections-source-title"><span className="vault-eyebrow">{category.name.toUpperCase()}</span><h2>{selectedActivity?.name ?? category.name}</h2></div>
                    {groups.length > 0 && <nav className="collections-group-tabs" aria-label={`${category.name} activity types`}>
                      {groups.map(group => {const newCount=simulatorCountUninspectedSources(uninspectedCounts,(category.activities??[]).filter(activity=>activity.group===group).map(activity=>activity.weaponSource));return <button type="button" key={group} className={(group === (activeGroup ?? groups[0]) ? "selected" : "")+(newCount>0?" has-uninspected":"")} aria-pressed={group === (activeGroup ?? groups[0])} onClick={() => {
                        if (group === activeGroup) return;
                        pendingScrollY.current = window.scrollY;
                        setActiveGroup(group);
                        const first = category.activities?.find(activity => activity.group === group);
                        if (first) { setActivitySlug(first.slug); setFocusWeapon(undefined); setAnimationKey(value => value + 1); }
                      }}><span className="collections-full-name">{group}</span><span className="collections-short-name">{shortName(group)}</span>{newCount>0&&<UninspectedMarker count={newCount}/>}</button>;})}
                    </nav>}
                  </header>}
                  <div className="collections-workspace">
                    <nav className="collections-subnav" aria-label={`${category.name} loot pools`}>
                      <span className="collections-label">{simulator?(activeGroup??category.name).toUpperCase():category.name.toUpperCase()}</span>
                      {visibleActivities?.map(activity => {
                        const newCount=simulatorCountUninspectedSources(uninspectedCounts,[activity.weaponSource]);
                        const sourceStats = overview?.sources[activity.weaponSource.toLowerCase()];
                        const stats = sourceStats ? { total: sourceStats.normal.total + sourceStats.adept.total, owned: sourceStats.normal.owned + sourceStats.adept.owned, maxed: sourceStats.normal.maxed + sourceStats.adept.maxed } : undefined;
                        const complete = Boolean(stats && stats.total > 0 && stats.owned >= stats.total);
                        const mastered = Boolean(complete && stats && stats.maxed >= stats.total);
                        return <button key={activity.slug} type="button" aria-pressed={activity.slug === activitySlug}
                          className={`collections-subcategory${activity.slug === activitySlug ? " selected" : ""}${mastered ? " mastered" : complete ? " complete" : ""}${newCount>0?" has-uninspected":""}`}
                          onClick={() => selectActivity(activity.slug)}><span className="collections-full-name">{activity.name}</span><span className="collections-short-name">{shortName(activity.name)}</span>{newCount>0&&<UninspectedMarker count={newCount}/>}
                          {stats && stats.total > 0 && <small>{complete ? `${stats.maxed}/${stats.total} MAXED` : `${stats.owned}/${stats.total} UNLOCKED`}</small>}
                        </button>;
                      })}
                      {!category.activities?.length && <p className="collections-empty">Collections coming soon.</p>}
                    </nav>
                    <div className="collections-grid-panel">
                      {category.slug==="events" && selectedActivity?.weaponSource==="plaguelands" && <p className="collections-empty">This event is currently unavailable. Previously unlocked weapons remain in your collection.</p>}
                      {!simulator && selectedStats && selectedStats.total > 0 && <div className="collections-progress">{selectedStats.owned >= selectedStats.total ? `${selectedStats.maxed}/${selectedStats.total} MAXED` : `${selectedStats.owned}/${selectedStats.total} UNLOCKED`}</div>}
                      {hasCollection && (selectedActivity || category.directSource) ? <div key={simulator?selectedSource:`${category.slug}-${animationKey}`} className="collections-weapon-content">
                        {simulator&&selectedSource?<SimulatorCollection key={selectedSource} canEditLayout={simulator.canEditLayout===true} source={selectedSource} title={selectedActivity?.name??category.name} weapons={selectedSimulatorWeapons} focusWeapon={focusWeapon} focusRevision={animationKey} uninspected={uninspectedKeys} onInspect={inspectSimulatorWeapon} favorites={simulatorFavorites} onToggleFavorite={(name,source)=>void toggleFavorite(name,source)} onAction={simulateAction}/>:<WeaponVault embedded tokenBalance={overview?.weaponTokens} onTokenPurchase={updateTokenBalance} focusWeapon={focusWeapon} favorites={overview?.favorites ?? []} onToggleFavorite={toggleFavorite} selectedTier={tier} onTierChange={setTier} categorySlug={category.slug} activitySlug={selectedActivity?.slug} />}
                      </div> : <div className="collections-empty">No weapon collections configured yet.</div>}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </ArsenalLayout>
        )}
      </div>
    </div>
  );
}

export default Vault;
