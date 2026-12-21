// Display-only counters. Paid loot remains authoritative on the server;
// each receipt has its own presentation/acknowledgement lifecycle.
export const MATERIAL_IDLE_MS=5000;
export const MATERIAL_FADE_MS=650;

export type MaterialNotice={
  id:string;
  key:string;
  name:string;
  amount:number;
  latestSource:string;
  mixedSources:boolean;
  updatedAt:number;
  revision:number;
  goldRevision:number|null;
};
type MaterialUpdate={
  id:number;
  materials:Readonly<Record<string,number>>;
  source?:string;
  origin?:"destiny2"|"discordiny";
};

export function materialNoticePhase(notice:MaterialNotice,now:number) {
  const age=now-notice.updatedAt;
  return age>=MATERIAL_IDLE_MS+MATERIAL_FADE_MS?"expired":age>=MATERIAL_IDLE_MS?"fading":"visible";
}

export function mergeMaterialNotices(previous:readonly MaterialNotice[],update:MaterialUpdate,now:number):MaterialNotice[]{
  const notices=previous.filter(notice=>materialNoticePhase(notice,now)!=="expired");
  const source=update.source?.trim()||(update.origin==="destiny2"?"Destiny 2":"Discordiny");
  for(const [rawName,amount] of Object.entries(update.materials)){
    const name=rawName.trim();
    if(!name||!Number.isFinite(amount)||amount<=0)continue;
    const key=name.toLowerCase();
    const index=notices.findIndex(notice=>notice.key===key);
    const old=notices[index];
    const goldRevision=update.origin==="destiny2"?update.id:old?.goldRevision??null;
    const next:MaterialNotice=old?{
      ...old,amount:old.amount+amount,latestSource:source,
      mixedSources:old.mixedSources||old.latestSource!==source,
      updatedAt:now,revision:update.id,goldRevision,
    }:{
      id:key+":"+update.id,key,name,amount,latestSource:source,mixedSources:false,
      updatedAt:now,revision:update.id,goldRevision,
    };
    if(index>=0)notices[index]=next;
    else notices.push(next);
  }
  return notices;
}

// A timeout from an older revision must never remove a refreshed counter.
export function expireMaterialNotice(previous:readonly MaterialNotice[],id:string,revision:number):MaterialNotice[]{
  return previous.filter(notice=>notice.id!==id||notice.revision!==revision);
}
