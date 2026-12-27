import { useEffect, useState } from "react";
import "./Account.css";
import TopBar from "../components/TopBar";
import background from "../assets/background.jpg";
import discordIcon from "../assets/discord_icon.png";
import { PREVIEW_CLOSED, PREVIEW_REGULAR, isPreviewEnabled, setPreviewEnabled } from "../components/betaPreview";

type User = {
  id: number;
  discord_id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
};

type BungieAccount = {
  membership_id: string;
  membership_type: number;
  bungie_name: string;
};

export default function Account() {
  const [user, setUser] = useState<User | null>(null);

  const [betaCode, setBetaCode] = useState("");
  const [betaMessage, setBetaMessage] = useState("");
  const [betaStatus, setBetaStatus] = useState<{ active: boolean; hasAccess: boolean; isAdmin: boolean } | null>(null);
  const [betaBusy, setBetaBusy] = useState(false);
  const betaHost = window.location.hostname.startsWith("beta.");
  const [regularPreview, setRegularPreview] = useState(() => isPreviewEnabled(PREVIEW_REGULAR));
  useEffect(() => {
    fetch("/api/beta/status", { credentials: "include" })
      .then(r => r.ok ? r.json() : null)
      .then(setBetaStatus)
      .catch(() => {});
  }, []);
  async function betaAction(path: string, body: object) {
    setBetaBusy(true);
    setBetaMessage("");
    try {
      const response = await fetch(path, { method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Request failed");
      if (path.endsWith("/redeem")) {
        setBetaCode("");
        setBetaMessage("Beta access activated. You can now enter the beta.");
        setBetaStatus(previous => previous ? { ...previous, hasAccess: true } : previous);
      }
      const status = await fetch("/api/beta/status", { credentials: "include" });
      if (status.ok) setBetaStatus(await status.json());
    } catch (error) {
      setBetaMessage(error instanceof Error ? error.message : "Request failed");
    } finally { setBetaBusy(false); }
  }



  const [bungieAccount, setBungieAccount] =
    useState<BungieAccount | null>(null);

  const [loading, setLoading] =
    useState(true);

  const [bungieLoading, setBungieLoading] =
    useState(true);

  const [unlinking, setUnlinking] =
    useState(false);

  const [bungieError, setBungieError] =
    useState<string | null>(null);

  useEffect(() => {
    async function loadAccount() {
      try {
        const [userResponse, bungieResponse] =
          await Promise.all([
            fetch("/api/auth/me", {
              credentials: "include",
            }),

            fetch("/api/bungie/me", {
              credentials: "include",
            }),
          ]);

        if (!userResponse.ok) {
          window.location.href = "/";
          return;
        }

        const userData =
          await userResponse.json();

        if (!userData.authenticated) {
          window.location.href = "/";
          return;
        }

        setUser(userData.user);

        if (bungieResponse.ok) {
          const bungieData =
            await bungieResponse.json();

          if (bungieData.linked) {
            setBungieAccount(
              bungieData.account
            );
          } else {
            setBungieAccount(null);
          }
        }
      } catch (error) {
        console.error(
          "Failed to load account:",
          error
        );

        window.location.href = "/";
      } finally {
        setLoading(false);
        setBungieLoading(false);
      }
    }

    /*
     * Check whether Bungie OAuth redirected
     * back with a linking error.
     */
    const params =
      new URLSearchParams(
        window.location.search
      );

    if (
      params.get("bungie_error") ===
      "already_linked"
    ) {
      setBungieError(
        "This Bungie account is already linked to another Discordiny account."
      );

      /*
       * Remove the error query parameter from
       * the URL after reading it.
       *
       * This prevents the same message from
       * appearing again after a page refresh.
       */
      window.history.replaceState(
        {},
        "",
        "/account"
      );
    }

    loadAccount();
  }, []);

  const [tracker,setTracker]=useState<{state?:{synced:number|null;characters:number;error:string|null};total:number;recent:{instance:string;mode:number;period:string;completed:number;outcome?:string|null;activity_name?:string|null}[]}|null>(null);
  const [trackerError,setTrackerError]=useState("");
  useEffect(()=>{if(!bungieAccount){setTracker(null);return;}let alive=true;let busy=false;const refresh=async()=>{if(busy)return;busy=true;try{const response=await fetch("/api/bungie/tracker",{credentials:"include"});if(!response.ok)throw Error("Tracker unavailable");const data=await response.json();if(alive){setTracker(data.linked?data:null);setTrackerError("");}}catch{if(alive)setTrackerError("Tracker unavailable. Retrying in one minute.");}finally{busy=false;}};void refresh();const timer=window.setInterval(refresh,60000);return()=>{alive=false;clearInterval(timer);};},[bungieAccount]);
  if (loading) {
    return (
      <>
        <TopBar />

        <main
          className="account-page"
          style={{
            backgroundImage: `url(${background})`,
          }}
        >
          <div className="account-loading">
            Loading account...
          </div>
        </main>
      </>
    );
  }

  if (!user) {
    return null;
  }

  const displayName =
    user.global_name || user.username;

  const avatarUrl = user.avatar
    ? `https://cdn.discordapp.com/avatars/${user.discord_id}/${user.avatar}.png?size=256`
    : discordIcon;

  function linkBungieAccount() {
    /*
     * Clear any previous error before starting
     * a new Bungie linking attempt.
     */
    setBungieError(null);

    window.location.href =
      "/api/bungie/link";
  }

  async function unlinkBungieAccount() {
    if (unlinking) {
      return;
    }

    const confirmed = window.confirm(
      "Are you sure you want to unlink your Bungie account?"
    );

    if (!confirmed) {
      return;
    }

    setUnlinking(true);
    setBungieError(null);

    try {
      const response = await fetch(
        "/api/bungie/unlink",
        {
          method: "POST",
          credentials: "include",
        }
      );

      if (!response.ok) {
        throw new Error(
          "Failed to unlink Bungie account"
        );
      }

      setBungieAccount(null);
    } catch (error) {
      console.error(
        "Failed to unlink Bungie account:",
        error
      );

      window.alert(
        "Failed to unlink Bungie account. Please try again."
      );
    } finally {
      setUnlinking(false);
    }
  }

  return (
    <>
      <TopBar />

      <main
        className="account-page"
        style={{
          backgroundImage: `url(${background})`,
        }}
      >
        <section className="account-card">
          <div className="account-header">
            <img
              className="account-avatar"
              src={avatarUrl}
              alt={`${displayName}'s Discord avatar`}
            />

            <div className="account-identity">
              <h1>{displayName}</h1>
              <p>Discord Account</p>
            </div>
          </div>

          <div className="account-divider" />

          {bungieError && (
            <div className="account-bungie-error">
              <strong>
                Bungie account already linked
              </strong>

              <span>
                {bungieError}
              </span>
            </div>
          )}

          <div className="account-information">
            <section className="account-connections" aria-label="Bungie account connection">
              <h2>ACCOUNT CONNECTIONS</h2>
              <div className="account-bungie-card">
                <div className="account-bungie-heading">
                  <div className="account-bungie-emblem" aria-hidden="true">✦</div>
                  <div className="account-bungie-identity">
                    <strong>{bungieAccount?.bungie_name || "Bungie.net"}</strong>
                    <span>Destiny 2 integration</span>
                  </div>
                  <span className={"account-connection-status"+(bungieAccount?" connected":"")} role="status">{bungieLoading?"Loading…":bungieAccount?"Connected":"Not connected"}</span>
                </div>
                <p>{bungieAccount?"Your Bungie account is linked to Discordiny.":"Connect your Guardian to Discordiny and prepare for Destiny 2 integration."}</p>
                <div className="account-bungie-benefits">
                  <small>LINKING BENEFITS · UPCOMING</small>
                  {["Character detection","Activity history synchronization","Major Armory evolutions","Verified Destiny 2 statistics","D2 → Discordiny Activity Rewards"].map(benefit=><div key={benefit}><span aria-hidden="true">✓</span>{benefit}</div>)}
                </div>
                {!betaHost&&!bungieLoading&&(bungieAccount?<button className="account-link-button account-bungie-disconnect" type="button" onClick={unlinkBungieAccount} disabled={unlinking}>{unlinking?"Disconnecting…":"Disconnect Bungie account"}</button>:<button className="account-link-button account-bungie-connect" type="button" onClick={linkBungieAccount}>CONNECT BUNGIE ACCOUNT</button>)}
                {betaHost&&<a href="https://discordiny.com/account">Manage Bungie linking on the main website</a>}
                <small className="account-bungie-security">Secure authentication through Bungie.net</small>
              </div>
              {bungieAccount&&<div className="account-bungie-card" style={{marginTop:12}}><h2>DESTINY 2 ACTIVITY TRACKER</h2><p>Tracker status refreshes every 60 seconds while this page is open.</p>{trackerError&&<p role="status">{trackerError}</p>}{tracker?<><div className="account-bungie-benefits"><div>Characters detected: {tracker.state?.characters??0}</div><div>Tracked activities: {tracker.total}</div><div>Last synchronized: {tracker.state?.synced?new Date(tracker.state.synced).toLocaleString():"Pending"}</div></div>{tracker.state?.error&&<p role="status">{tracker.state.error}</p>}<small>RECENT VERIFIED ACTIVITIES</small>{tracker.recent.map(a=><div className="account-information-item" key={a.instance}><div className="account-information-text"><strong>{a.activity_name||(({2:"Story",3:"Strike",4:"Raid",5:"Crucible",10:"Control",12:"Clash",15:"Crimson Doubles",19:"Iron Banner",25:"All Mayhem",31:"Supremacy",32:"Private Match",35:"Trials of the Nine",37:"Survival",38:"Countdown",39:"Trials Countdown",40:"Trials Survival",41:"Iron Banner Control",42:"Iron Banner Clash",43:"Iron Banner Supremacy",45:"Doubles",48:"Rumble",50:"PvP Competitive",51:"PvP Quickplay",52:"Clash Quickplay",53:"Clash Competitive",54:"Control Quickplay",55:"Control Competitive",56:"Breakthrough",59:"Showdown",60:"Lockdown",61:"Scorched",62:"Team Scorched",64:"Gambit Prime",65:"Elimination",66:"Momentum Control",6:"Patrol",7:"All PvE",46:"Scored Nightfall",63:"Gambit",82:"Dungeon",84:"Trials of Osiris",92:"Dares of Eternity"} as Record<number,string>)[a.mode]??"Activity mode "+a.mode)}</strong><span>{new Date(a.period).toLocaleString()}</span><a href={"https://www.bungie.net/en/PGCR/"+a.instance} target="_blank" rel="noreferrer">View PGCR</a></div><span style={{color:a.outcome==="Defeat"?"#ff9292":a.completed?"#8eddb0":"#aab5c5"}}>{a.outcome?a.outcome.toUpperCase():a.completed?"COMPLETED":"INCOMPLETE"}</span></div>)}</>:<p>Waiting for first synchronization…</p>}</div>}
            </section>

            <div className="account-information-item">
              <div className="account-information-text">
                <span>
                  Patreon Account
                </span>

                <strong>
                  Not linked
                </strong>
              </div>

              <button
                className="account-link-button"
                type="button"
              >
                Link
              </button>
            </div>
          </div>
          <div className="account-divider" />
          <div className="account-beta-access">
            <h2>Beta Access</h2>
            <p>{betaStatus?.isAdmin ? "Administrator access is enabled for your Discord account." : betaStatus?.hasAccess ? "Your Discord account has beta access." : "Enter a 15-digit invitation code to join the beta."}</p>
            {betaHost && <a className="account-link-button" href="https://discordiny.com/account" style={{ display: "inline-block", textDecoration: "none", marginBottom: 12 }}>Switch to Main Website</a>}
            {!betaHost && betaStatus?.active && (betaStatus?.isAdmin || betaStatus?.hasAccess) && <a className="account-link-button" href="https://beta.discordiny.com/api/auth/main-login" style={{ display: "inline-block", textDecoration: "none", marginBottom: 12 }}>Switch to Beta Website</a>}
            {betaHost && betaStatus?.isAdmin && <div style={{ marginTop: 14 }}><label style={{ display: "flex", gap: 10, alignItems: "center" }}><input type="checkbox" checked={regularPreview} onChange={e => { setRegularPreview(e.target.checked); setPreviewEnabled(PREVIEW_CLOSED, false); setPreviewEnabled(PREVIEW_REGULAR, e.target.checked); if (e.target.checked) window.location.href = "/"; }} /> Simulate non-admin account without an invitation</label><p style={{ opacity: .7 }}>This is a visual preview only. It does not alter your account permissions or beta status.</p></div>}
            {!betaStatus?.isAdmin && !betaStatus?.hasAccess && <form onSubmit={e => { e.preventDefault(); void betaAction("/api/beta/redeem", { code: betaCode }); }}>
              <input aria-label="15-digit beta code" inputMode="numeric" maxLength={15} pattern="[0-9]{15}" placeholder="15-digit beta code" value={betaCode} onChange={e => setBetaCode(e.target.value.replace(/\D/g, "").slice(0, 15))} />
              <button type="submit" disabled={betaBusy || betaCode.length !== 15}>Redeem code</button>
            </form>}
            {betaMessage && <p role="status">{betaMessage}</p>}
          </div>
        </section>
      </main>
    </>
  );
}
