import {useEffect,useState} from "react";
import TopBar from "../components/TopBar";
import VaultProjection from "../components/VaultProjection";
import {findWeaponIcon} from "../lib/weaponIcons";
import {showActivityLoot} from "../components/ActivityLootOverlay";
import {applySimulatorAction,SIMULATOR_MAX_MASTERWORK,type VaultSimulatorSnapshot,type SimulatorWeapon} from "../../shared/vault-simulator";
import "./WeaponVault.css";

export default function VaultSimulator(){
  const [snapshot,setSnapshot]=useState<VaultSimulatorSnapshot|null>(null);
  const [error,setError]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    fetch("/api/game/vault/simulator/preview",{credentials:"include",signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error(response.status===403||response.status===401?"This preview is only available to the Discordiny owner.":"The Vault simulator is unavailable.");
      const data=await response.json() as VaultSimulatorSnapshot;
      if(!data.authenticated||!Array.isArray(data.weapons))throw Error("Unable to load Vault preview.");
      if(!controller.signal.aborted)setSnapshot(data);
    }).catch(error=>{if(!controller.signal.aborted)setError(error.message||"Unable to load Vault preview.");});
    return()=>controller.abort();
  },[]);
  if(snapshot)return <SimulatorCollection initialWeapons={snapshot.weapons}/>;
  return <div className="weapon-vault-screen"><TopBar/><main className="weapon-vault-page"><div className="weapon-vault-status" role={error?"alert":"status"}>{error||"Loading Vault simulator…"}{error&&<p><a href="/vault">Return to Vault</a></p>}</div></main></div>;
}

function SimulatorCollection({initialWeapons}:{initialWeapons:SimulatorWeapon[]}){
  const [weapons,setWeapons]=useState(initialWeapons);
  const [selectedName,setSelectedName]=useState<string|null>(null);
  const [requestedRanks,setRequestedRanks]=useState(1);
  const visible=weapons.flatMap(weapon=>(["normal","adept"] as const).map(variant=>{
    const name=variant==="normal"?weapon.name:weapon.name+" (Adept)";
    return {name,catalogName:weapon.name,rarity:weapon.rarity,...weapon[variant],image:findWeaponIcon(weapon.source,name)??findWeaponIcon(weapon.source,weapon.name)??null};
  }));
  const selected=visible.find(weapon=>weapon.name===selectedName);
  const remaining=selected?Math.max(0,SIMULATOR_MAX_MASTERWORK-selected.masterwork):0;
  const ranks=Math.min(Math.max(1,requestedRanks),remaining);
  const select=(name:string)=>{setSelectedName(name);setRequestedRanks(1);};
  function upgrade(amount:number){
    if(!selected?.owned)return;
    setWeapons(old=>applySimulatorAction(old,selected.name,amount));
    setRequestedRanks(1);
  }
  function unlock(){
    if(!selected||selected.owned)return;
    setWeapons(old=>applySimulatorAction(old,selected.name,"unlock"));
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
  return <div className="weapon-vault-screen"><TopBar/><main className="weapon-vault-page vault-projection-page"><a className="weapon-vault-back" href="/vault">‹ Vault</a><VaultProjection weapons={visible} selectedName={selectedName} detail={detail} onSelect={weapon=>select(weapon.name)} onClose={()=>setSelectedName(null)}/></main></div>;
}
