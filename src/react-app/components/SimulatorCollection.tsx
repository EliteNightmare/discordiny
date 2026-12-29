import {useLayoutEffect,useMemo,useRef,useState} from "react";
import VaultProjection from "./VaultProjection";
import {findWeaponIcon} from "../lib/weaponIcons";
import {showActivityLoot} from "./ActivityLootOverlay";
import {getEndgameBanner} from "../lib/endgameBanners";
import {getCrawlBanner} from "../lib/crawlBanners";
import {getPinnacleBanner,getPinnacleImage} from "../lib/pinnacleBanners";
import {getDestinationBanner} from "../lib/destinationBanners";
import {simulatorDisplayWeapons,simulatorVariantSuffix,simulatorInspectionKey,SIMULATOR_MAX_MASTERWORK,type SimulatorWeapon,type SimulatorFavorite} from "../../shared/vault-simulator";

export default function SimulatorCollection({weapons,source,title,focusWeapon,focusRevision,favorites,onToggleFavorite,onAction,canEditLayout,uninspected,onInspect}:{weapons:SimulatorWeapon[];canEditLayout:boolean;source:string;title:string;focusWeapon?:string;focusRevision:number;uninspected:ReadonlySet<string>;onInspect:(name:string,source:string)=>void;favorites:SimulatorFavorite[];onToggleFavorite:(name:string,source:string)=>void;onAction:(name:string,action:"unlock"|number,source:string)=>void}){
  const [selectedName,setSelectedName]=useState<string|null>(focusWeapon??null);
  const [requestedRanks,setRequestedRanks]=useState(1);
  const visible=useMemo(()=>simulatorDisplayWeapons(weapons).map(weapon=>({...weapon,uninspected:uninspected.has(simulatorInspectionKey(weapon.source,weapon.name)),image:findWeaponIcon(weapon.source,weapon.name)??findWeaponIcon(weapon.source,weapon.catalogName)??null})),[weapons,uninspected]);
  const banner=getEndgameBanner(source)??getCrawlBanner(source)??getPinnacleBanner(source)??(source==="strike"?getPinnacleImage("strike.png"):source==="nf"?getPinnacleImage("nightfall.png"):source==="gm"?getPinnacleImage("grandmaster.png"):source==="fishing"?getPinnacleImage("fishbg.png"):getDestinationBanner(source));
  const selected=visible.find(weapon=>weapon.name===selectedName);
  const favorited=!!selected&&favorites.some(f=>f.name===selected.name&&f.source===source);
  const favoritesFull=!!selected&&favorites.filter(f=>Boolean(simulatorVariantSuffix(f.name))===(selected.tier==="adept")).length>=4;
  const remaining=selected?Math.max(0,SIMULATOR_MAX_MASTERWORK-selected.masterwork):0;
  const ranks=Math.min(Math.max(1,requestedRanks),remaining);
  const select=(name:string)=>{onInspect(name,source);setSelectedName(name);setRequestedRanks(1);};
  // A favorite in the current pool is an inspect request, not a remount of
  // the entire projection. Repeated clicks can reopen the same favorite.
  const lastFocusRevision=useRef<number|null>(null);
  useLayoutEffect(()=>{
    if(lastFocusRevision.current===focusRevision)return;
    lastFocusRevision.current=focusRevision;
    if(focusWeapon)onInspect(focusWeapon,source);
    setSelectedName(focusWeapon??null);setRequestedRanks(1);
  },[focusWeapon,focusRevision,source,onInspect]);
  function upgrade(amount:number){
    if(!selected?.owned)return;
    onAction(selected.name,amount,source);
    setRequestedRanks(1);
  }
  function unlock(){
    if(!selected||selected.owned)return;
    onAction(selected.name,"unlock",source);
    showActivityLoot({weapons:[{dropped:true,name:selected.name,adept:selected.name!==selected.catalogName,rarity:selected.rarity}],materials:{},xp:0,source:"Vault Simulator · Preview",origin:"discordiny"},()=>{});
  }
  const detail=selected&&<div className={"vault-projection-masterwork"+(selected.owned&&remaining===0?" mastered":"")}>
    <small className="vault-projection-detail-eyebrow">{selected.owned?"WEAPON MASTERWORK":"WEAPON UNLOCK"}</small>
    <h2>{selected.name}</h2>
    {!selected.owned?<><p>Not obtained</p><button className="vault-projection-primary" type="button" onClick={unlock}>Unlock weapon</button></>:<>
      <div className="vault-projection-rank"><strong>{selected.masterwork}</strong><span> / {SIMULATOR_MAX_MASTERWORK}</span></div>
      <div className="vault-projection-detail-track" role="progressbar" aria-label="Masterwork progress" aria-valuenow={selected.masterwork} aria-valuemin={0} aria-valuemax={SIMULATOR_MAX_MASTERWORK}><i style={{width:Math.min(100,selected.masterwork/SIMULATOR_MAX_MASTERWORK*100)+"%"}}/></div>
      {remaining===0?<div className="vault-projection-mastered-label" role="status">✦ Fully masterworked</div>:<>
        <div className="vault-projection-rank-picker"><label htmlFor="sim-vault-ranks">Ranks to masterwork</label><div><input type="range" min={1} max={remaining} value={ranks} aria-label="Masterwork ranks slider" onChange={event=>setRequestedRanks(Number(event.target.value))}/><input id="sim-vault-ranks" type="number" inputMode="numeric" min={1} max={remaining} value={ranks} onChange={event=>setRequestedRanks(Math.min(remaining,Math.max(1,Math.floor(Number(event.target.value)||1))))}/></div><p>Target <strong>{selected.masterwork+ranks} / {SIMULATOR_MAX_MASTERWORK}</strong></p></div>
        <div className="vault-projection-upgrade-actions"><button type="button" className="vault-projection-primary" onClick={()=>upgrade(ranks)}>Masterwork +{ranks}</button>{ranks!==remaining&&<button type="button" className="vault-projection-secondary" onClick={()=>upgrade(remaining)}>Max</button>}</div>
      </>}
    </>}
  </div>;
  const favoriteControl=selected&&<button type="button" className="vault-projection-favourite" aria-label={favorited?"Remove "+selected.name+" from favourites":"Add "+selected.name+" to favourites"} aria-pressed={favorited} disabled={!favorited&&favoritesFull} title={!favorited&&favoritesFull?"Four favourites per tier":favorited?"Remove favourite":"Add to favourites"} onClick={()=>onToggleFavorite(selected.name,source)}>{favorited?"★":"☆"}</button>;
  if(!visible.length)return <p className="collections-empty">No weapons in this collection yet.</p>;
  return <VaultProjection canEditLayout={canEditLayout} source={source} title={title} banner={banner} weapons={visible} selectedName={selectedName} detail={detail} detailAction={favoriteControl} onSelect={weapon=>select(weapon.name)} onLook={weapon=>onInspect(weapon.name,weapon.source)} onClose={()=>setSelectedName(null)}/>;
}
