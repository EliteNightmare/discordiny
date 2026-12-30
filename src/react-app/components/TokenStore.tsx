import {useEffect,useLayoutEffect,useRef,useState,type MouseEvent} from "react";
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
const materialSections=walletNames.slice(2);
const sourceNames:Record<string,string>={[WEAPON_TOKEN]:"Weapon Tokens","Enhancement Core":"Cores","Enhancement Prism":"Prisms","Ascendant Shard":"Shards","Ascendant Alloy":"Alloys"};
const sourceLabel=(offer:ExchangeOffer)=>[sourceNames[offer.inputs[0].name]??offer.inputs[0].name,...offer.inputs.slice(1).map(input=>input.name)].join(" + ");
const quantities=[...EXCHANGE_QUANTITY_PRESETS,"custom"] as const;
type Quantity=typeof quantities[number];
type Tooltip={key:string;offer:ExchangeOffer;quantity:Quantity;anchor:HTMLElement};
const tileKey=(offer:ExchangeOffer,quantity:Quantity)=>`${offer.id}:${quantity}`;
const quantityLabel=(quantity:Quantity)=>quantity==="custom"?"Set amount":quantity===1?"Single exchange":`${quantity} exchanges`;
const CUSTOM_PURCHASE="custom-confirm";
const validNumber=(text:string)=>text.trim()===""?NaN:Number(text);

function ExchangeCosts({offer,quantity,owned}:{offer:ExchangeOffer;quantity:number;owned:(name:string)=>number}){
  return <div className="exchange-vendor-costs">{offer.inputs.map(input=>{
    const available=owned(input.name),required=quantity*input.amount,valid=validExchangeQuantity(quantity);
    return <div key={input.name} className="exchange-vendor-cost" data-affordable={valid&&available>=required}>
      <img src={getMaterialIcon(input.name)} alt=""/><span>{input.name}</span>
      <b><span>{format(available)}</span><i>/</i>{valid?format(required):"—"}</b>
    </div>;
  })}</div>;
}

export default function TokenStore({balance,currencies,materials,onWallet}:Props){
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [loadingWallet,setLoadingWallet]=useState(false);
  const walletRequest=useRef(0);
  const [tooltip,setTooltip]=useState<Tooltip|null>(null);
  const [tooltipPosition,setTooltipPosition]=useState({left:0,top:0,mobileSide:"bottom"});
  const [customOffer,setCustomOffer]=useState<ExchangeOffer|null>(null);
  const [custom,setCustom]=useState("1");
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  const [purchaseFlash,setPurchaseFlash]=useState<{key:string;revision:number}|null>(null);
  const flashRevision=useRef(0);
  const pending=useRef(false);
  const pointerType=useRef("");
  const touchArmed=useRef<string|null>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const customDialog=useRef<HTMLDialogElement>(null);
  const customOpener=useRef<HTMLButtonElement|null>(null);
  const tooltipRef=useRef<HTMLDivElement>(null);
  const opener=useRef<HTMLButtonElement>(null);
  const owned=(name:string)=>name===WEAPON_TOKEN?balance:currencies[name]??materials[name]??0;
  const maxFor=(offer:ExchangeOffer)=>Math.max(0,Math.min(MAX_EXCHANGE_QUANTITY,...offer.inputs.map(input=>Math.floor(owned(input.name)/input.amount))));
  const canAfford=(offer:ExchangeOffer,quantity:number)=>validExchangeQuantity(quantity)&&quantity<=maxFor(offer);
  const customQuantity=validNumber(custom);
  const customAffordable=!!customOffer&&canAfford(customOffer,customQuantity);

  function dismissTooltip(){
    touchArmed.current=null;setTooltip(null);
  }
  async function openStore(){
    const request=++walletRequest.current;
    setMessage("");setError("");setLoadingWallet(true);setOpen(true);dismissTooltip();setPurchaseFlash(null);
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
  useEffect(()=>{
    if(customOffer&&customDialog.current&&!customDialog.current.open)customDialog.current.showModal();
  },[customOffer]);
  useEffect(()=>{
    if(!open)return;
    const cancel=()=>{touchArmed.current=null;setTooltip(null);};
    window.addEventListener("blur",cancel);
    window.addEventListener("resize",cancel);
    document.addEventListener("visibilitychange",cancel);
    return ()=>{
      window.removeEventListener("blur",cancel);window.removeEventListener("resize",cancel);
      document.removeEventListener("visibilitychange",cancel);
      touchArmed.current=null;
    };
  },[open]);
  // Use the actual tooltip size and the tile's screen coordinates. Keep the
  // cost card in view next to the tile instead of changing inventory layout.
  useLayoutEffect(()=>{
    if(!tooltip||!tooltipRef.current)return;
    const anchor=tooltip.anchor.getBoundingClientRect(),card=tooltipRef.current.getBoundingClientRect();
    const viewportWidth=window.innerWidth,viewportHeight=window.innerHeight;
    const left=anchor.right+12+card.width<=viewportWidth-12?anchor.right+12:anchor.left-12-card.width;
    setTooltipPosition({left:Math.max(12,Math.min(left,viewportWidth-card.width-12)),top:Math.max(12,Math.min(anchor.top,viewportHeight-card.height-12)),mobileSide:anchor.top>viewportHeight/2?"top":"bottom"});
  },[tooltip]);

  function close(){
    if(pending.current)return;
    dismissTooltip();setCustomOffer(null);setPurchaseFlash(null);
    walletRequest.current++;setLoadingWallet(false);setOpen(false);
    requestAnimationFrame(()=>opener.current?.focus());
  }
  function closeCustom(){
    if(pending.current)return;
    setCustomOffer(null);setPurchaseFlash(null);
    requestAnimationFrame(()=>customOpener.current?.focus());
  }
  function inspect(offer:ExchangeOffer,quantity:Quantity,anchor:HTMLElement){
    if(!customOffer)setTooltip({key:tileKey(offer,quantity),offer,quantity,anchor});
  }
  function clearTooltip(key:string){
    if(touchArmed.current===key)touchArmed.current=null;
    setTooltip(previous=>previous?.key===key?null:previous);
  }
  function chooseCustom(offer:ExchangeOffer,button:HTMLButtonElement){
    if(pending.current||loadingWallet)return;
    dismissTooltip();setError("");setMessage("");
    customOpener.current=button;setCustom("1");setCustomOffer(offer);
  }

  async function exchange(offer:ExchangeOffer,quantity:number,key:string){
    const affordable=canAfford(offer,quantity);
    if(pending.current||loadingWallet||!affordable)return;
    pending.current=true;setBusy(true);setError("");setMessage("");
    try{
      const response=await fetch("/api/game/vault/exchange-store",{
        method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({offerId:offer.id,quantity}),
      });
      const result=await response.json() as TokenStoreReceipt|({error:string}&Partial<ExchangeWallet>);
      if(typeof result.balance==="number"&&result.currencies&&result.upgradeMaterials)onWallet({balance:result.balance,currencies:result.currencies,upgradeMaterials:result.upgradeMaterials});
      if(!response.ok||!("success" in result)||!result.success)throw Error("error" in result?result.error:"Exchange failed.");
      setPurchaseFlash({key,revision:++flashRevision.current});
      showActivityLoot({weapons:[],materials:{[result.material]:result.amount},xp:0,source:"Exchange Store",origin:"discordiny"},()=>{});
      setMessage(`+${format(result.amount)} ${offer.label} received.`);
    }catch(e){setError(e instanceof Error?e.message:"Exchange failed. Please try again.");}
    finally{pending.current=false;setBusy(false);}
  }

  function clickTile(event:MouseEvent<HTMLButtonElement>,offer:ExchangeOffer,quantity:Quantity){
    if(quantity==="custom"){chooseCustom(offer,event.currentTarget);return;}
    const key=tileKey(offer,quantity);
    // Hover and keyboard focus already expose prices. Touch has no hover,
    // so the first tap inspects (and the next tap on that tile purchases).
    const touch=event.detail!==0&&pointerType.current==="touch";
    if(touch&&touchArmed.current!==key){
      touchArmed.current=key;inspect(offer,quantity,event.currentTarget);return;
    }
    inspect(offer,quantity,event.currentTarget);
    void exchange(offer,quantity,key);
  }
  function flash(key:string){
    return purchaseFlash?.key===key?<span key={purchaseFlash.revision} className="exchange-purchase-flash" aria-hidden="true"/>:null;
  }
  const tooltipQuantity=tooltip?.quantity==="custom"?1:tooltip?.quantity??1;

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
      onScrollCapture={()=>{if(!customOffer)dismissTooltip();}}
      onClick={e=>{if(e.target===e.currentTarget)close();}}>
      <div className="token-store-panel" onPointerDown={e=>{if(!(e.target as HTMLElement).closest(".exchange-tile"))dismissTooltip();}} style={{backgroundImage:`linear-gradient(115deg,rgba(9,15,22,.72),rgba(9,15,22,.95) 67%),url("${STORE_BANNER}")`}}>
        <header className="token-store-header">
          <h2 id="token-store-title">Exchange Store</h2>
          <div className="token-store-header-actions">
            <div className="exchange-vendor-wallet" aria-label="Available resources">
              {walletNames.map(name=><span key={name} className="token-store-balance" title={name}><img src={getMaterialIcon(name)} alt={name}/><strong>{format(owned(name))}</strong></span>)}
            </div>
            <button type="button" className="token-store-close" aria-label="Close Exchange Store" disabled={busy} onClick={close}>×</button>
          </div>
        </header>
        <div className="exchange-vendor-inventory">
          {materialSections.map(material=><section className="exchange-vendor-section" key={material} aria-label={material+"s"}>
            <h3>{material}s</h3>
            <div className="exchange-vendor-groups">
              {EXCHANGE_STORE_OFFERS.filter(offer=>offer.material===material).map(offer=><div key={offer.id} className="exchange-vendor-group" aria-label={sourceLabel(offer)}>
                <span className="exchange-vendor-source-label"><img src={getMaterialIcon(offer.inputs[0].name)} alt=""/>{sourceLabel(offer)}</span>
                <div className="exchange-offer-grid">
                  {quantities.map(quantity=>{
                    const key=tileKey(offer,quantity),isCustom=quantity==="custom";
                    const affordable=canAfford(offer,isCustom?1:quantity);
                    return <button type="button" key={quantity} className="exchange-tile" data-material={offer.material} data-inspected={tooltip?.key===key}
                      data-affordable={affordable} data-custom={isCustom}
                      aria-describedby={tooltip?.key===key?"exchange-vendor-price":undefined}
                      aria-label={`${offer.label} from ${sourceLabel(offer)}, ${isCustom?"set amount":format(offer.amount*quantity)+" for "+quantity+" exchanges"}, ${isCustom?"choose quantity":"click to exchange"}`}
                      aria-disabled={busy||loadingWallet||(!isCustom&&!affordable)}
                      onPointerEnter={e=>{if(e.pointerType!=="touch")inspect(offer,quantity,e.currentTarget);}}
                      onPointerLeave={e=>{if(e.pointerType!=="touch")clearTooltip(key);}}
                      onFocus={e=>inspect(offer,quantity,e.currentTarget)} onBlur={()=>clearTooltip(key)}
                      onPointerDown={e=>{pointerType.current=e.pointerType;}} onClick={e=>clickTile(e,offer,quantity)}>
                      <img className="exchange-tile-image" src={getMaterialIcon(offer.material)} alt="" draggable={false}/>
                      <b className="exchange-tile-amount">{isCustom?"Set":format(offer.amount*quantity)}</b>
                      {flash(key)}
                    </button>;
                  })}
                </div>
              </div>)}
            </div>
          </section>)}
        </div>
        <footer className="exchange-vendor-footer">
          <span className="exchange-vendor-hint"><span className="exchange-hint-desktop">Hover to inspect · Click to exchange</span><span className="exchange-hint-touch">Tap to inspect · Tap again to exchange</span></span>
          <div className="token-store-feedback" aria-live="polite">
            {error?<span role="alert" className="token-store-error">{error}</span>:busy?<span>Exchanging…</span>:loadingWallet?<span>Refreshing balances…</span>:message?<span className="token-store-success">{message}</span>:null}
          </div>
        </footer>
      </div>
      {tooltip&&!customOffer&&<div ref={tooltipRef} id="exchange-vendor-price" className="exchange-vendor-tooltip" data-material={tooltip.offer.material} role="tooltip" data-mobile-side={tooltipPosition.mobileSide}
        style={{left:tooltipPosition.left,top:tooltipPosition.top}}>
        <div className="exchange-tooltip-heading"><img src={getMaterialIcon(tooltip.offer.material)} alt=""/><div><h3>{tooltip.offer.label}</h3><span>{tooltip.quantity==="custom"?"Per exchange":quantityLabel(tooltip.quantity)}</span></div><strong>+{format(tooltip.offer.amount*tooltipQuantity)}</strong></div>
        <ExchangeCosts offer={tooltip.offer} quantity={tooltipQuantity} owned={owned}/>
        <div className="exchange-tooltip-bottom" data-affordable={canAfford(tooltip.offer,tooltipQuantity)}>
          {tooltip.quantity==="custom"?"Choose quantity":busy?"Exchanging…":loadingWallet?"Refreshing balances…":!canAfford(tooltip.offer,tooltipQuantity)?"Insufficient resources":touchArmed.current===tooltip.key?"Tap again to exchange":"Click to exchange"}
        </div>
      </div>}
      {customOffer&&<dialog ref={customDialog} className="exchange-custom-dialog" aria-labelledby="exchange-custom-title" onCancel={e=>{e.preventDefault();e.stopPropagation();closeCustom();}}
        onClick={e=>{if(e.target===e.currentTarget){e.stopPropagation();closeCustom();}}}>
        <div className="exchange-custom-panel" data-material={customOffer.material}>
          <div className="exchange-tooltip-heading"><img src={getMaterialIcon(customOffer.material)} alt=""/><div><h3 id="exchange-custom-title">{customOffer.label}</h3><span>Set amount · {format(customOffer.amount)} per exchange</span></div><button type="button" className="token-store-close" aria-label="Close custom exchange" disabled={busy} onClick={closeCustom}>×</button></div>
          <label className="exchange-custom-label">Quantity<input autoFocus type="number" inputMode="numeric" min={1} max={MAX_EXCHANGE_QUANTITY} step={1} value={custom} disabled={busy}
            onChange={event=>{setCustom(event.target.value);setMessage("");setError("");}}/></label>
          <span className="exchange-custom-limit">Available exchanges: {format(maxFor(customOffer))}</span>
          <ExchangeCosts offer={customOffer} quantity={customQuantity} owned={owned}/>
          <div className="exchange-custom-receive"><span>Receive</span><strong><img src={getMaterialIcon(customOffer.material)} alt=""/>{validExchangeQuantity(customQuantity)?"+"+format(customQuantity*customOffer.amount):"—"}</strong></div>
          <button type="button" className="exchange-custom-confirm" disabled={busy||loadingWallet||!customAffordable}
            onClick={()=>void exchange(customOffer,customQuantity,CUSTOM_PURCHASE)}>
            {busy?"Exchanging…":!validExchangeQuantity(customQuantity)?"Enter a valid quantity":!customAffordable?"Insufficient resources":"Exchange"}{flash(CUSTOM_PURCHASE)}
          </button>
          <div className="token-store-feedback" aria-live="polite">{error?<span role="alert" className="token-store-error">{error}</span>:message?<span className="token-store-success">{message}</span>:null}</div>
        </div>
      </dialog>}
    </dialog>,document.body)}
  </>;
}
