import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {EXCHANGE_STORE_OFFERS,EXCHANGE_QUANTITY_PRESETS,MAX_EXCHANGE_QUANTITY,validExchangeQuantity,WEAPON_TOKEN,type ExchangeOffer,type ExchangeWallet,type TokenStoreReceipt} from "../../shared/weapon-tokens";
import {getMaterialIcon} from "../lib/uiIcons";
import {fetchProfileSnapshot} from "../lib/profileRequest";
import {showActivityLoot} from "./ActivityLootOverlay";
import "./TokenStore.css";

const STORE_BANNER="https://assets.discordiny.com/banners/general/tokenstore.png";
const format=(value:number)=>value.toLocaleString();
type Props={balance:number;currencies:Record<string,number>;materials:Record<string,number>;onWallet:(wallet:ExchangeWallet)=>void};
const walletNames=[WEAPON_TOKEN,"Glimmer","Enhancement Core","Enhancement Prism","Ascendant Shard","Ascendant Alloy"];
const groups=[{id:"tokens",label:"Weapon Token exchanges"},{id:"materials",label:"Material exchanges"}] as const;

export default function TokenStore({balance,currencies,materials,onWallet}:Props){
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [loadingWallet,setLoadingWallet]=useState(false);
  const walletRequest=useRef(0);
  const [selectedId,setSelectedId]=useState(EXCHANGE_STORE_OFFERS[0].id);
  const [preset,setPreset]=useState<number|"custom">(1);
  const [custom,setCustom]=useState("1");
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  const pending=useRef(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const opener=useRef<HTMLButtonElement>(null);
  const selected=EXCHANGE_STORE_OFFERS.find(offer=>offer.id===selectedId)??EXCHANGE_STORE_OFFERS[0];
  const quantity=preset==="custom"?(custom.trim()===""?NaN:Number(custom)):preset;
  const valid=validExchangeQuantity(quantity);
  const owned=(name:string)=>name===WEAPON_TOKEN?balance:currencies[name]??materials[name]??0;
  const maximum=Math.max(0,Math.min(MAX_EXCHANGE_QUANTITY,...selected.inputs.map(input=>Math.floor(owned(input.name)/input.amount))));
  const affordable=valid&&quantity<=maximum;

  async function openStore(){
    const request=++walletRequest.current;
    setMessage("");setError("");setLoadingWallet(true);setOpen(true);
    try{
      const snapshot=await fetchProfileSnapshot<{currencies:Record<string,number>;upgradeMaterials:Record<string,number>}>(0,"materials");
      if(request!==walletRequest.current)return;
      onWallet({balance:snapshot.currencies[WEAPON_TOKEN]??0,currencies:{[WEAPON_TOKEN]:snapshot.currencies[WEAPON_TOKEN]??0,Glimmer:snapshot.currencies.Glimmer??0},upgradeMaterials:Object.fromEntries(walletNames.slice(2).map(name=>[name,snapshot.upgradeMaterials[name]??0]))});
    }catch{if(request===walletRequest.current)setError("Unable to refresh balances. You can reopen the store to retry.");}
    finally{if(request===walletRequest.current)setLoadingWallet(false);}
  }

  useEffect(()=>{
    if(open&&dialog.current&&!dialog.current.open)dialog.current.showModal();
  },[open]);

  function close(){
    if(pending.current)return;
    walletRequest.current++;setLoadingWallet(false);setOpen(false);
    requestAnimationFrame(()=>opener.current?.focus());
  }
  function select(offer:ExchangeOffer){
    setSelectedId(offer.id);setPreset(1);setCustom("1");setError("");setMessage("");
  }
  async function exchange(){
    if(pending.current||loadingWallet||!affordable)return;
    pending.current=true;setBusy(true);setError("");setMessage("");
    try{
      const response=await fetch("/api/game/vault/exchange-store",{
        method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({offerId:selected.id,quantity}),
      });
      const result=await response.json() as TokenStoreReceipt|({error:string}&Partial<ExchangeWallet>);
      if(typeof result.balance==="number"&&result.currencies&&result.upgradeMaterials)onWallet({balance:result.balance,currencies:result.currencies,upgradeMaterials:result.upgradeMaterials});
      if(!response.ok||!("success" in result)||!result.success)throw Error("error" in result?result.error:"Exchange failed.");
      showActivityLoot({weapons:[],materials:{[result.material]:result.amount},xp:0,source:"Exchange Store",origin:"discordiny"},()=>{});
      setMessage(`+${format(result.amount)} ${selected.label} received.`);
    }catch(e){setError(e instanceof Error?e.message:"Exchange failed. Please try again.");}
    finally{pending.current=false;setBusy(false);}
  }
  return <>
    <button ref={opener} className="token-store-preview" type="button" aria-haspopup="dialog"
      style={{backgroundImage:`linear-gradient(90deg,rgba(8,15,23,.9),rgba(8,15,23,.26)),url("${STORE_BANNER}")`}}
      onClick={()=>void openStore()}>
      <span className="token-store-preview-title">EXCHANGE STORE</span>
      <span className="token-store-preview-subtitle">Trade tokens and materials</span>
      <span className="token-store-preview-arrow" aria-hidden="true">›</span>
    </button>
    {open&&createPortal(<dialog ref={dialog} className="token-store-dialog"
      aria-labelledby="token-store-title" onCancel={e=>{e.preventDefault();close();}}
      onClick={e=>{if(e.target===e.currentTarget)close();}}>
      <div className="token-store-panel" style={{backgroundImage:`linear-gradient(115deg,rgba(9,15,22,.58),rgba(9,15,22,.96) 67%),url("${STORE_BANNER}")`}}>
        <header className="token-store-header">
          <h2 id="token-store-title">Exchange Store</h2>
          <div className="token-store-header-actions">
            {[WEAPON_TOKEN,"Glimmer"].map(name=><span key={name} className="token-store-balance" title={name}><img src={getMaterialIcon(name)} alt={name}/><strong>{format(owned(name))}</strong></span>)}
            <button type="button" className="token-store-close" aria-label="Close Exchange Store" disabled={busy} onClick={close}>×</button>
          </div>
        </header>
        <div className="exchange-store-layout">
          <div className="exchange-inventory">
            {groups.map(group=><section className="exchange-group" key={group.id} data-group={group.id}>
              <h3>{group.label}</h3>
              <div className="exchange-offer-grid">
                {EXCHANGE_STORE_OFFERS.filter(offer=>offer.group===group.id).map(offer=><button type="button" key={offer.id} className="exchange-tile" data-material={offer.material} aria-pressed={selected.id===offer.id}
                  data-affordable={offer.inputs.every(input=>owned(input.name)>=input.amount)} disabled={busy} onClick={()=>select(offer)}
                  title={`${offer.inputs.map(input=>format(input.amount)+" "+input.name).join(" + ")} → ${format(offer.amount)} ${offer.label}`}>
                  <span className="exchange-tile-art"><img src={getMaterialIcon(offer.material)} alt=""/><b>×{format(offer.amount)}</b></span>
                  <span className="exchange-tile-name">{offer.label}</span>
                  <span className="exchange-tile-inputs">{offer.inputs.map(input=><span key={input.name}><img src={getMaterialIcon(input.name)} alt={input.name}/>{format(input.amount)}</span>)}</span>
                </button>)}
              </div>
            </section>)}
            <div className="exchange-material-wallet" aria-label="Materials available">
              {walletNames.slice(2).map(name=><span key={name} title={name}><img src={getMaterialIcon(name)} alt={name}/><b>{format(owned(name))}</b></span>)}
            </div>
          </div>
          <section className="exchange-detail" aria-label="Selected exchange" data-material={selected.material}>
            <div className="exchange-detail-heading"><img src={getMaterialIcon(selected.material)} alt=""/><div><h3>{selected.label}</h3><span>{format(selected.amount)} per exchange · {format(owned(selected.material))} owned</span></div></div>
            <div className="exchange-quantity">
              <h4>Quantity</h4>
              <div className="exchange-presets">{EXCHANGE_QUANTITY_PRESETS.map(value=><button type="button" key={value} aria-pressed={preset===value} disabled={busy} onClick={()=>{setPreset(value);setMessage("");}}>{value}</button>)}<button type="button" aria-pressed={preset==="custom"} disabled={busy} onClick={()=>{setPreset("custom");setMessage("");}}>Custom</button></div>
              {preset==="custom"&&<label className="exchange-custom">Set amount<input type="number" inputMode="numeric" min={1} max={MAX_EXCHANGE_QUANTITY} step={1} value={custom} disabled={busy} onChange={event=>{setCustom(event.target.value);setMessage("");}}/></label>}
              <small>Available exchanges: {format(maximum)}</small>
            </div>
            <div className="exchange-costs"><h4>Exchange cost</h4>{selected.inputs.map(input=><div key={input.name} className="exchange-cost" data-affordable={valid&&owned(input.name)>=quantity*input.amount}><img src={getMaterialIcon(input.name)} alt=""/><span>{input.name}<small>{format(owned(input.name))} available</small></span><b>{valid?format(quantity*input.amount):"—"}</b></div>)}</div>
            <div className="exchange-receive"><span>Receive</span><strong><img src={getMaterialIcon(selected.material)} alt=""/>{valid?"+"+format(quantity*selected.amount):"—"}</strong></div>
            <button type="button" className="exchange-confirm" disabled={busy||loadingWallet||!affordable} onClick={()=>void exchange()}>{busy?"Exchanging…":loadingWallet?"Refreshing balances…":!valid?"Enter a valid quantity":!affordable?"Insufficient resources":"Exchange"}</button>
            <div className="token-store-feedback" aria-live="polite">
              {error?<p role="alert" className="token-store-error">{error}</p>:message?<p className="token-store-success">{message}</p>:null}
            </div>
          </section>
        </div>
      </div>
    </dialog>,document.body)}
  </>;
}
