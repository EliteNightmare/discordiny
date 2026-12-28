import {useEffect,useState} from "react";
import TopBar from "../components/TopBar";
import WeaponVault from "./WeaponVault";
import type {VaultSimulatorSnapshot} from "../../shared/vault-simulator";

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
  if(snapshot)return <WeaponVault categorySlug="destinations" activitySlug="cosmodrome" simulator={snapshot}/>;
  return <div className="weapon-vault-screen"><TopBar/><main className="weapon-vault-page"><div className="weapon-vault-status" role={error?"alert":"status"}>{error||"Loading Vault simulator…"}{error&&<p><a href="/vault">Return to Vault</a></p>}</div></main></div>;
}
