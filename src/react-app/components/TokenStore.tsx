import {useEffect,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {TOKEN_STORE_OFFERS,type TokenStoreOffer,type TokenStoreReceipt} from "../../shared/weapon-tokens";
import {getUiIcon,getMaterialIcon} from "../lib/uiIcons";
import {showActivityLoot} from "./ActivityLootOverlay";
import "./TokenStore.css";

const TOKEN_ICON=getUiIcon("currencies/weapon-token.png");
const STORE_BANNER="https://assets.discordiny.com/banners/general/tokenstore.png";

type Props={
  balance:number;
  onBalance:(balance:number)=>void;
  onExchange:(receipt:TokenStoreReceipt)=>void;
};

export default function TokenStore({balance,onBalance,onExchange}:Props){
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState<string|null>(null);
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  const pending=useRef(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const opener=useRef<HTMLButtonElement>(null);

  useEffect(()=>{
    if(open&&dialog.current&&!dialog.current.open)dialog.current.showModal();
  },[open]);

  function close(){
    if(pending.current)return;
    setOpen(false);
    requestAnimationFrame(()=>opener.current?.focus());
  }

  async function exchange(offer:TokenStoreOffer){
    if(pending.current||balance<offer.cost)return;
    pending.current=true;setBusy(offer.id);setError("");setMessage("");
    try{
      const response=await fetch("/api/game/vault/token-store",{
        method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({offerId:offer.id}),
      });
      const result=await response.json() as TokenStoreReceipt|{error:string;balance?:number};
      if(typeof result.balance==="number")onBalance(result.balance);
      if(!response.ok||!("success" in result)||!result.success)throw Error("error" in result?result.error:"Exchange failed.");
      onExchange(result);
      // Show only the quantity confirmed by the server, not the new total
      // wallet balance. The shared feed combines repeated material receipts.
      showActivityLoot({weapons:[],materials:{[result.material]:result.amount},xp:0,source:"Token Store",origin:"discordiny"},()=>{});
      setMessage(`+${result.amount.toLocaleString()} ${offer.label} received.`);
    }catch(e){setError(e instanceof Error?e.message:"Exchange failed. Please try again.");}
    finally{pending.current=false;setBusy(null);}
  }

  return <>
    <button ref={opener} className="token-store-preview" type="button" aria-haspopup="dialog"
      style={{backgroundImage:`linear-gradient(90deg,rgba(8,15,23,.9),rgba(8,15,23,.26)),url("${STORE_BANNER}")`}}
      onClick={()=>{setMessage("");setError("");setOpen(true);}}>
      <span className="token-store-preview-title">TOKEN STORE</span>
      <span className="token-store-preview-subtitle">Exchange tokens for materials</span>
      <span className="token-store-preview-arrow" aria-hidden="true">›</span>
    </button>
    {open&&createPortal(<dialog ref={dialog} className="token-store-dialog"
      aria-labelledby="token-store-title" onCancel={e=>{e.preventDefault();close();}}
      onClick={e=>{if(e.target===e.currentTarget)close();}}>
      <div className="token-store-panel" style={{backgroundImage:`linear-gradient(155deg,rgba(9,15,22,.55),rgba(9,15,22,.94) 56%),url("${STORE_BANNER}")`}}>
        <header className="token-store-header">
          <div><h2 id="token-store-title">Token Store</h2><p>Select an exchange to trade Weapon Tokens for materials.</p></div>
          <div className="token-store-header-actions">
            <span className="token-store-balance" title="Weapon Tokens available"><img src={TOKEN_ICON} alt="Weapon Tokens"/><strong>{balance.toLocaleString()}</strong></span>
            <button type="button" className="token-store-close" aria-label="Close Token Store" disabled={!!busy} onClick={close}>×</button>
          </div>
        </header>
        <div className="token-store-offers">
          {TOKEN_STORE_OFFERS.map(offer=><button key={offer.id} type="button" className="token-store-offer token-store-exchange"
            data-material={offer.id} data-affordable={balance>=offer.cost} aria-busy={busy===offer.id}
            disabled={!!busy||balance<offer.cost} onClick={()=>void exchange(offer)}
            aria-label={`Exchange ${offer.cost} Weapon Tokens for ${offer.amount} ${offer.label}`}>
            <span className="token-store-exchange-price"><img src={TOKEN_ICON} alt=""/><span><b>{offer.cost}</b><small>{offer.cost===1?"Token":"Tokens"}</small></span></span>
            <span className="token-store-exchange-arrow" aria-hidden="true"><i/></span>
            <span className="token-store-ware">
              <span className="token-store-art"><img className="token-store-material" src={getMaterialIcon(offer.material)} alt=""/></span>
              <span className="token-store-offer-text"><strong>+{offer.amount.toLocaleString()}</strong><span>{offer.label}</span></span>
            </span>
          </button>)}
        </div>
        <div className="token-store-feedback" aria-live="polite">
          {error?<p role="alert" className="token-store-error">{error}</p>:busy?<p>Exchanging…</p>:message?<p className="token-store-success">{message}</p>:balance<1?<p>Earn Weapon Tokens from daily and weekly caches or exploration.</p>:null}
        </div>
      </div>
    </dialog>,document.body)}
  </>;
}
