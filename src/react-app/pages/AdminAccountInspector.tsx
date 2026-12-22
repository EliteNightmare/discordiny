import {useEffect,useState,type FormEvent} from "react";
import type {InspectorAccount,InspectorAccounts,InspectorActivities,InspectorEnvironment,InspectorUser,InspectorWeapons} from "../../shared/admin-account-inspector";
import {getMaterialIcon,getUiIcon} from "../lib/uiIcons";
import {findWeaponIcon,getWeaponImage,fallbackWeaponIconOnError} from "../lib/weaponIcons";
import {VAULT_CATEGORIES} from "../../shared/vault-categories";
import "./AdminAccountInspector.css";

const format=(n:number)=>Number(n||0).toLocaleString();
const displayName=(user:InspectorUser)=>user.global_name||user.username;
const scopeLabel=(environment:InspectorEnvironment)=>environment==="beta"?"Beta":"Main";
const sources=new Map(VAULT_CATEGORIES.flatMap(category=>(category.activities??[]).map(activity=>[activity.weaponSource,activity.name] as const)));
const sourceName=(source:string|null)=>source?(sources.get(source)||source):"Unknown source";
const armorNames:Record<string,string>={graspofavarice:"Grasp of Avarice",warlordsruin:"Warlord's Ruin",scourgeofthepast:"Scourge of the Past",dreamingcity:"Dreaming City",shatteredthrone:"Shattered Throne",lastwish:"Last Wish",pitofheresy:"Pit of Heresy",gardenofsalvation:"Garden of Salvation",vespershost:"Vesper's Host",deepstonecrypt:"Deep Stone Crypt",throneworld:"Throne World",sundereddoctrine:"Sundered Doctrine",vowofthedisciple:"Vow of the Disciple",ghostsofthedeep:"Ghosts of the Deep",rootofnightmares:"Root of Nightmares",paleheart:"Pale Heart",salvationsedge:"Salvation's Edge",edz:"EDZ"};
const armorName=(value:string)=>!value||value==="placeholder"?"Not unlocked":armorNames[value.toLowerCase()]??value.replace(/^./,letter=>letter.toUpperCase());
const betaAccessLabel={owner:"Owner",invited:"Invited",none:"No active invitation",unknown:"Unknown"};
function avatar(user:InspectorUser){
  return user.avatar&&/^\d{15,22}$/.test(user.discord_id)&&/^(?:a_)?[a-f0-9]+$/i.test(user.avatar)
    ?`https://cdn.discordapp.com/avatars/${user.discord_id}/${user.avatar}.png?size=64`:null;
}
function Avatar({user}:{user:InspectorUser}){
  const url=avatar(user);
  return <span className="account-inspector-avatar">{url?<img src={url} alt="" loading="lazy"/>:<span aria-hidden="true">{displayName(user).slice(0,1).toUpperCase()}</span>}</span>;
}
async function request<T>(base:string,path:string,environment:InspectorEnvironment,params:Record<string,string>,signal:AbortSignal){
  const query=new URLSearchParams({environment,...params});
  const response=await fetch(base+path+"?"+query,{credentials:"include",cache:"no-store",signal});
  const value=await response.json().catch(()=>({}));
  if(!response.ok)throw Error(value.error??`Request failed (${response.status})`);
  if(value.environment!==environment)throw Error("Account environment mismatch");
  return value as T;
}
function BalanceList({items,empty}:{items:{name:string;amount:number}[];empty:string}){
  return items.length?<div className="account-inspector-balances">{items.map(item=><div key={item.name} title={item.name}>{getMaterialIcon(item.name)&&<img src={getMaterialIcon(item.name)} alt=""/>}<span>{item.name}</span><b>{format(item.amount)}</b></div>)}</div>:<p className="account-inspector-empty">{empty}</p>;
}
function Metric({name,value,icon,detail}:{name:string;value:string;icon:string;detail?:string}){
  return <div className="account-inspector-metric"><img src={icon} alt=""/><div><span>{name}</span><strong>{value}</strong>{detail&&<small>{detail}</small>}</div></div>;
}
function Overview({account}:{account:InspectorAccount}){
  return <>
    {!account.profile&&<p className="account-inspector-notice">This user has no saved gameplay profile yet.</p>}
    <div className="account-inspector-metrics">
      <Metric name="Guardian level" value={format(account.level.level)} icon={getUiIcon("progression/level.png")} detail={format(account.level.totalXp)+" total XP"}/>
      <Metric name="Power" value={format(account.power.total)} icon={getUiIcon("progression/power.png")}/>
      <Metric name="Weapon collection" value={format(account.weapons.owned)+" / "+format(account.weapons.total)} icon={getUiIcon("general/weapon.png")} detail={format(account.weapons.masterworked)+" fully masterworked"}/>
    </div>
    <div className="account-inspector-xp"><span>Level progress</span><strong>{format(account.level.currentXp)} / {format(account.level.nextXp)} XP</strong><progress max={Math.max(1,account.level.nextXp)} value={account.level.currentXp} aria-label="Guardian level progress"/></div>
    <div className="account-inspector-power">{([["Weapons",account.power.weapons,"general/weapon.png"],["Armor",account.power.armor,"general/armor.png"],["Artifacts",account.power.artifacts,"general/artifact.png"],["Level",account.power.level,"progression/level.png"]] as const).map(([name,value,icon])=><div key={name}><img src={getUiIcon(icon)} alt=""/><span>{name}</span><b>{format(value)}</b></div>)}</div>
    <div className="account-inspector-overview-grid">
      <section><h3>Currencies</h3><BalanceList items={account.currencies.map(c=>({name:c.currency_name,amount:c.amount}))} empty="No recorded currencies."/></section>
      <section><h3>Upgrade materials</h3><BalanceList items={account.materials.map(c=>({name:c.material_name,amount:c.amount}))} empty="No recorded materials."/></section>
      <section><h3>Saved Armor</h3>{account.armor?<div className="account-inspector-balances">{Object.entries(account.armor).map(([slot,value])=><div key={slot}><img src={getUiIcon("general/armor.png")} alt=""/><span className="account-inspector-slot">{slot}</span><b>{armorName(value)}</b></div>)}</div>:<p className="account-inspector-empty">No saved armor.</p>}<small className="account-inspector-note">Browser-only Armory concept progress is not stored on the account.</small></section>
      <section><h3>Artifacts ({account.artifacts.length})</h3>{account.artifacts.length?<div className="account-inspector-balances">{account.artifacts.map(artifact=><div key={artifact.artifact_name}><img src={getUiIcon("general/artifact.png")} alt=""/><span>{artifact.artifact_name}</span><b>Lv. {artifact.level}</b></div>)}</div>:<p className="account-inspector-empty">No artifacts collected.</p>}</section>
    </div>
  </>;
}

function VaultView({base,environment,id,maxMasterwork}:{base:string;environment:InspectorEnvironment;id:number;maxMasterwork:number}){
  const [draft,setDraft]=useState(""),[query,setQuery]=useState(""),[pages,setPages]=useState<string[]>([]),[result,setResult]=useState<InspectorWeapons|null>(null),[error,setError]=useState("");
  useEffect(()=>{
    const controller=new AbortController();setResult(null);setError("");
    request<InspectorWeapons>(base,`/${id}/weapons`,environment,{q:query,...(pages.length?{after:pages[pages.length-1]}:{})},controller.signal).then(data=>{
      if(!controller.signal.aborted&&data.userId===id)setResult(data);
    }).catch(err=>{if(!controller.signal.aborted)setError(err.message);});
    return()=>controller.abort();
  },[base,environment,id,query,pages]);
  function search(event:FormEvent){event.preventDefault();setPages([]);setQuery(draft.trim());}
  return <section className="account-inspector-vault">
    <form className="account-inspector-search" onSubmit={search}><input aria-label="Search owned weapons" placeholder="Search weapon or source…" value={draft} onChange={event=>setDraft(event.target.value)} maxLength={100}/><button type="submit">Search</button></form>
    {error?<p role="alert">{error}</p>:!result?<p role="status">Loading owned weapons…</p>:<>
      <div className="account-inspector-weapon-grid">{result.weapons.map(weapon=>{
        const src=(weapon.source?findWeaponIcon(weapon.source,weapon.weapon_name):null)??getWeaponImage(weapon.weapon_name);
        return <article className={`account-inspector-weapon${weapon.rarity?.toLowerCase()==="adept"?" adept":""}`} key={weapon.weapon_name}>{src?<img src={src} alt="" loading="lazy" onError={fallbackWeaponIconOnError}/>:<img src={getUiIcon("general/weapon.png")} alt=""/>}<div><strong>{weapon.weapon_name}</strong><small>{sourceName(weapon.source)}</small><span>Masterwork {weapon.masterwork} / {maxMasterwork}</span></div></article>;
      })}</div>
      {!result.weapons.length&&<p className="account-inspector-empty">No matching owned weapons.</p>}
      <div className="account-inspector-pagination"><button type="button" disabled={!pages.length} onClick={()=>setPages(old=>old.slice(0,-1))}>Previous</button><span>Page {pages.length+1}</span><button type="button" disabled={!result.nextAfter} onClick={()=>setPages(old=>[...old,result.nextAfter!])}>Next</button></div>
    </>}
  </section>;
}
function ActivityView({base,environment,id}:{base:string;environment:InspectorEnvironment;id:number}){
  const [result,setResult]=useState<InspectorActivities|null>(null),[error,setError]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    request<InspectorActivities>(base,`/${id}/activity`,environment,{},controller.signal).then(data=>{if(!controller.signal.aborted&&data.userId===id)setResult(data);}).catch(err=>{if(!controller.signal.aborted)setError(err.message);});
    return()=>controller.abort();
  },[base,environment,id]);
  return <section className="account-inspector-history"><h3>Recent recorded activity and loot</h3>{error?<p role="alert">{error}</p>:!result?<p role="status">Loading activity history…</p>:result.activities.length?result.activities.map(row=><article key={row.id}><div><strong>{row.activity_name}</strong><small>{row.activity_type.replace(/_/g," ")} · {row.created_at} UTC</small></div><div><b>{row.result}</b>{row.weapon_name&&<small>{row.weapon_name}</small>}</div></article>):<p className="account-inspector-empty">No recorded activity.</p>}</section>;
}
function AccountDetails({base,environment,id,refreshKey,onRefresh}:{base:string;environment:InspectorEnvironment;id:number;refreshKey:number;onRefresh:()=>void}){
  const [account,setAccount]=useState<InspectorAccount|null>(null),[error,setError]=useState(""),[tab,setTab]=useState<"overview"|"vault"|"activity">("overview");
  useEffect(()=>{
    const controller=new AbortController();setAccount(null);setError("");
    request<InspectorAccount>(base,`/${id}`,environment,{},controller.signal).then(data=>{if(!controller.signal.aborted&&data.user.id===id)setAccount(data);}).catch(err=>{if(!controller.signal.aborted)setError(err.message);});
    return()=>controller.abort();
  },[base,environment,id,refreshKey]);
  if(error)return <section className="account-inspector-details"><p role="alert">{error}</p><button type="button" onClick={onRefresh}>Retry</button></section>;
  if(!account)return <section className="account-inspector-details"><p role="status">Loading account…</p></section>;
  return <section className="account-inspector-details">
    <header className="account-inspector-profile-head"><Avatar user={account.user}/><div><h2>{displayName(account.user)}</h2><p>@{account.user.username} · {scopeLabel(environment)} account #{account.user.id}</p><small>Discord ID: {account.user.discord_id} · Beta access: {betaAccessLabel[account.betaAccess]}{account.profile?.zone?` · ${account.profile.zone}`:""}</small></div><button type="button" onClick={onRefresh}>Refresh</button></header>
    <nav className="account-inspector-detail-tabs" aria-label="Account sections">{([["overview","Profile & resources"],["vault",`Vault (${account.weapons.owned})`],["activity","Recent activity"]] as const).map(([key,label])=><button type="button" key={key} aria-pressed={tab===key} onClick={()=>setTab(key)}>{label}</button>)}</nav>
    {tab==="overview"?<Overview account={account}/>:tab==="vault"?<VaultView base={base} environment={environment} id={id} maxMasterwork={account.weapons.maxMasterwork}/>:<ActivityView base={base} environment={environment} id={id}/>}
  </section>;
}

export default function AdminAccountInspector({betaHost,initialQuery=""}:{betaHost:boolean;initialQuery?:string}){
  const base=(betaHost?"/api/beta/admin":"/api/admin")+"/account-inspector/accounts";
  const [environment,setEnvironment]=useState<InspectorEnvironment>(betaHost?"beta":"main");
  const [draft,setDraft]=useState(initialQuery),[query,setQuery]=useState(initialQuery),[pages,setPages]=useState<number[]>([]);
  const [results,setResults]=useState<InspectorAccounts|null>(null),[selected,setSelected]=useState<number|null>(null),[error,setError]=useState(""),[refreshKey,setRefreshKey]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();setResults(null);setError("");
    request<InspectorAccounts>(base,"",environment,{q:query,...(pages.length?{before:String(pages[pages.length-1])}:{})},controller.signal).then(data=>{
      if(controller.signal.aborted)return;
      setResults(data);
      // A member's Inspect shortcut uses their exact Discord ID.
      if(initialQuery&&query===initialQuery&&data.accounts.length===1)setSelected(data.accounts[0].id);
    }).catch(err=>{if(!controller.signal.aborted)setError(err.message);});
    return()=>controller.abort();
  },[base,environment,query,pages,initialQuery]);
  function search(event:FormEvent){event.preventDefault();setSelected(null);setPages([]);setQuery(draft.trim());}
  function switchEnvironment(value:InspectorEnvironment){if(value===environment)return;setSelected(null);setResults(null);setPages([]);setEnvironment(value);}
  return <section className="dc-admin-panel account-inspector">
    <header className="account-inspector-title"><div><h2>Account Inspector</h2><p>Read-only access to saved player data. Select an environment and account.</p></div><span>READ ONLY</span></header>
    <div className="account-inspector-controls"><div className="account-inspector-environments" aria-label="Account environment">{(["main","beta"] as const).filter(scope=>betaHost||scope==="main").map(scope=><button key={scope} type="button" aria-pressed={environment===scope} onClick={()=>switchEnvironment(scope)}>{scopeLabel(scope)}</button>)}</div><form className="account-inspector-search" onSubmit={search}><input aria-label="Search accounts" placeholder="Name, Discord ID or account ID…" value={draft} onChange={event=>setDraft(event.target.value)} maxLength={100}/><button type="submit">Search</button></form></div>
    <div className="account-inspector-layout">
      <aside className="account-inspector-list" aria-label={scopeLabel(environment)+" accounts"}>
        <h3>{scopeLabel(environment)} accounts</h3>
        {error?<p role="alert">{error}</p>:!results?<p role="status">Loading accounts…</p>:<>
          {results.accounts.map(user=><button type="button" className="account-inspector-user" key={user.id} aria-pressed={selected===user.id} onClick={()=>setSelected(user.id)}><Avatar user={user}/><span><strong>{displayName(user)}</strong><small>@{user.username} · #{user.id}</small></span><i aria-hidden="true">›</i></button>)}
          {!results.accounts.length&&<p className="account-inspector-empty">No matching {scopeLabel(environment)} accounts.</p>}
          <div className="account-inspector-pagination"><button type="button" disabled={!pages.length} onClick={()=>setPages(old=>old.slice(0,-1))}>‹ Prev</button><span>{pages.length+1}</span><button type="button" disabled={results.nextBefore===null} onClick={()=>setPages(old=>[...old,results.nextBefore!])}>Next ›</button></div>
        </>}
      </aside>
      {selected===null?<div className="account-inspector-details account-inspector-placeholder"><img src={getUiIcon("progression/level.png")} alt=""/><p>Select an account to see its profile.</p></div>:<AccountDetails key={environment+":"+selected} base={base} environment={environment} id={selected} refreshKey={refreshKey} onRefresh={()=>setRefreshKey(n=>n+1)}/>}
    </div>
  </section>;
}
