// One deliberate hold per purchase, independent of the UI or input type.
export const EXCHANGE_HOLD_MS=750;
export const EXCHANGE_HOLD_MOVE_LIMIT=12;
type Timer=ReturnType<typeof setTimeout>;
type Clock={schedule:(callback:()=>void,delay:number)=>Timer;clear:(timer:Timer)=>void};
export function createExchangeHold(onChange:(key:string|null)=>void,clock:Clock={schedule:setTimeout,clear:clearTimeout}){
  let active:{key:string;timer:Timer|null}|null=null;
  function cancel(key?:string){
    if(!active||(key!==undefined&&key!==active.key))return false;
    const previous=active;active=null;
    if(previous.timer!==null)clock.clear(previous.timer);
    onChange(null);
    return true;
  }
  function begin(key:string,complete:()=>void){
    if(active)return false;
    const run:{key:string;timer:Timer|null}={key,timer:null};
    active=run;onChange(key);
    run.timer=clock.schedule(()=>{
      if(active!==run)return;
      active=null;onChange(null);
      complete();
    },EXCHANGE_HOLD_MS);
    return true;
  }
  return {begin,cancel};
}
