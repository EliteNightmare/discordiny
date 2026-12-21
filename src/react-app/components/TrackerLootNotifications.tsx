import {useEffect} from "react";
import {showActivityLoot,type ActivityLootPayload} from "./ActivityLootOverlay";
import {invalidateProfileSnapshot} from "../lib/profileRequest";

type PaidLoot={instance:string;name:string;difficulty:string;xp:number;materials:Record<string,number>;weapons:ActivityLootPayload["weapons"]};
type LootBatch={lease:string|null;entries:PaidLoot[]};
const endpoint="/api/game/tracker-loot";
const LOOT_REFRESH_MS=15_000;
async function request(body:Record<string,unknown>,signal?:AbortSignal){
  return fetch(endpoint,{method:"POST",credentials:"include",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal});
}

// Mounted once inside the Beta access gate. Poll only while visible.
// The Worker leases paid receipts; acknowledgement follows presentation.
// No simulation or pending PGCR can generate loot notifications.
export default function TrackerLootNotifications(){
  useEffect(()=>{
    let active=true,busy=false,lastPoll=0;
    const controller=new AbortController();
    async function poll(force=false){
      if(!active||busy||document.visibilityState!=="visible"||(!force&&Date.now()-lastPoll<5000))return;
      busy=true;lastPoll=Date.now();
      let presenting=false;
      try{
        const res=await request({action:"claim"},controller.signal);
        if(!res.ok)return;
        const batch=await res.json() as LootBatch;
        if(!active||document.visibilityState!=="visible"||!batch.lease||!batch.entries.length)return;
        const groups=new Map<string,ActivityLootPayload>();
        const materialQueue:ActivityLootPayload[]=[];
        for(const entry of batch.entries){
          const source=entry.name;
          if(Object.values(entry.materials).some(n=>Number.isFinite(n)&&n>0)){
            materialQueue.push({weapons:[],materials:entry.materials,xp:0,source,origin:"destiny2"});
          }
          const loot=groups.get(source)??{weapons:[],materials:{},xp:0,source,origin:"destiny2" as const};
          loot.xp+=entry.xp;
          loot.weapons.push(...entry.weapons);
          groups.set(source,loot);
        }
        const acknowledge=async()=>{
          // If the player left/hid the page before seeing the notification,
          // let the server lease expire and redeliver on the next visit.
          try{if(active&&document.visibilityState==="visible")await request({action:"ack",lease:batch.lease},controller.signal);}
          catch{/* retry after lease expiry */}
          finally{busy=false;}
        };
        const queue=[...groups.values()].filter(loot=>loot.xp||loot.weapons.length);
        if(!queue.length&&!materialQueue.length){await acknowledge();return;}
        invalidateProfileSnapshot();
        window.dispatchEvent(new Event("discordiny-tracker-loot"));
        // Every material award enters the shared counters immediately,
        // in receipt order. Keep the existing sequential weapon/XP notices
        // so a batch of PGCRs cannot hide individual weapon or level drops.
        let remaining=materialQueue.length+queue.length;
        const presented=()=>{if(--remaining===0)void acknowledge();};
        presenting=true;
        for(const loot of materialQueue)showActivityLoot(loot,presented);
        const presentNext=()=>{
          if(!active||document.visibilityState!=="visible"){busy=false;return;}
          const loot=queue.shift();
          if(loot)showActivityLoot(loot,()=>{presented();if(queue.length)presentNext();});
        };
        presentNext();
      }catch{/* offline or temporarily unavailable: retry automatically */}
      finally{if(!presenting)busy=false;}
    }
    const timer=window.setInterval(()=>void poll(),LOOT_REFRESH_MS);
    const initial=window.setTimeout(()=>void poll(),window.location.pathname==="/"?6000:500);
    const visible=()=>{if(document.visibilityState==="visible")void poll();};
    const committed=()=>void poll(true);
    document.addEventListener("visibilitychange",visible);
    window.addEventListener("focus",visible);
    window.addEventListener("discordiny-tracker-payout-committed",committed);
    return()=>{active=false;controller.abort();window.clearInterval(timer);window.clearTimeout(initial);document.removeEventListener("visibilitychange",visible);window.removeEventListener("focus",visible);window.removeEventListener("discordiny-tracker-payout-committed",committed);};
  },[]);
  return null;
}
