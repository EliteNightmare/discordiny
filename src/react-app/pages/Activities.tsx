import ArmorySuggestionsButton from "../components/ArmorySuggestionsButton";
import PlayerProfileViewer,{FeedPlayerLink} from "../components/PlayerProfileViewer";
import OrbitExploration from "../components/OrbitExploration";
import {EXPLORATION_DESTINATIONS as DESTINATIONS} from "../../shared/exploration-rewards";
import ExplorationTokenReward from "../components/ExplorationTokenReward";
import {WEAPON_TOKEN,DAILY_WEAPON_TOKENS,CACHE_WEAPON_TOOLTIP,WEAPON_TOKEN_TOOLTIP,EMPTY_WEAPON_SLOT_TOKENS} from "../../shared/weapon-tokens";
import DirectorTooltip,{CompletedActivitiesHint} from "../components/DirectorTooltip";
import {activityRewardNames} from "../../shared/activity-reward-preview";
import TrackerHealthNotice from "../components/TrackerHealthNotice";
import { CACHE_DEFINITIONS, CACHE_KINDS, cacheKindFromFeedType, cacheFeedIsWeekly, cacheRewardNames, type CacheKind, type CacheProgress } from "../../shared/pinnacle-caches";
import { getMaterialIcon, getUiIcon } from "../lib/uiIcons";
import { getWeaponImage, findWeaponIcon } from "../lib/weaponIcons";
import { getDestinationBanner as findDestinationImage } from "../lib/destinationBanners";
import { getEndgameBanner } from "../lib/endgameBanners";
import { getCrawlBanner } from "../lib/crawlBanners";
import { getPinnacleBanner, getPinnacleImage } from "../lib/pinnacleBanners";
import { createPortal } from "react-dom";
import { groupFeedEvents } from "../lib/groupFeedEvents";
import FeedWeaponIcon from "../components/FeedWeaponIcon";
import { fetchProfileSnapshot, invalidateProfileSnapshot } from "../lib/profileRequest";
import { fetchGlobalActivityFeed, subscribeGlobalFeedRefresh } from "../lib/globalFeedRequest";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import TopBar from "../components/TopBar";
import DestinyActivityManager from "../components/DestinyActivityManager";
import WeeklyCaches from "../components/WeeklyCaches";
import PinnedCache,{CachePinButton,pinnedDailyProgress,readCachePin,sameCachePin,saveCachePin,toPinnedWeekly,type CachePin} from "../components/PinnedCache";
import {WEEKLY_DEFINITIONS,WEEKLY_WEAPON_COUNT,type WeeklyPinnedProgress,type WeeklyProgress,type WeeklyStatus} from "../../shared/weekly-caches";
import EndgameSlotRunner from "../components/EndgameSlotRunner";
import ActivityRunModal from "../components/ActivityRunModal";
import ActivityLootOverlay, { type ActivityLootPayload, type LevelProgress } from "../components/ActivityLootOverlay";
import "./Activities.css";

type Activity = {
  id: string;
  name: string;
  type: string;
  destination?: string;
  weapon_source?: string;
  reward_table?: string;
  unique_material?: string;
  encounters?: readonly string[];
};

type Rotation = {
  activity: Activity | null;
  intervalSeconds: number;
  remainingSeconds: number;
};

type ActivitiesResponse = {
  authenticated: boolean;
  serverTime: number;
  canManageDestinyLinks?: boolean;
  activeEndgame?: {id:string;startedAt:number}|null;
  activeEndgameRuns?: {id:string;startedAt:number}[];
  featuredEndgame?: { raids: Activity[]; dungeons: Activity[]; remainingSeconds: number };
  pinnacleCaches?: CacheProgress[];
  endgameDirectory?: { raids: Activity[]; dungeons: Activity[] };

  player: {
    destination: string;

    explore: {
      lastClaim: number;
      tokenIntervalSeconds?: number;
      elapsedSeconds: number;
      maxSeconds: number;
      percentage: number;
      capped: boolean;
    };

    vanguard: {
      solo_ops: {
        cooldownSeconds: number;
        remainingSeconds: number;
        readyAt: number;
      };

      fireteam_ops: {
        cooldownSeconds: number;
        remainingSeconds: number;
        readyAt: number;
      };

      arena_ops: {
        cooldownSeconds: number;
        remainingSeconds: number;
        readyAt: number;
        minLevel: number;
      };
    };

    infiltration: {
      cooldownSeconds: number;
      remainingSeconds: number;
      readyAt: number;
    };

    showdown: {
      cooldownSeconds: number;
      remainingSeconds: number;
      readyAt: number;

      daily: {
        maxCharges: number;
        usedCharges: number;
        remainingCharges: number;
        nextChargeAt?: number;
      };
    };

    crawl: {
      cooldownSeconds: number;
      remainingSeconds: number;
      readyAt: number;
    };

    endgame: {
      dungeon: {
        cooldownSeconds: number;
        remainingSeconds: number;
        readyAt: number;
      };

      raid: {
        cooldownSeconds: number;
        remainingSeconds: number;
        readyAt: number;
      };

      dailyDungeon: {
        maxCharges: number;
        usedCharges: number;
        remainingCharges: number;
        nextChargeAt?: number;
      };

      dailyRaid: {
        maxCharges: number;
        usedCharges: number;
        remainingCharges: number;
        nextChargeAt?: number;
      };
    };
  };

  rotation: {
    dailyShowdown: Rotation;
    dailyDungeon: Rotation;
    dailyRaid: Rotation;
    solo_ops: Rotation;
    fireteam_ops: Rotation;
    arena_ops: Rotation;
    infiltration: Rotation;
    showdown: Rotation;
    crawl: Rotation;
  };

  current: {
    dungeon: Activity | null;
    raid: Activity | null;
  };
};

type GlobalActivityFeedEvent = {
  id: number;
  playerId?:number;
  player: string;
  avatarUrl?: string;
  activity: string;
  activityType: string;
  bundleId?: string;
  origin?: "destiny2" | "discordiny";
  result: "CLEAR" | "WIPE" | string;

  weapon: {
    name: string;
    adept: boolean;
  } | null;

  createdAt: string;
};

type GlobalActivityFeedResponse = {
  authenticated: boolean;
  events: GlobalActivityFeedEvent[];
};

type ActivityCardProps = {
  label: string;
  mobileLabel?: string;
  activity: Activity | null;
  rewardType?: string;
  featured?: boolean;
  timer?: string;
  unavailableText?: string;
  backgroundImage?: string;
  icon?: string;
  backgroundPosition?: string;
  backgroundSize?: string;
  daily?: boolean;
  disabled?: boolean;
  status?: string;
  progress?: { remaining: number; percentage: number; checkpoints: number; total: number };

  charges?: {
    remaining: number;
    max: number;
    nextChargeAt?: number;
  };

  onClick?: () => void;
};



function CacheRewardIcon({name}:{name:string}){
 const src=name==="XP"?getUiIcon("progression/xp.png"):name==="Weapon"?getUiIcon("general/weapon.png"):getMaterialIcon(name);
 return <span className="cache-reward-icon" title={name} aria-label={name}>{src?<img src={src} alt={name}/>:<span aria-hidden="true">◆</span>}</span>;
}
function ActivityRewardIcons({type,featured=false}:{type:string;featured?:boolean}){
  return <span className="activity-card-reward-icons" aria-label="Potential rewards">{activityRewardNames(type,featured).map(name=><CacheRewardIcon key={name} name={name}/>)}</span>;
}
function getGeneralActivityBanner(
  activity: Activity | null,
): string | undefined {
  if (!activity) {
    return undefined;
  }

  const crawlBanner = getCrawlBanner(activity.weapon_source);
  if (crawlBanner) return crawlBanner;
  const pinnacleBanner = getPinnacleBanner(activity.weapon_source);
  if (pinnacleBanner) return pinnacleBanner;

  const normalizedName =
    activity.name
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");

  let filename:
    | string
    | undefined;

  // Infiltrations
  if (
    normalizedName.includes(
      "battleground",
    )
  ) {
    filename =
      "battlegrounds.png";
  } else if (
    normalizedName.includes(
      "empirehunt",
    )
  ) {
    filename =
      "empirehunt.png";
  } else if (
    normalizedName.includes(
      "nightmarehunt",
    )
  ) {
    filename =
      "nightmarehunt.png";

  // Showdowns
  } else if (
    normalizedName.includes(
      "thesieve",
    )
  ) {
    filename =
      "sieve.png";
  } else if (
    activity.weapon_source === "lucent" || normalizedName.includes("lucentfireteam") || (normalizedName.includes("savathnsspire") || normalizedName.includes("savathunsspire") || normalizedName.includes("savathunspire"))
  ) {
    filename =
      "savathunspire.png";
  } else if (
    normalizedName.includes(
      "exochallenge",
    )
  ) {
    filename =
      "exochallenge.png";

  // Crawls
  } else if (
    normalizedName.includes(
      "nether",
    )
  ) {
    return getCrawlBanner("nether");
  } else if (
    normalizedName.includes(
      "contest",
    )
  ) {
    return getCrawlBanner("contest");
  } else if (
    normalizedName.includes(
      "coil",
    )
  ) {
    return getCrawlBanner("coil");
  }

  if (!filename) {
    return undefined;
  }

  return getPinnacleImage(
    filename,
  );
}

function getDailyShowdownBanner(
  activity: Activity | null,
): string | undefined {
  if (!activity?.weapon_source) {
    return undefined;
  }

  const source =
    activity.weapon_source
      .trim()
      .toLowerCase();

  if (
    source !== "cos" &&
    source !== "sos" &&
    source !== "eow"
  ) {
    return undefined;
  }

  return getPinnacleImage(
    `${source}.png`,
  );
}

function getVanguardBanner(activity: Activity | null): string | undefined {
  if (!activity || !["solo_ops","fireteam_ops","arena_ops"].includes(activity.type)) return undefined;
  return `/api/game/vanguard/banner?type=${encodeURIComponent(activity.type)}&id=${encodeURIComponent(activity.id)}`;
}

function getActivityBanner(
  activity: Activity | null,
): string | undefined {
  return getEndgameBanner(activity?.weapon_source);
}

function formatCooldownTime(
  seconds: number,
): string {
  const safeSeconds =
    Math.max(
      0,
      Math.ceil(seconds),
    );

  return `0:${safeSeconds
    .toString()
    .padStart(2, "0")}`;
}

function formatRotationTime(
  seconds: number,
): string {
  const safeSeconds =
    Math.max(
      0,
      Math.floor(seconds),
    );

  const hours =
    Math.floor(
      safeSeconds / 3600,
    );

  const minutes =
    Math.floor(
      (safeSeconds % 3600) /
        60,
    );

  const secs =
    safeSeconds % 60;

  if (hours > 0) {
    return `${hours}h ${minutes
      .toString()
      .padStart(
        2,
        "0",
      )}m ${secs
      .toString()
      .padStart(
        2,
        "0",
      )}s`;
  }

  return `${minutes}:${secs
    .toString()
    .padStart(2, "0")}`;
}

function formatExploreTime(
  seconds: number,
): string {
  const safeSeconds =
    Math.max(
      0,
      Math.floor(seconds),
    );

  const hours =
    Math.floor(
      safeSeconds / 3600,
    );

  const minutes =
    Math.floor(
      (safeSeconds % 3600) /
        60,
    );

  return `${hours}h ${minutes
    .toString()
    .padStart(2, "0")}m`;
}

function formatFeedTime(
  createdAt: string,
  now: number,
): string {
  const parsed =
    Date.parse(
      createdAt.includes("T")
        ? createdAt
        : `${createdAt.replace(
            " ",
            "T",
          )}Z`,
    );

  if (
    !Number.isFinite(
      parsed,
    )
  ) {
    return "";
  }

  const seconds =
    Math.max(
      0,
      Math.floor(
        (now - parsed) /
          1000,
      ),
    );

  if (seconds < 60) {
    return "JUST NOW";
  }

  const minutes =
    Math.floor(
      seconds / 60,
    );

  if (minutes < 60) {
    return `${minutes}M AGO`;
  }

  const hours =
    Math.floor(
      minutes / 60,
    );

  if (hours < 24) {
    return `${hours}H AGO`;
  }

  const days =
    Math.floor(
      hours / 24,
    );

  if (days < 7) {
    return `${days}D AGO`;
  }

  return new Date(parsed)
    .toLocaleDateString(
      undefined,
      {
        month: "short",
        day: "numeric",
      },
    )
    .toUpperCase();
}

function AnimatedClock() {
  return (
    <span
      className="activity-clock"
      aria-hidden="true"
    >
      <span className="activity-clock-center" />
      <span className="activity-clock-hour" />
      <span className="activity-clock-minute" />
    </span>
  );
}

type DirectorPane = "endgame" | "caches";
function DirectorDrawer({kind,id,label,open,children}:{kind:DirectorPane;id:string;label:string;open:boolean;children:ReactNode}){
  return <aside className={`director-drawer director-drawer--left director-drawer--${kind}${open?" is-open":""}`} aria-label={label}>
    <div id={id} className="director-drawer-panel" inert={!open} aria-hidden={!open}>{children}</div>
  </aside>;
}
function DirectorDrawerRail({active,available,onToggle}:{active:DirectorPane|null;available:DirectorPane[];onToggle:(kind:DirectorPane)=>void}){
  if(!available.length)return null;
  return <nav className={`director-drawer-rail${active?" director-drawer-rail--"+active:""}`} aria-label="Director panels">
    {available.map(kind=>{
      const open=active===kind;
      const label=kind==="endgame"?"Endgame":"Caches";
      return <button key={kind} type="button" className={`director-drawer-toggle director-drawer-toggle--${kind}${open?" is-active":""}`} aria-expanded={open} aria-controls={kind==="endgame"?"director-endgame-drawer":"director-cache-drawer"} aria-label={(open?"Close ":"Open ")+label} title={(open?"Close ":"Open ")+label} onClick={()=>onToggle(kind)}>
        <img src={kind==="endgame"?getUiIcon("currencies/spoils-of-conquest.png"):"/api/game/cache/icon?kind=pinnacle"} alt=""/>
        <span className={`director-drawer-chevron${open?" points-left":""}`} aria-hidden="true"/>
      </button>;
    })}
  </nav>;
}

function ActivityCard({
  label,
  mobileLabel,
  activity,
  rewardType,
  timer,
  unavailableText =
    "Unavailable",
  backgroundImage,
  icon,
  backgroundPosition,
  backgroundSize,
  daily = false,
  featured = false,
  disabled = false,
  status,
  progress,
  charges,
  onClick,
}: ActivityCardProps) {
  const rewardCategory=rewardType??activity?.type??"";
  const className = [
    "activity-dashboard-card",

    activity &&
    !disabled
      ? "activity-dashboard-card-active"
      : "activity-dashboard-card-disabled",

    backgroundImage
      ? "activity-dashboard-card-image"
      : "",

    daily
      ? "activity-dashboard-card-daily"
      : "",
  ]
    .filter(Boolean)
    .join(" ");

  const card = (
    <button
      type="button"
      title={activity?.name??unavailableText}
      aria-label={mobileLabel?[label,activity?.name??unavailableText,status].filter(Boolean).join(" · "):undefined}
      className={
        className
      }
      disabled={
        !activity ||
        disabled
      }
      onClick={
        activity &&
        !disabled
          ? onClick
          : undefined
      }
      style={
        backgroundImage
          ? {
              backgroundImage: `
                linear-gradient(
                  90deg,
                  rgba(5, 7, 12, 0.9) 0%,
                  rgba(5, 7, 12, 0.7) 54%,
                  rgba(5, 7, 12, 0.42) 100%
                ),
                url("${backgroundImage}")
              `,

              backgroundPosition:
                backgroundPosition ??
                "center",

              backgroundSize:
                backgroundSize ??
                "cover",
            }
          : undefined
      }
    >
      <div className="activity-dashboard-card-top">
        <span className="activity-dashboard-label">
          {icon && (
            <img
              className="activity-dashboard-label-icon"
              src={icon}
              alt=""
              aria-hidden="true"
            />
          )}

          {daily && (
            <span
              className="daily-rotation-icon"
              aria-hidden="true"
            >
              <span className="daily-rotation-core" />
            </span>
          )}

          {mobileLabel?<><span className="activity-label-desktop">{label}</span><span className="activity-label-mobile">{mobileLabel}</span></>:label}
        </span>

        {timer && (
          <span className="activity-dashboard-timer">
            <AnimatedClock />

            {timer}
          </span>
        )}
      </div>

      <div className="activity-dashboard-card-content">
        <h3>
          {activity?.name ??
            unavailableText}
        </h3>

        {activity?.destination && (
          <span className="activity-dashboard-destination">
            {
              activity.destination
            }
          </span>
        )}

        {charges && (
          <div className="activity-dashboard-charges">
            <span
              className="activity-charge-pips"
              aria-hidden="true"
            >
              {Array.from(
                {
                  length:
                    charges.max,
                },
                (
                  _,
                  index,
                ) => (
                  <i
                    key={
                      index
                    }
                    className={
                      index <
                      charges.remaining
                        ? "filled"
                        : ""
                    }
                  />
                ),
              )}
            </span>

            <strong>
              {
                charges.remaining
              }{" "}
              /{" "}
              {
                charges.max
              }{" "}
              CHARGES
            </strong>
            {charges.remaining < charges.max && charges.nextChargeAt ? (
              <span style={{fontSize:'.72rem',color:'#b6d6e5'}}>
                NEXT CHARGE IN {Math.floor(Math.max(0,charges.nextChargeAt-Math.floor(Date.now()/1000))/60)}:{String(Math.max(0,charges.nextChargeAt-Math.floor(Date.now()/1000))%60).padStart(2,'0')}
              </span>
            ) : null}
          </div>
        )}

        {progress && (
          <div className="activity-card-run-progress" aria-label="Timed activity progress">
            <div className="activity-card-run-track"><div style={{width: `${progress.percentage}%`}} /></div>
            <div className="activity-card-run-checkpoints">
              {Array.from({length: progress.total}, (_, i) => (
                <span key={i} className={i < progress.checkpoints ? "is-reached" : ""}>
                  {i < progress.checkpoints ? "✓" : "◇"} {activity?.encounters?.[i] ?? `Checkpoint ${i + 1}`}
                </span>
              ))}
            </div>
            <small>{Math.floor(progress.remaining / 60)}:{String(progress.remaining % 60).padStart(2,"0")} REMAINING</small>
          </div>
        )}
        {status && (
          <span className="activity-dashboard-status">
            {status}
          </span>
        )}
      </div>
      {activity&&activityRewardNames(rewardCategory,featured).length>0&&<ActivityRewardIcons type={rewardCategory} featured={featured}/>}
    </button>
  );
  return card;
}

/** Raid/dungeon runs use a lightweight top HUD rather than the encounter modal. */
function EndgameProgressBar({ activity, onFinished, onProgress }: {
  activity: Activity;
  onFinished: (loot: ActivityLootPayload | null) => void;
  onProgress: (progress: { remaining: number; percentage: number; checkpoints: number; total: number }) => void;
}) {
  const duration = activity.type === "raid" ? 60 : 30;
  const [remaining, setRemaining] = useState(duration);
  const [failure, setFailure] = useState("");
  useEffect(() => {
    let cancelled = false;
    let interval: number | undefined;
    const run = async () => {
      try {
        const startResponse = await fetch("/api/game/activity/run", {
          method: "POST", credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ activityId: activity.id, phase: "start" }),
        });
        const start = await startResponse.json() as { success?: boolean; error?: string; durationSeconds?: number; remainingSeconds?: number };
        if (!startResponse.ok || !start.success) throw new Error(start.error ?? "Unable to start activity");
        if (cancelled) return;
        const seconds = start.remainingSeconds ?? start.durationSeconds ?? duration;
        // The server uses integer seconds. Add a small grace period so a
        // browser clock cannot attempt to finish before the Worker permits it.
        const finishAt = Date.now() + seconds * 1000;
        const serverFinishAt = finishAt + 1250;
        setRemaining(seconds);
        await new Promise<void>(resolve => {
          interval = window.setInterval(() => {
            if (cancelled) { window.clearInterval(interval); resolve(); return; }
            const left = Math.max(0, Math.ceil((finishAt - Date.now()) / 1000));
            setRemaining(left);
            if (Date.now() >= serverFinishAt) { window.clearInterval(interval); resolve(); }
          }, 200);
        });
        if (cancelled) return;
        let data: {
          success?: boolean; error?: string; remainingSeconds?: number;
          result?: { fullClear: boolean; rewards?: Record<string, number>; xp: number;
            weapon?: { dropped: boolean; name: string | null; rarity: string | null; adept: boolean } };
        } = {};
        // A 409 is a timing signal, not a failed run. Wait out the server's
        // remaining time and retry without restarting the activity.
        for (let attempt = 0; attempt < 8; attempt++) {
          const response = await fetch("/api/game/activity/run", {
            method: "POST", credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ activityId: activity.id, phase: "finish" }),
          });
          data = await response.json();
          if (cancelled) return;
          if (response.status === 409 && data.remainingSeconds !== undefined) {
            const waitSeconds = Math.max(1, data.remainingSeconds + 1);
            setRemaining(Math.ceil(waitSeconds));
                await new Promise(resolve => window.setTimeout(resolve, waitSeconds * 1000));
            if (cancelled) return;
            continue;
          }
          if (!response.ok || !data.success || !data.result) {
            throw new Error(data.error ?? "Activity failed");
          }
          break;
        }
        if (!data.success || !data.result) throw new Error("Could not finalize activity. Please retry.");
        invalidateProfileSnapshot();
        if (cancelled) return;
        const result = data.result;
        if (!result.fullClear) {
            await new Promise(resolve => window.setTimeout(resolve, 2200));
          if (cancelled) return;
        }
        onFinished(result.fullClear ? {
          weapons: result.weapon?.dropped && result.weapon.name ? [result.weapon] : [],
          materials: result.rewards ?? {}, xp: result.xp ?? 0,
        } : null);
      } catch (error) {
        if (!cancelled) setFailure(error instanceof Error ? error.message : "Activity failed");
      }
    };
    void run();
    return () => { cancelled = true; if (interval !== undefined) window.clearInterval(interval); };
  }, [activity.id]);
  const percentage = Math.max(0, Math.min(100, (1 - remaining / duration) * 100));
  // Checkpoints represent elapsed encounter stages, not confirmed clears.
  const total = Math.max(1, activity.encounters?.length ?? 4);
  const checkpoints = Math.min(total, Math.floor(percentage * total / 100));
  useEffect(() => {
    onProgress({ remaining, percentage, checkpoints, total });
  }, [remaining, percentage, checkpoints, total, onProgress]);
  if (failure) return <span className="timed-run-error" role="alert">{failure}</span>;
  return null;
}

export default function Activities() {
  const [profileViewer,setProfileViewer]=useState<{playerId?:number}|null>(null);
  const [destinyManagerOpen,setDestinyManagerOpen]=useState(false);
  const [data, setData] =
    useState<ActivitiesResponse | null>(
      null,
    );

  const [loading, setLoading] =
    useState(true);

  const [error, setError] =
    useState("");

  const [clock, setClock] =
    useState(0);

  const [
    exploreElapsed,
    setExploreElapsed,
  ] = useState(0);
  
  const [directorDrawer,setDirectorDrawer]=useState<DirectorPane|null>(null);
  const [directoryKind, setDirectoryKind] = useState<'raids' | 'dungeons' | null>(null);
  const [cacheBusy,setCacheBusy] = useState(false);
  const [weeklyOpen,setWeeklyOpen]=useState(false);
  const [cachePin,setCachePin]=useState<CachePin|null>(readCachePin);
  const [pinnedWeekly,setPinnedWeekly]=useState<WeeklyPinnedProgress|null>(null);
  const [pinError,setPinError]=useState("");
  useEffect(()=>saveCachePin(cachePin),[cachePin]);
  useEffect(()=>{
    // Finished historical dailies disappear from the server response.
    // Keep tracking the same cache category at its new current reset.
    if(cachePin?.period==="daily"&&cachePin.day!==undefined&&data?.pinnacleCaches&&!data.pinnacleCaches.some(c=>c.kind===cachePin.kind&&c.day===cachePin.day)){
      setCachePin({period:"daily",kind:cachePin.kind});
    }
  },[cachePin,data]);
  const togglePin=(pin:CachePin)=>setCachePin(current=>sameCachePin(current,pin)?null:pin);
  const weeklyPinKind=cachePin?.period==="weekly"?cachePin.kind:null;
  // The modal already owns its refresh while open. Outside it, request only
  // the lightweight objective snapshot, never the reward/weapon collection.
  const receiveWeeklyStatus=useCallback((status:WeeklyStatus)=>{
    const selected=status.caches.find(c=>c.kind===weeklyPinKind);
    if(selected){setPinnedWeekly(toPinnedWeekly(selected));setPinError("");}
  },[weeklyPinKind]);
  const pinWeekly=(cache:WeeklyProgress)=>{
    setPinnedWeekly(toPinnedWeekly(cache));setPinError("");
    togglePin({period:"weekly",kind:cache.kind});
  };
  useEffect(()=>{
    if(!weeklyPinKind||weeklyOpen||!data?.pinnacleCaches)return;
    const controller=new AbortController();
    let pending=false;
    const refresh=async()=>{
      if(pending||controller.signal.aborted||document.visibilityState!=="visible")return;
      pending=true;
      try{
        const res=await fetch("/api/game/weekly-cache/status?pin="+weeklyPinKind,{cache:"no-store",signal:controller.signal});
        if(!res.ok)throw Error("Unable to refresh pinned cache.");
        const next=await res.json() as WeeklyPinnedProgress;
        if(!controller.signal.aborted){setPinnedWeekly(next);setPinError("");}
      }catch{if(!controller.signal.aborted)setPinError("Progress refresh unavailable.");}
      finally{pending=false;}
    };
    void refresh();
    // Activity state refreshes on clears and tracker loot. This interval is
    // a fallback for idle pages, and is reset whenever state is refreshed.
    const timer=window.setInterval(()=>void refresh(),60000);
    return()=>{controller.abort();window.clearInterval(timer);};
  },[weeklyPinKind,weeklyOpen,data]);
  const [cacheDays,setCacheDays] = useState<Partial<Record<CacheKind,number>>>({});
  const [openingCache,setOpeningCache] = useState("");
  const [cacheReveal,setCacheReveal] = useState<{kind:CacheKind;leaves:number;weapons:string[];materials:Record<string,number>;xp:number;weekly?:boolean;weaponSources?:Record<string,string>}|null>(null);
  const missingCacheRolls=cacheReveal?Math.max(0,(cacheReveal.weekly?WEEKLY_WEAPON_COUNT:CACHE_DEFINITIONS[cacheReveal.kind].weaponCount)-cacheReveal.weapons.length):0;
  const [cacheMessage,setCacheMessage] = useState("");
  const directoryRef = useRef<HTMLDialogElement>(null);
  const directorySlot = useRef<number|null>(null);
  useEffect(() => { const dialog = directoryRef.current; if (directoryKind && dialog && !dialog.open) dialog.showModal(); }, [directoryKind]);

  const [
    travelOpen,
    setTravelOpen,
  ] = useState(false);

  const [
    traveling,
    setTraveling,
  ] = useState(false);

  const [
    claimingExploration,
    setClaimingExploration,
  ] = useState(false);


  const [encounterDrops, setEncounterDrops] = useState<Array<{ id: number; loot: ActivityLootPayload }>>([]);
  const [lootDrop, setLootDrop] = useState<{ id: number; loot: ActivityLootPayload; before: LevelProgress | null } | null>(null);
  const beforeLevelRef = useRef<LevelProgress | null>(null);
  const lootDropCounter = useRef(0);

  const [
    selectedEndgameActivity,
    setSelectedEndgameActivity,
  ] = useState<Activity | null>(
    null,
  );

  const [endgameSlots,setEndgameSlots]=useState<(Activity|null)[]>([null,null,null,null]);
  const restoredEndgame=useRef(false);
  useEffect(()=>{
    if(restoredEndgame.current||!data?.endgameDirectory||!data.activeEndgameRuns)return;
    restoredEndgame.current=true;
    const pendingIds=new Set(data.activeEndgameRuns.map(run=>run.id));
    const raids=data.endgameDirectory.raids.filter(a=>pendingIds.has(a.id)).slice(0,2);
    const dungeons=data.endgameDirectory.dungeons.filter(a=>pendingIds.has(a.id)).slice(0,2);
    if(raids.length||dungeons.length){
      setEndgameSlots([raids[0]??null,raids[1]??null,dungeons[0]??null,dungeons[1]??null]);
      setDirectorDrawer("endgame");
    }
  },[data]);
  // Homepage links open the relevant Director pane without beginning an activity.
  const followedHomeLink = useRef(false);
  useEffect(() => {
    if (!data || loading || followedHomeLink.current) return;
    followedHomeLink.current = true;
    const panel = new URLSearchParams(window.location.search).get("panel");
    if (data.pinnacleCaches && (panel === "caches" || panel === "weekly")) {
      setDirectorDrawer("caches");
      if (panel === "weekly") setWeeklyOpen(true);
    }
    const target = window.location.hash.slice(1);
    if (["director-daily-showdown","director-featured-endgame","director-featured-raids","director-featured-dungeons","director-fishing"].includes(target)) {
      const frame = window.requestAnimationFrame(() => document.getElementById(target)?.scrollIntoView({block:"start"}));
      return () => window.cancelAnimationFrame(frame);
    }
  }, [data, loading]);
  const [timedActivities, setTimedActivities] = useState<Activity[]>([]);
  const [timedProgress, setTimedProgress] = useState<Record<string, { remaining: number; percentage: number; checkpoints: number; total: number }>>({});
  const timedStorageKey = "discordiny:timed-activities:v2";
  useEffect(() => {
    if (!data) return;
    if (data.featuredEndgame) {
      setTimedActivities([]);
      setTimedProgress({});
      try { localStorage.removeItem(timedStorageKey); } catch { /* optional storage */ }
      return;
    }
    try {
      const saved = JSON.parse(localStorage.getItem(timedStorageKey) || "[]") as Array<{id: string; expires: number}>;
      const active = saved.filter(entry => entry.expires > Date.now() - 300000);
      const available = [...(data.endgameDirectory?.raids ?? []), ...(data.endgameDirectory?.dungeons ?? []), data.current.raid, data.current.dungeon, data.rotation.dailyRaid.activity, data.rotation.dailyDungeon.activity].filter((a): a is Activity => Boolean(a));
      setTimedActivities(current => {
        const additions = available.filter(activity => active.some(entry => entry.id === String(activity.id)) && !current.some(item => item.id === activity.id));
        return additions.length ? [...current, ...additions] : current;
      });
    } catch { /* local storage may be unavailable */ }
  }, [!!data?.featuredEndgame, data?.current.raid?.id, data?.current.dungeon?.id, data?.rotation.dailyRaid.activity?.id, data?.rotation.dailyDungeon.activity?.id]);

  function startTimedActivity(activity: Activity) {
    setTimedActivities(current => current.some(item => item.id === activity.id)
      ? current : [...current, activity]);
    try {
      const saved = JSON.parse(localStorage.getItem(timedStorageKey) || "[]") as Array<{id:string; expires:number}>;
      const filtered = saved.filter(entry => entry.id !== String(activity.id) && entry.expires > Date.now() - 300000);
      filtered.push({id: String(activity.id), expires: Date.now() + (data?.featuredEndgame ? (activity.type === "raid" ? 180 : 120) : (activity.type === "raid" ? 60 : 30)) * 1000});
      localStorage.setItem(timedStorageKey, JSON.stringify(filtered));
    } catch { /* optional browser persistence */ }
    void fetchProfileSnapshot<{ level?: LevelProgress }>(8000, "level")
      .then(profile => { if (profile?.level) beforeLevelRef.current = profile.level as LevelProgress; })
      .catch(() => {});
  }

  useEffect(() => {
    if (!selectedEndgameActivity) return;
    let cancelled = false;
    beforeLevelRef.current = null;
    void fetchProfileSnapshot<{ level?: LevelProgress }>(8000, "level")
      .then((data) => { if (!cancelled && data?.level) beforeLevelRef.current = data.level as LevelProgress; })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [selectedEndgameActivity]);

  const [
    globalActivityEvents,
    setGlobalActivityEvents,
  ] = useState<
    GlobalActivityFeedEvent[]
  >([]);

  const [
    globalFeedLoading,
    setGlobalFeedLoading,
  ] = useState(true);

  const [
    feedClock,
    setFeedClock,
  ] = useState(
    Date.now(),
  );


  const feedRefreshingRef =
    useRef(false);

  const loadedAtRef =
    useRef(
      Date.now(),
    );

  const refreshingRef =
    useRef(false);

  // Rotation countdowns can remain at zero until the server's next rotation.
  // Retry periodically instead of fetching the entire activity state every second.
  const rotationRetryAtRef = useRef(0);

  const travelRef =
    useRef<HTMLDivElement | null>(
      null,
    );

  const loadActivities =
    useCallback(
      async (
        showLoading = false,
      ) => {
        if (
          refreshingRef.current
        ) {
          return;
        }

        refreshingRef.current =
          true;

        if (showLoading) {
          setLoading(true);
        }

        try {
          const response =
            await fetch(
              "/api/game/activities",
              {
                credentials:
                  "include",
              },
            );

          const result =
            (await response.json()) as
              ActivitiesResponse;

          if (
            !response.ok ||
            !result.authenticated
          ) {
            throw new Error(
              "Unable to load activities.",
            );
          }

          loadedAtRef.current =
            Date.now();
          rotationRetryAtRef.current = 0;

          setData(
            result,
          );

          setExploreElapsed(
            Math.min(
              result.player
                .explore
                .elapsedSeconds,

              result.player
                .explore
                .maxSeconds,
            ),
          );

          
          setClock(0);
          setError("");
        } catch (err) {
          setError(
            err instanceof Error
              ? err.message
              : "Unable to load activities.",
          );
        } finally {
          refreshingRef.current =
            false;

          if (showLoading) {
            setLoading(false);
          }
        }
      },
      [],
    );

  const loadGlobalActivityFeed =
    useCallback(
      async () => {
        if (
          feedRefreshingRef.current
        ) {
          return;
        }

        feedRefreshingRef.current =
          true;

        try {
          const response =
            await fetchGlobalActivityFeed();

          const result =
            (await response.json()) as
              GlobalActivityFeedResponse;

          if (
            !response.ok ||
            !result.authenticated
          ) {
            return;
          }

          setGlobalActivityEvents(
            Array.isArray(
              result.events,
            )
              ? result.events
              : [],
          );
        } catch {
          /*
           * The feed is supplemental UI, so a temporary
           * refresh failure should not replace the Director
           * page with an error state.
           */
        } finally {
          feedRefreshingRef.current =
            false;

          setGlobalFeedLoading(
            false,
          );
        }
      },
      [],
    );

  useEffect(() => {
    void loadActivities(
      true,
    );
  }, [loadActivities]);

  useEffect(() => {
    const refresh = () => { void loadActivities(); };
    window.addEventListener("discordiny-tracker-loot",refresh);
    return () => window.removeEventListener("discordiny-tracker-loot",refresh);
  },[loadActivities]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      // Avoid an extra read if the user just loaded or refreshed the page.
      if (Date.now() - loadedAtRef.current > 60_000) {
        rotationRetryAtRef.current = Date.now() + 30_000;
        void loadActivities();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [loadActivities]);

  useEffect(() => {
    const stop = subscribeGlobalFeedRefresh(() => void loadGlobalActivityFeed());
    const clockInterval = window.setInterval(() => setFeedClock(Date.now()), 30000);
    return () => { stop(); window.clearInterval(clockInterval); };
  }, [loadGlobalActivityFeed]);

  useEffect(() => {
    function handleOutsideClick(
      event: MouseEvent,
    ) {
      if (
        travelRef.current &&
        !travelRef.current.contains(
          event.target as Node,
        )
      ) {
        setTravelOpen(
          false,
        );
      }
    }

    document.addEventListener(
      "mousedown",
      handleOutsideClick,
    );

    return () => {
      document.removeEventListener(
        "mousedown",
        handleOutsideClick,
      );
    };
  }, []);

  useEffect(() => {
    const interval =
      window.setInterval(
        () => {
          setClock(
            Math.floor(
              (
                Date.now() -
                loadedAtRef.current
              ) /
                1000,
            ),
          );
        },
        1000,
      );

    return () => {
      window.clearInterval(
        interval,
      );
    };
  }, []);

  useEffect(() => {
    if (!data) {
      return;
    }

    setExploreElapsed(
      Math.min(
        data.player
          .explore
          .elapsedSeconds +
          clock,

        data.player
          .explore
          .maxSeconds,
      ),
    );
  }, [
    clock,
    data,
  ]);

  useEffect(() => {
    if (!data) {
      return;
    }

    const globalTimers = [
      data.rotation
        .dailyShowdown
        .remainingSeconds,

      data.rotation
        .dailyDungeon
        .remainingSeconds,

      data.rotation
        .dailyRaid
        .remainingSeconds,

      data.rotation.solo_ops.remainingSeconds,
      data.rotation.fireteam_ops.remainingSeconds,
      data.rotation.arena_ops.remainingSeconds,

      data.rotation
        .infiltration
        .remainingSeconds,

      data.rotation
        .showdown
        .remainingSeconds,

      data.rotation
        .crawl
        .remainingSeconds,
    ];

    const rotationExpired =
      globalTimers.some(
        (
          remaining,
        ) =>
          remaining -
            clock <=
          0,
      );

    const chargeExpired = [data.player.showdown.daily, data.player.endgame.dailyDungeon, data.player.endgame.dailyRaid].some(charge => !!charge.nextChargeAt && charge.remainingCharges < charge.maxCharges && charge.nextChargeAt <= data.serverTime + clock);
    if ((rotationExpired || chargeExpired) && document.visibilityState === "visible") {
      const now = Date.now();
      if (now >= rotationRetryAtRef.current) {
        rotationRetryAtRef.current = now + 30_000;
        void loadActivities();
      }
    }
  }, [
    clock,
    data,
    loadActivities,
  ]);

  async function travel(
    destination: string,
  ) {
    if (
      !data ||
      traveling ||
      destination ===
        data.player
          .destination
    ) {
      setTravelOpen(
        false,
      );

      return;
    }

    setTraveling(
      true,
    );

    setTravelOpen(
      false,
    );

    setError("");

    try {
      const response =
        await fetch(
          "/api/game/travel",
          {
            method:
              "POST",

            credentials:
              "include",

            headers: {
              "Content-Type":
                "application/json",
            },

            body:
              JSON.stringify({
                destination,
              }),
          },
        );

      const result =
        (await response.json()) as {
          success?: boolean;
          zone?: string;
          error?: string;
        };

      if (
        !response.ok ||
        !result.success
      ) {
        throw new Error(
          result.error ||
            "Failed to travel.",
        );
      }

      await loadActivities();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to travel.",
      );
    } finally {
      setTraveling(
        false,
      );
    }
  }

  function rotationTimer(
    rotation: Rotation,
  ): string {
    return formatRotationTime(
      Math.max(
        0,

        rotation
          .remainingSeconds -
          clock,
      ),
    );
  }

  async function claimExplorationRewards() {
    if (
      claimingExploration ||
      exploreElapsed < 300
    ) {
      return;
    }

    setClaimingExploration(true);
    let explorationBefore: LevelProgress | null = null;
    try {
      const profileData = await fetchProfileSnapshot<{ level?: LevelProgress }>(8000, "level");
      explorationBefore = profileData?.level ?? null;
    } catch { /* XP popup still works without a starting level snapshot. */ }
    setError("");

    try {
      const response = await fetch(
        "/api/game/explore/claim",
        {
          method: "POST",
          credentials: "include",
        },
      );

      const result =
        (await response.json()) as {
          success?: boolean;
          error?: string;
          destination?: string;
          elapsedSeconds?: number;
          xp?: number;
          rewards?: Record<string, number>;
          weapon?: {
            dropped: boolean;
            name: string | null;
          };
          weapons?: Array<{ name: string; rarity: string | null; adept: boolean }>;
        };

      if (
        !response.ok ||
        !result.success
      ) {
        throw new Error(
          result.error ||
            "Failed to claim exploration rewards.",
        );
      }
      invalidateProfileSnapshot();

      const weapons = result.weapons ?? (result.weapon?.dropped && result.weapon.name
        ? [{ name: result.weapon.name, rarity: null, adept: /\(Adept\)$/i.test(result.weapon.name) }]
        : []);
      setLootDrop({
        id: ++lootDropCounter.current,
        before: explorationBefore,
        loot: {
          weapons: weapons.map((weapon) => ({
            dropped: true,
            name: weapon.name,
            rarity: weapon.rarity,
            adept: weapon.adept,
          })),
          materials: result.rewards ?? {},
          xp: result.xp ?? 0,
          source: "Exploration",
        },
      });

      await loadActivities();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to claim exploration rewards.",
      );
    } finally {
      setClaimingExploration(false);
    }
  }

  function openEndgameActivity(
    activity: Activity | null,
    requestedSlot?: number,
  ) {
    if (!activity) {
      return;
    }

    if (
      ![
        "raid",
        "dungeon",
        "solo_ops",
        "fireteam_ops",
        "arena_ops",
      ].includes(
        activity.type,
      )
    ) {
      return;
    }

    if(data?.featuredEndgame&&["raid","dungeon"].includes(activity.type)){
      setDirectorDrawer("endgame");
      setEndgameSlots(current=>{if(current.some(a=>a?.id===activity.id))return current;const offset=activity.type==="raid"?0:2;const index=requestedSlot!==undefined?(requestedSlot>=offset&&requestedSlot<=offset+1&&current[requestedSlot]===null?requestedSlot:-1):current[offset]===null?offset:current[offset+1]===null?offset+1:-1;if(index<0)return current;return current.map((a,i)=>i===index?activity:a);});
      return;
    }
    if (!data?.featuredEndgame && (activity.type === "raid" || activity.type === "dungeon")) {
      startTimedActivity(activity);
      return;
    }
    setSelectedEndgameActivity(activity);
  }

  function openInfiltrationActivity(
    activity: Activity | null,
  ) {
    if (!activity) {
      return;
    }

    setSelectedEndgameActivity(
      activity,
    );
  }

  function openShowdownActivity(
    activity: Activity | null,
  ) {
    if (!activity) {
      return;
    }

    const source =
      activity.weapon_source
        ?.trim()
        .toLowerCase();

    const validShowdownSource =
      source === "seraph" ||
      source === "sieve" ||
      source === "lucent" ||
      source === "cos" ||
      source === "sos" ||
      source === "eow";

    if (
      !validShowdownSource
    ) {
      return;
    }

    setSelectedEndgameActivity(
      activity,
    );
  }

  function openCrawlActivity(
    activity: Activity | null,
  ) {
    if (!activity) {
      return;
    }

    const source =
      activity.weapon_source
        ?.trim()
        .toLowerCase();

    if (
      source !== "coil" &&
      source !== "contest" &&
      source !== "nether"
    ) {
      return;
    }

    setSelectedEndgameActivity(
      activity,
    );
  }

  if (loading) {
    return (
      <div className="activities-screen">
        <TopBar />

        <main className="activities-page">
          <div className="activities-loading">
            Loading activities...
          </div>
        </main>
      </div>
    );
  }

  if (
    error &&
    !data
  ) {
    return (
      <div className="activities-screen">
        <TopBar />

        <main className="activities-page">
          <div className="activities-error">
            {error}
          </div>
        </main>
      </div>
    );
  }

  if (!data) {
    return null;
  }

  const destinationBanner =
    findDestinationImage(
      data.player
        .destination,
    );

  const exploreMax =
    data.player
      .explore
      .maxSeconds;

  const explorePercentage =
    Math.min(
      100,

      Math.max(
        0,

        (
          exploreElapsed /
          exploreMax
        ) * 100,
      ),
    );

  const exploreCapped =
    exploreElapsed >=
    exploreMax;

  const dungeonCooldownRemaining =
    Math.max(
      0,

      data.player
        .endgame
        .dungeon
        .remainingSeconds -
        clock,
    );

  const raidCooldownRemaining =
    Math.max(
      0,

      data.player
        .endgame
        .raid
        .remainingSeconds -
        clock,
    );





  const dailyShowdownCharges =
    data.player
      .showdown
      .daily;

  const soloOpsCooldownRemaining =
    Math.max(
      0,

      data.player
        .vanguard
        .solo_ops
        .remainingSeconds -
        clock,
    );

  const fireteamOpsCooldownRemaining =
    Math.max(
      0,

      data.player
        .vanguard
        .fireteam_ops
        .remainingSeconds -
        clock,
    );

  const arenaOpsCooldownRemaining =
    Math.max(
      0,

      data.player
        .vanguard
        .arena_ops
        .remainingSeconds -
        clock,
    );

  const infiltrationCooldownRemaining =
    Math.max(
      0,

      data.player
        .infiltration
        .remainingSeconds -
        clock,
    );

  const showdownCooldownRemaining =
    Math.max(
      0,

      data.player
        .showdown
        .remainingSeconds -
        clock,
    );

  const crawlCooldownRemaining =
    Math.max(
      0,

      data.player
        .crawl
        .remainingSeconds -
        clock,
    );

  const weaponDropEvents = globalActivityEvents.filter(
    (event) => Boolean(event.weapon?.name?.trim()) || event.activityType === "legendary_achievement" || event.activityType === "exotic_achievement",
  );

  const visibleGlobalActivityEvents = groupFeedEvents(weaponDropEvents).slice(0, 10);

  const dailyShowdownCard = (
    <section id="director-daily-showdown" className="director-daily-showdown" aria-label="Daily Showdown">
                  <ActivityCard
                    label="DAILY SHOWDOWN" rewardType="daily_showdown"
                    timer={"ROTATES IN "+rotationTimer(data.rotation.dailyShowdown)}
                    activity={
                      data.rotation
                        .dailyShowdown
                        .activity
                    }
                    backgroundImage={
                      getDailyShowdownBanner(
                        data.rotation
                          .dailyShowdown
                          .activity,
                      )
                    }
                    charges={{
                      remaining:
                        dailyShowdownCharges
                          .remainingCharges,

                      max:
                        dailyShowdownCharges
                          .maxCharges,
                      nextChargeAt: dailyShowdownCharges.nextChargeAt,
                    }}
                    disabled={
                      dailyShowdownCharges
                        .remainingCharges <=
                      0
                    }
                    status={
                      dailyShowdownCharges
                        .remainingCharges <=
                      0
                        ? "DAILY LIMIT REACHED"
                        : undefined
                    }
                    onClick={() =>
                      openShowdownActivity(
                        data.rotation
                          .dailyShowdown
                          .activity,
                      )
                    }
                    daily
                  />
                </section>
  );

  return (
    <div className="activities-screen">
      <TopBar />

      <main className="activities-page">
        <div className="activities-container">
              <header className="activities-header director-header">
                <div className="director-title-block">
                <span className="activities-eyebrow">
                  ACTIVITIES
                </span>

                <h1>
                  Director
                </h1>

                <p>
                  Click an activity to engage.
                </p>
                <div className="director-suggestions-shortcut"><ArmorySuggestionsButton/></div>
                {data.canManageDestinyLinks && <button className="destiny-link-entry" type="button" onClick={()=>setDestinyManagerOpen(true)}>Destiny 2 Activity Linking</button>}
                {data.canManageDestinyLinks && destinyManagerOpen && <DestinyActivityManager onClose={()=>setDestinyManagerOpen(false)}/>}
                </div>
                {dailyShowdownCard}
              {cachePin&&data.pinnacleCaches&&<PinnedCache pin={cachePin}
                daily={cachePin.period==="daily"?pinnedDailyProgress(data.pinnacleCaches,cachePin):undefined}
                weekly={pinnedWeekly?.kind===weeklyPinKind?pinnedWeekly:undefined}
                error={pinError} onUnpin={()=>setCachePin(null)}
                onOpen={()=>{setDirectorDrawer("caches");if(cachePin.period==="weekly")setWeeklyOpen(true);else{const cache=pinnedDailyProgress(data.pinnacleCaches!,cachePin);if(cache)setCacheDays(previous=>({...previous,[cache.kind]:cache.day}));}}}/>}
              </header>
                <DirectorDrawerRail active={directorDrawer} available={[...(data.endgameDirectory?["endgame" as const]:[]),...(data.pinnacleCaches?["caches" as const]:[])]} onToggle={kind=>setDirectorDrawer(current=>current===kind?null:kind)}/>
                {data.pinnacleCaches && <DirectorDrawer kind="caches" id="director-cache-drawer" label="Caches" open={directorDrawer==="caches"}>
                  <div className="director-cache-heading"><h2 id="director-daily-cache-title">Pinnacle Caches</h2><small title="Daily reset at 17:00 UTC">{formatRotationTime(Math.max(0,(data.featuredEndgame?.remainingSeconds ?? 0)-clock))}</small></div>
                  <section className="director-pinnacle-caches" aria-labelledby="director-daily-cache-title">
                  {CACHE_KINDS.map(kind => {
                    const available=data.pinnacleCaches!.filter(cache=>cache.kind===kind).sort((a,b)=>b.day-a.day);
                    const cache=available.find(cache=>cache.day===cacheDays[kind])??available[0];
                    if(!cache)return null;
                    const ready=cache.ready;
                    const pin:CachePin={period:"daily",kind,...(cache.day!==available[0].day?{day:cache.day}:{})};
                    const directoryKind=kind==="raid"?"raids":kind==="dungeon"?"dungeons":null;
                    return <div className={`director-cache-card cache-${kind}${cache.claimed?" cache-claimed":ready?" cache-ready":""}${openingCache===kind+cache.day?" cache-opening":""}`} key={kind}>
                      <div className="director-cache-hero"><img className="director-cache-icon" src={`/api/game/cache/icon?kind=${kind}`} alt="" /><div><strong>{CACHE_DEFINITIONS[kind].name}</strong><small>{cache.claimed?"REDEEMED":ready?"READY TO OPEN":"DAILY PINNACLE"}</small></div><b>{cache.completedCount}/{cache.requiredCount}</b><CachePinButton active={sameCachePin(cachePin,pin)} label={CACHE_DEFINITIONS[kind].name} onClick={()=>togglePin(pin)}/></div>
                      {data.pinnacleCaches!.length>new Set(data.pinnacleCaches!.map(entry=>entry.kind)).size&&<select disabled={available.length===1} className="director-cache-day" aria-label={CACHE_DEFINITIONS[kind].name+" reset day"} value={cache.day} onChange={event=>setCacheDays(previous=>({...previous,[kind]:Number(event.target.value)}))}>{available.map((entry,index)=><option key={entry.day} value={entry.day}>{index===0?"Current reset":new Date(entry.day*86400000).toISOString().slice(0,10)+" reset · Ready"}</option>)}</select>}
                      <div className="director-cache-objectives">{cache.objectives.map(objective=><CompletedActivitiesHint key={objective.key} names={objective.completed.map(activity=>activity.name)}><div className="director-cache-objective">
                        <small className="director-cache-objective-label"><span>{objective.label} <span className="director-info-symbol" aria-hidden="true">i</span></span><b>{Math.min(objective.required,objective.completed.length)}/{objective.required}</b></small>
                        <div className="director-cache-segments" aria-label={`${objective.label}: ${Math.min(objective.required,objective.completed.length)} of ${objective.required} completed`}>{Array.from({length:objective.required},(_,n)=><i key={n} className={n<objective.completed.length?"filled":""}/>)}</div>
                      </div></CompletedActivitiesHint>)}</div>
                      <div className="cache-reward-preview">{cacheRewardNames(kind).map(name=>name===WEAPON_TOKEN?<span key={name} className="cache-weapon-count" title={WEAPON_TOKEN_TOOLTIP}><CacheRewardIcon name={name}/><b>×{DAILY_WEAPON_TOKENS}</b></span>:name==="Weapon"?<span key={name} className="cache-weapon-count" title={CACHE_WEAPON_TOOLTIP}><CacheRewardIcon name={name}/><b>×{CACHE_DEFINITIONS[kind].weaponCount}</b></span>:<CacheRewardIcon key={name} name={name}/>)}</div>
                      <button type="button" disabled={cache.claimed || cacheBusy} onClick={async()=>{if(!ready){setDirectorDrawer(null);if(directoryKind){directorySlot.current=null;setDirectoryKind(directoryKind);}else document.getElementById("director-"+kind)?.scrollIntoView({behavior:"smooth",block:"start"});return;}setCacheBusy(true);setOpeningCache(cache.kind+cache.day);setCacheMessage("");try{const response=await fetch("/api/game/pinnacle/claim",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({day:cache.day,kind:cache.kind})});const result=await response.json() as {error?:string;leaves?:number;weapons?:string[];weapon?:string|null;materials?:Record<string,number>;xp?:number};if(!response.ok)throw new Error(result.error??"Claim failed");setCacheReveal({kind:cache.kind,leaves:result.leaves??0,weapons:result.weapons??(result.weapon?[result.weapon]:[]),materials:result.materials??{},xp:result.xp??0});invalidateProfileSnapshot();void loadActivities();void loadGlobalActivityFeed();}catch(e){setCacheMessage(e instanceof Error?e.message:"Claim failed");}finally{setCacheBusy(false);setOpeningCache("");}}}>{cache.claimed?"CLAIMED":openingCache===cache.kind+cache.day?"OPENING…":ready?"OPEN CACHE":"VIEW ACTIVITIES"}</button>
                    </div>;
                  })}
                  </section>
                  <button type="button" className="director-weekly-caches" onClick={()=>setWeeklyOpen(true)}>
                    <img className="director-weekly-pile" src="/api/game/cache/icon?kind=pile" alt=""/>
                    <strong>Weekly Caches</strong><small>5× rewards</small><span className="director-weekly-open-label">VIEW CACHES</span>
                  </button>
                  {cacheMessage && <small role="status" className="director-cache-message">{cacheMessage}</small>}
                </DirectorDrawer>}
                {data.pinnacleCaches&&<>
                  {weeklyOpen&&<WeeklyCaches onClose={()=>setWeeklyOpen(false)} pinnedKind={weeklyPinKind} onPin={pinWeekly} onStatus={receiveWeeklyStatus} onReward={(kind,receipt)=>{const {"Lumia Leaves":leaves=0,...materials}=receipt.rewards;setCacheReveal({kind,weekly:true,leaves,weapons:receipt.weapons.map(w=>w.name),weaponSources:Object.fromEntries(receipt.weapons.map(w=>[w.name,w.source])),materials,xp:receipt.xp});invalidateProfileSnapshot();void loadActivities();void loadGlobalActivityFeed();}}/>}
                  {cacheReveal && createPortal(<dialog className="director-cache-reveal-toplayer" ref={node=>{if(node&&!node.open)node.showModal();}} onCancel={e=>{e.preventDefault();setCacheReveal(null);}} onClick={e=>{if(e.target===e.currentTarget)setCacheReveal(null);}}><section role="dialog" aria-modal="true" aria-label="Cache rewards" className={`director-cache-reveal cache-${cacheReveal.kind}`} onClick={e=>e.stopPropagation()}><img className="director-cache-icon" src={`/api/game/cache/icon?kind=${cacheReveal.kind}${cacheReveal.weekly?"&weekly=1":""}`} alt=""/><h2>{(cacheReveal.weekly?WEEKLY_DEFINITIONS:CACHE_DEFINITIONS)[cacheReveal.kind].name.toUpperCase()} OPENED</h2><strong>{cacheReveal.leaves.toLocaleString()} Lumia Leaves</strong>{cacheReveal.weapons.length>0&&<div className="director-cache-reveal-weapons">{cacheReveal.weapons.map(weapon=><div key={weapon} className="director-cache-reveal-weapon"><FeedWeaponIcon name={weapon} adept={/\((Adept|Timelost|Harrowed)\)$/i.test(weapon)} image={(cacheReveal.weaponSources?.[weapon]?findWeaponIcon(cacheReveal.weaponSources[weapon],weapon):null)??getWeaponImage(weapon)}/><small>{weapon}</small></div>)}</div>}{cacheReveal.weapons.length>0&&<small>{cacheReveal.weapons.length===1?"New weapon acquired":cacheReveal.weapons.length+" new weapons acquired"}</small>}{missingCacheRolls>0&&<small>Unfilled weapon {missingCacheRolls===1?"roll":"rolls"} · +{missingCacheRolls*EMPTY_WEAPON_SLOT_TOKENS} bonus Weapon Tokens</small>}<div className="cache-reward-preview cache-reward-actual">{Object.entries({...cacheReveal.materials,...(cacheReveal.xp?{XP:cacheReveal.xp}:{})}).map(([name,amount])=><span key={name} className="cache-leaf-amount"><CacheRewardIcon name={name}/><b>{amount.toLocaleString()}</b></span>)}</div><button type="button" autoFocus onClick={()=>setCacheReveal(null)}>CONTINUE</button></section></dialog>,document.body)}
                </>}
            {data.endgameDirectory&&<DirectorDrawer kind="endgame" id="director-endgame-drawer" label="Endgame" open={directorDrawer==="endgame"}><h2>Active Endgame</h2><div className="director-active-grid">{endgameSlots.map((activity,index)=><div className="director-active-slot" key={index}><small>{index<2?"RAID":"DUNGEON"} SLOT {index%2+1}</small>{activity?<EndgameSlotRunner key={activity.id} featured={!!data.featuredEndgame?.[index<2?"raids":"dungeons"].some(a=>a.id===activity.id)} activity={activity} backgroundImage={getActivityBanner(activity)} onClose={()=>setEndgameSlots(current=>current.map((a,i)=>i===index?null:a))} onEncounterLoot={materials=>setEncounterDrops(current=>[...current,{id:++lootDropCounter.current,loot:{weapons:[],materials,xp:0,source:activity.name}}])} onFinished={loot=>{const id=++lootDropCounter.current;setEncounterDrops(current=>[...current,{id,loot:{...loot,source:activity.name}}]);invalidateProfileSnapshot();void loadActivities();window.setTimeout(()=>void loadActivities(),1200);void loadGlobalActivityFeed();}}/>:<button type="button" className="director-empty-slot" aria-label={`Select ${index<2?"raid":"dungeon"} for slot ${index%2+1}`} onClick={()=>{directorySlot.current=index;setDirectoryKind(index<2?"raids":"dungeons");}}><span aria-hidden="true">+</span><strong>{index<2?"Select raid":"Select dungeon"}</strong></button>}</div>)}</div></DirectorDrawer>}
          <div className="activities-layout">

            <div className="activities-main">



              {/* EXPLORATION REWARDS + FISHING */}

              <div className="exploration-activity-row">
                {window.location.hostname==="beta.discordiny.com"?<OrbitExploration surface="activities" onReward={()=>{void loadActivities();void loadGlobalActivityFeed();}}/>:
                <section
                  className={[
                  "exploration-rewards",

                  destinationBanner
                    ? "exploration-rewards-banner"
                    : "",

                  travelOpen
                    ? "travel-menu-open"
                    : "",
                ]
                  .filter(
                    Boolean,
                  )
                  .join(" ")}
                style={
                  destinationBanner
                    ? {
                        backgroundImage: `
                          linear-gradient(
                            90deg,
                            rgba(5, 8, 14, 0.92) 0%,
                            rgba(5, 8, 14, 0.7) 52%,
                            rgba(5, 8, 14, 0.48) 100%
                          ),
                          url("${destinationBanner}")
                        `,
                      }
                    : undefined
                }
              >
                <div
                  className="exploration-scan"
                  aria-hidden="true"
                />

                <div
                  className="exploration-particles"
                  aria-hidden="true"
                >
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                  <i />
                </div>

                <div className="exploration-rewards-main">
                  <div className="exploration-rewards-heading">
                    <span className="exploration-rewards-eyebrow">
                      EXPLORATION
                      REWARDS
                    </span>

                    <div className="exploration-title-row">
                      <h2>
                        {
                          data.player
                            .destination
                        }
                      </h2>

                      <div
                        className="activity-travel"
                        ref={
                          travelRef
                        }
                      >
                        <button
                          type="button"
                          className="activity-travel-button"
                          disabled={
                            traveling
                          }
                          aria-expanded={
                            travelOpen
                          }
                          onClick={() =>
                            setTravelOpen(
                              (
                                open,
                              ) =>
                                !open,
                            )
                          }
                        >
                          {traveling
                            ? "TRAVELING..."
                            : "TRAVEL"}

                          {!traveling && (
                            <span
                              className={`activity-travel-arrow ${
                                travelOpen
                                  ? "open"
                                  : ""
                              }`}
                            >
                              ▼
                            </span>
                          )}
                        </button>

                        {travelOpen && (
                          <div className="activity-travel-menu">
                            {DESTINATIONS.map(
                              (
                                destination,
                              ) => {
                                const active =
                                  destination ===
                                  data
                                    .player
                                    .destination;

                                return (
                                  <button
                                    key={
                                      destination
                                    }
                                    type="button"
                                    className={[
                                      "activity-travel-option",

                                      active
                                        ? "active"
                                        : "",

                                    ]
                                      .filter(
                                        Boolean,
                                      )
                                      .join(
                                        " ",
                                      )}
                                    onClick={() =>
                                      void travel(
                                        destination,
                                      )
                                    }
                                  >
                                    <span>
                                      {
                                        destination
                                      }
                                    </span>

                                    {active && (
                                      <small>
                                        CURRENT
                                      </small>
                                    )}
                                  </button>
                                );
                              },
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <p>
                      Rewards accumulate
                      while exploring your
                      current destination,
                      up to 24 hours.
                    </p>
                  </div>

                  <div className="exploration-rewards-time">
                    

                    <strong>
                      {formatExploreTime(
                        exploreElapsed,
                      )}
                    </strong>

                    <span>
                      / 24h
                    </span>
                  </div>
                </div>

                <div className="exploration-progress">
                  <div
                    className="exploration-progress-fill"
                    style={{
                      width:
                        `${explorePercentage}%`,
                    }}
                  >
                    <span />
                  </div>
                </div>

                <div className="exploration-rewards-footer">
                  <div className="exploration-rewards-status">
                    <div>
                      <span>
                        {exploreCapped
                          ? "MAXIMUM REWARDS READY"
                          : "EXPLORING"}
                      </span>

                      {!exploreCapped && (
                        <span className="exploration-radar" aria-hidden="true"><i /><b /><em /></span>
                      )}
                    </div>

                    
                    {data.player.explore.tokenIntervalSeconds&&<ExplorationTokenReward elapsedSeconds={exploreElapsed}/>}
                  </div>

                  <div className="exploration-claim-actions">
                  <DirectorTooltip content={<ActivityRewardIcons type="exploration"/>} focusable={claimingExploration||exploreElapsed<300}>
                  <button
                    type="button"
                    className="exploration-claim-button"
                    disabled={
                      claimingExploration ||
                      exploreElapsed < 300
                    }
                    onClick={() =>
                      void claimExplorationRewards()
                    }
                  >
                    {claimingExploration
                      ? "CLAIMING..."
                      : "CLAIM"}
                  </button>
                  </DirectorTooltip>
                  
                  </div>
                </div>

                </section>}


                <button
                  type="button"
                  id="director-fishing" className="fishing-activity-card"
                  style={{
                    backgroundImage: `
                      linear-gradient(
                        180deg,
                        rgba(4, 8, 14, 0.18) 0%,
                        rgba(4, 8, 14, 0.48) 58%,
                        rgba(4, 8, 14, 0.9) 100%
                      ),
                      url("${getPinnacleImage("fishbg.png") ?? ""}")
                    `,
                  }}
                  aria-label="Fishing activity"
                >
                  <span className="fishing-bubbles" aria-hidden="true">
                    {Array.from({ length: 14 }, (_, index) => (
                      <i key={index} />
                    ))}
                  </span>
                  <div className="fishing-activity-card-content">
                    <span className="fishing-activity-eyebrow">
                      PLAY CATCH
                    </span>

                    <strong>
                      FISHING
                    </strong>

                    <small>
                      Cast your line
                    </small>
                  </div>

                  <span className="fishing-activity-status">
                    READY
                  </span>
                </button>
              </div>

              {/* VANGUARD */}

              <div className="director-operation-columns"><section className="activities-section" id="director-vanguard">
                <div className="activities-section-heading director-playlist-heading"><h2>Vanguard Operations</h2><p className="activities-heading-timer" aria-label="Vanguard rotation countdown"><AnimatedClock/>{rotationTimer(data.rotation.solo_ops)}</p></div>

                <div className="activities-grid activities-grid-three">
                  <ActivityCard
                    label="SOLO OPS" mobileLabel="Solo"
                    activity={data.rotation.solo_ops.activity}
                    backgroundImage={getVanguardBanner(data.rotation.solo_ops.activity)}
                    icon={getPinnacleImage("strike.png")}
                    disabled={soloOpsCooldownRemaining > 0}
                    status={soloOpsCooldownRemaining > 0 ? `◷ ${formatRotationTime(soloOpsCooldownRemaining)}` : "READY"}
                    onClick={() => openEndgameActivity(data.rotation.solo_ops.activity)}
                  />
                  <ActivityCard
                    label="FIRETEAM OPS" mobileLabel="Fireteam"
                    activity={data.rotation.fireteam_ops.activity}
                    backgroundImage={getVanguardBanner(data.rotation.fireteam_ops.activity)}
                    icon={getPinnacleImage("nightfall.png")}
                    disabled={fireteamOpsCooldownRemaining > 0}
                    status={fireteamOpsCooldownRemaining > 0 ? `◷ ${formatRotationTime(fireteamOpsCooldownRemaining)}` : "READY"}
                    onClick={() => openEndgameActivity(data.rotation.fireteam_ops.activity)}
                  />
                  <ActivityCard
                    label="ARENA OPS" mobileLabel="Arena"
                    activity={data.rotation.arena_ops.activity}
                    backgroundImage={getVanguardBanner(data.rotation.arena_ops.activity)}
                    icon={getPinnacleImage("grandmaster.png")}
                    disabled={arenaOpsCooldownRemaining > 0}
                    status={arenaOpsCooldownRemaining > 0 ? `◷ ${formatRotationTime(arenaOpsCooldownRemaining)}` : `READY · LVL ${data.player.vanguard.arena_ops.minLevel}+`}
                    onClick={() => openEndgameActivity(data.rotation.arena_ops.activity)}
                  />
                </div>
              </section>


              {/* SPECIAL ACTIVITIES */}

              <section className="activities-section" id="director-pinnacle">
                <div className="activities-section-heading director-playlist-heading"><h2>Pinnacle Operations</h2><p className="activities-heading-timer"><AnimatedClock/>{rotationTimer(data.rotation.infiltration)}</p></div>

                <div className="activities-grid activities-grid-three">
                  <ActivityCard
                    label="INFILTRATE" mobileLabel="Infil" rewardType="infiltration"
                    activity={
                      data.rotation
                        .infiltration
                        .activity
                    }
                    backgroundImage={
                      getGeneralActivityBanner(
                        data.rotation
                          .infiltration
                          .activity,
                      )
                    }
                    disabled={
                      infiltrationCooldownRemaining >
                      0
                    }
                    status={
                      infiltrationCooldownRemaining >
                      0
                        ? `COOLDOWN ${formatCooldownTime(
                            infiltrationCooldownRemaining,
                          )}`
                        : "READY"
                    }
                    onClick={() =>
                      openInfiltrationActivity(
                        data.rotation
                          .infiltration
                          .activity,
                      )
                    }
                  />

                  <ActivityCard
                    label="SHOWDOWN" mobileLabel="Showdown" rewardType="showdown"
                    activity={
                      data.rotation
                        .showdown
                        .activity
                    }
                    backgroundImage={
                      getGeneralActivityBanner(
                        data.rotation
                          .showdown
                          .activity,
                      )
                    }
                    disabled={
                      showdownCooldownRemaining >
                      0
                    }
                    status={
                      showdownCooldownRemaining >
                      0
                        ? `COOLDOWN ${formatCooldownTime(
                            showdownCooldownRemaining,
                          )}`
                        : "READY"
                    }
                    onClick={() =>
                      openShowdownActivity(
                        data.rotation
                          .showdown
                          .activity,
                      )
                    }
                  />

                  <ActivityCard
                    label="CRAWL" mobileLabel="Crawl" rewardType="crawl"
                    activity={
                      data.rotation
                        .crawl
                        .activity
                    }
                    backgroundImage={
                      getGeneralActivityBanner(
                        data.rotation
                          .crawl
                          .activity,
                      )
                    }
                    disabled={
                      crawlCooldownRemaining >
                      0
                    }
                    status={
                      crawlCooldownRemaining >
                      0
                        ? `COOLDOWN ${formatCooldownTime(
                            crawlCooldownRemaining,
                          )}`
                        : "READY"
                    }
                    onClick={() =>
                      openCrawlActivity(
                        data.rotation
                          .crawl
                          .activity,
                      )
                    }
                  />
                </div>
              </section>


              </div>
              {/* DESTINATION DUNGEON / RAID */}
              {data.endgameDirectory ? (
                <section id="director-featured-endgame" className="activities-section activities-endgame-directory">
                  {(["raids", "dungeons"] as const).map(kind => (
                    <div key={kind} id={`director-featured-${kind}`} className="activities-endgame-group">
                    <div className="activities-section-heading"><h2>{kind === "raids" ? "Raids" : "Dungeons"}</h2><p className="activities-heading-timer"><AnimatedClock />{formatRotationTime(Math.max(0, (data.featuredEndgame?.remainingSeconds ?? 0) - clock))}</p></div>
                    <div className="activities-grid activities-grid-three">
                      {data.featuredEndgame?.[kind].map((activity,index) => <ActivityCard key={activity.id} mobileLabel={endgameSlots.some(a=>a?.id===activity.id)?"In slot":`Featured ${index+1}`} label={endgameSlots.some(a=>a?.id===activity.id)?"IN SLOT":"FEATURED · 2× MATERIALS"} disabled={endgameSlots.some(a=>a?.id===activity.id)||endgameSlots.filter(a=>a?.type===activity.type).length>=2} activity={activity} featured backgroundImage={getActivityBanner(activity)} onClick={() => openEndgameActivity(activity)} />)}
                    </div>

                    </div>
                  ))}

                </section>
              ) : (

              <section className="activities-section activities-destination-section">
                <div className="activities-section-heading">
                  <div>
                    <span>
                      ENDGAME ACTIVITIES
                    </span>

                    <h2>
                      {
                        data.player
                          .destination
                      }
                    </h2>
                  </div>
                </div>

                <div className="activities-grid activities-grid-two">
                  <ActivityCard
                    label="DUNGEON"
                    progress={timedProgress[String(data.current.dungeon?.id ?? "")]}
                    activity={
                      data.current
                        .dungeon
                    }
                    unavailableText={
                      `No Dungeon on ${data.player.destination}`
                    }
                    backgroundImage={
                      getActivityBanner(
                        data.current
                          .dungeon,
                      )
                    }
                    disabled={
                      dungeonCooldownRemaining >
                      0
                    }
                    status={
                      dungeonCooldownRemaining >
                      0
                        ? `COOLDOWN ${formatCooldownTime(
                            dungeonCooldownRemaining,
                          )}`
                        : data.current
                              .dungeon
                          ? "READY"
                          : undefined
                    }
                    onClick={() =>
                      openEndgameActivity(
                        data.current
                          .dungeon,
                      )
                    }
                  />

                  <ActivityCard
                    label="RAID"
                    progress={timedProgress[String(data.current.raid?.id ?? "")]}
                    activity={
                      data.current
                        .raid
                    }
                    unavailableText={
                      `No Raid on ${data.player.destination}`
                    }
                    backgroundImage={
                      getActivityBanner(
                        data.current
                          .raid,
                      )
                    }
                    disabled={
                      raidCooldownRemaining >
                      0
                    }
                    status={
                      raidCooldownRemaining >
                      0
                        ? `COOLDOWN ${formatCooldownTime(
                            raidCooldownRemaining,
                          )}`
                        : data.current
                              .raid
                          ? "READY"
                          : undefined
                    }
                    onClick={() =>
                      openEndgameActivity(
                        data.current
                          .raid,
                      )
                    }
                  />
                </div>
              </section>

              )}
              {error && (
                <div className="activities-inline-error">
                  {error}
                </div>
              )}
            </div>

            <aside className="activities-sidebar" aria-label="Director sidebar">
              <section className="global-activity-feed" aria-label="Global announcements">
              <div className="global-activity-feed-inner">
                <div className="global-activity-feed-heading">
                  <span>
                    LIVE ANNOUNCEMENTS
                  </span>

                  <h2>
                    Global Announcements
                  </h2>
                </div>

                {visibleGlobalActivityEvents
                  .length >
                0 ? (
                  <div className="global-activity-feed-events">
                    {visibleGlobalActivityEvents.map(
                      (
                        event,
                      ) => (
                        <article
                          className={`global-activity-event${event.activityType === "exotic_achievement" ? " global-activity-event-exotic" : event.activityType === "legendary_achievement" ? " global-activity-event-legendary" : event.activityType === "masterwork" ? " global-activity-event-achievement" : event.weapon ? " global-activity-event-drop" : ""}${cacheKindFromFeedType(event.activityType)?" global-cache-"+cacheKindFromFeedType(event.activityType):""}${event.origin==="destiny2"?" global-destiny2-drop":""}`}
                          key={
                            event.id
                          }
                        >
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

                            <span className="global-activity-event-time">
                              {formatFeedTime(
                                event.createdAt,
                                feedClock,
                              )}
                            </span>
                          </div>

                          <span className="global-activity-event-activity">
                            {event.activityType === "masterwork" ? "✦ ACHIEVEMENT ✦" : event.activityType === "legendary_achievement" ? "✦ LEGENDARY ACHIEVEMENT ✦" : event.activityType === "exotic_achievement" ? "✦ EXOTIC ACHIEVEMENT ✦" : event.activity}
                          </span>

                          <span
                            className={[
                              "global-activity-event-result",

                              event.result
                                .toLowerCase(),
                            ].join(
                              " ",
                            )}
                          >
                            {event.activityType === "masterwork" ? (event.drops.length > 1 ? `✦ ${event.drops.length} WEAPONS MASTERWORKED ✦` : "✦ FULLY MASTERWORKED ✦") : event.activityType === "legendary_achievement" ? `SOURCE COMPLETED · ${event.activity}` : event.activityType === "exotic_achievement" ? `CATEGORY COMPLETED · ${event.activity}` : event.result}
                          </span>

                          {event.weapon && <div className="global-activity-event-weapon global-drop-icons">{event.drops.map((weapon, index) => <FeedWeaponIcon key={index} name={weapon.name} adept={weapon.adept} image={getWeaponImage(weapon.name)} />)}</div>}
                        
              </>)}
</article>
                      ),
                    )}
                  </div>
                ) : (
                  <div className="global-activity-feed-empty">
                    <span
                      className="global-activity-feed-pulse"
                      aria-hidden="true"
                    />

                    <strong>
                      {globalFeedLoading
                        ? "CONNECTING TO FEED"
                        : "WAITING FOR WEAPON DROPS"}
                    </strong>

                    <p>
                      Weapon drops from all
                      players will appear
                      here.
                    </p>
                  </div>
                )}
              </div>
              </section>
            </aside>
          </div>
          {data.pinnacleCaches&&<TrackerHealthNotice className="director-tracker-warning"/>}
          <div className="activities-levelup-scroll-space" aria-hidden="true" />
        </div>
      </main>

      {encounterDrops.map(drop => (
        <ActivityLootOverlay
          key={`encounter-${drop.id}`}
          loot={drop.loot}
          before={null}
          durationMs={9500}
          onDone={() => setEncounterDrops(current => current.filter(item => item.id !== drop.id))}
        />
      ))}

      {lootDrop && (
        <ActivityLootOverlay
          key={lootDrop.id}
          loot={lootDrop.loot}
          before={lootDrop.before}
          onDone={() => setLootDrop(current=>current?.id===lootDrop.id?null:current)}
        />
      )}

      {!data.featuredEndgame && timedActivities.map(activity => (
        <EndgameProgressBar
          key={activity.id}
          activity={activity}
          onProgress={progress => setTimedProgress(current => {
            const previous = current[String(activity.id)];
            if (previous && previous.remaining === progress.remaining && previous.checkpoints === progress.checkpoints) return current;
            return {...current, [String(activity.id)]: progress};
          })}
          onFinished={loot => {
            setTimedActivities(current => current.filter(item => item.id !== activity.id));
            setTimedProgress(current => { const next = {...current}; delete next[String(activity.id)]; return next; });
            try {
              const saved = JSON.parse(localStorage.getItem(timedStorageKey) || "[]") as Array<{id:string; expires:number}>;
              localStorage.setItem(timedStorageKey, JSON.stringify(saved.filter(entry => entry.id !== String(activity.id))));
            } catch { /* optional persistence */ }
            if (loot) setLootDrop({id: ++lootDropCounter.current, loot:{...loot,source:activity.name}, before: beforeLevelRef.current});
            void loadActivities();
            void loadGlobalActivityFeed();
          }}
        />
      ))}
      {selectedEndgameActivity && (data.featuredEndgame || !["raid", "dungeon"].includes(selectedEndgameActivity.type)) && (
        <ActivityRunModal
          key={selectedEndgameActivity.id}
          onEndgameStarted={(startedAt)=>setData(previous=>previous?{...previous,activeEndgame:{id:selectedEndgameActivity.id,startedAt}}:previous)}
          betaEndgame={!!data.featuredEndgame}
          featured={!!data.featuredEndgame?.[selectedEndgameActivity.type==="raid"?"raids":"dungeons"].some(a=>a.id===selectedEndgameActivity.id)}
          activity={
            selectedEndgameActivity
          }
          backgroundImage={
            ["solo_ops","fireteam_ops","arena_ops"].includes(selectedEndgameActivity.type)
              ? getVanguardBanner(selectedEndgameActivity)
              : selectedEndgameActivity
              .weapon_source ===
              "cos" ||
            selectedEndgameActivity
              .weapon_source ===
              "sos" ||
            selectedEndgameActivity
              .weapon_source ===
              "eow"
              ? getDailyShowdownBanner(
                  selectedEndgameActivity,
                )
              : ["coil", "contest", "nether"].includes(
                    selectedEndgameActivity
                      .weapon_source
                      ?.trim()
                      .toLowerCase() ?? "",
                  )
                ? getGeneralActivityBanner(
                    selectedEndgameActivity,
                  )
              : selectedEndgameActivity
                    .reward_table ===
                  "pinnacle"
                ? getGeneralActivityBanner(
                    selectedEndgameActivity,
                  )
                : getActivityBanner(
                    selectedEndgameActivity,
                  )
          }
          onClose={() =>
            setSelectedEndgameActivity(
              null,
            )
          }
          onEncounterLoot={(materials) => {
            const id = ++lootDropCounter.current;
            setEncounterDrops(current => [...current, { id, loot: { weapons: [], materials, xp: 0, source:selectedEndgameActivity.name } }]);
          }}
          onFinished={(loot) => {
            if(["raid","dungeon"].includes(selectedEndgameActivity.type))setData(previous=>previous?{...previous,activeEndgame:null}:previous);
            setLootDrop({ id: ++lootDropCounter.current, loot:{...loot,source:selectedEndgameActivity.name}, before: beforeLevelRef.current });
            void loadActivities();
            void loadGlobalActivityFeed();
          }}
        />
      )}
      {directoryKind && data.endgameDirectory && (
        <dialog ref={directoryRef} className="director-directory-dialog" onClose={() => {directorySlot.current=null;setDirectoryKind(null);}} onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
          <div className="director-directory-header"><h2>{directoryKind === "raids" ? "All Raids" : "All Dungeons"}</h2><button type="button" onClick={() => directoryRef.current?.close()} aria-label="Close directory">✕</button></div>
          <div className="director-directory-grid">
            {[...data.endgameDirectory[directoryKind]].sort((a,b) => Number(!!data.featuredEndgame?.[directoryKind].some(f => f.id === b.id)) - Number(!!data.featuredEndgame?.[directoryKind].some(f => f.id === a.id))).map(activity => {
              const featured = data.featuredEndgame?.[directoryKind].some(f => f.id === activity.id);
              return <ActivityCard key={activity.id} disabled={endgameSlots.some(a=>a?.id===activity.id)||endgameSlots.filter(a=>a?.type===activity.type).length>=2} label={endgameSlots.some(a=>a?.id===activity.id)?"IN SLOT":featured ? "FEATURED · 2× MATERIALS" : directoryKind === "raids" ? "RAID" : "DUNGEON"} activity={activity} featured={featured} backgroundImage={getActivityBanner(activity)} onClick={() => { const slot=directorySlot.current;directorySlot.current=null;directoryRef.current?.close();setDirectoryKind(null);openEndgameActivity(activity,slot??undefined); }} />;
            })}
          </div>
        </dialog>
      )}
      {profileViewer&&<PlayerProfileViewer initialPlayerId={profileViewer.playerId} onClose={()=>setProfileViewer(null)}/>}
    </div>
  );
}
