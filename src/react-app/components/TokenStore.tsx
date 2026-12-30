import {useEffect,useLayoutEffect,useRef,useState,type PointerEvent,type KeyboardEvent,type CSSProperties} from "react";
import {createPortal} from "react-dom";
import {EXCHANGE_STORE_OFFERS,EXCHANGE_QUANTITY_PRESETS,MAX_EXCHANGE_QUANTITY,validExchangeQuantity,WEAPON_TOKEN,type ExchangeOffer,type ExchangeWallet,type TokenStoreReceipt} from "../../shared/weapon-tokens";
import {getMaterialIcon} from "../lib/uiIcons";
import {fetchProfileSnapshot} from "../lib/profileRequest";
import {createExchangeHold,EXCHANGE_HOLD_MS,EXCHANGE_HOLD_MOVE_LIMIT} from "../lib/exchangeHold";
import {showActivityLoot} from "./ActivityLootOverlay";
import "./TokenStore.css";

const STORE_BANNER="https://assets.discordiny.com/banners/general/tokenstore.png";
const format=(value:number)=>value.toLocaleString();
type Props={balance:number;currencies:Record<string,number>;materials:Record<string,number>;onWallet:(wallet:ExchangeWallet)=>void};
const walletNames=[WEAPON_TOKEN,"Glimmer","Enhancement Core","Enhancement Prism","Ascendant Shard","Ascendant Alloy"];
const groups=[{id:"tokens",label:"Weapon Token exchanges"},{id:"materials",label:"Material exchanges"}] as const;
const quantities=[...EXCHANGE_QUANTITY_PRESETS,"custom"] as const;
type Quantity=typeof quantities[number];
type Tooltip={key:string;offer:ExchangeOffer;quantity:Quantity;anchor:HTMLElement};
const tileKey=(offer:ExchangeOffer,quantity:Quantity)=>`${offer.id}:${quantity}`;
const quantityLabel=(quantity:Quantity)=>quantity==="custom"?"Set amount":quantity===1?"Single exchange":`${quantity} exchanges`;
const CUSTOM_HOLD="custom-confirm";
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
  const [tooltipPosition,setTooltipPosition]=useState({left:0,top:0});
  const [customOffer,setCustomOffer]=useState<ExchangeOffer|null>(null);
  const [custom,setCustom]=useState("1");
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  const [holding,setHolding]=useState<string|null>(null);
  const pending=useRef(false);
  const hold=useRef<ReturnType<typeof createExchangeHold>|null>(null);
  if(!hold.current)hold.current=createExchangeHold(setHolding);
  const pointer=useRef<{id:number;key:string;x:number;y:number}|null>(null);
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

  function cancelHold(key?:string){
    if(!key||pointer.current?.key===key)pointer.current=null;
    hold.current?.cancel(key);
  }
  async function openStore(){
    const request=++walletRequest.current;
    setMessage("");setError("");setLoadingWallet(true);setOpen(true);setTooltip(null);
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
    const cancel=()=>{pointer.current=null;hold.current?.cancel();setTooltip(null);};
    window.addEventListener("blur",cancel);
    window.addEventListener("resize",cancel);
    document.addEventListener("visibilitychange",cancel);
    return ()=>{
      window.removeEventListener("blur",cancel);window.removeEventListener("resize",cancel);
      document.removeEventListener("visibilitychange",cancel);
      pointer.current=null;hold.current?.cancel();
    };
  },[open]);
  // Use the actual tooltip size and the tile's screen coordinates. Keep the
  // cost card in view next to the tile instead of changing inventory layout.
  useLayoutEffect(()=>{
    if(!tooltip||!tooltipRef.current)return;
    const anchor=tooltip.anchor.getBoundingClientRect(),card=tooltipRef.current.getBoundingClientRect();
    const viewportWidth=window.innerWidth,viewportHeight=window.innerHeight;
    const left=anchor.right+12+card.width<=viewportWidth-12?anchor.right+12:anchor.left-12-card.width;
    setTooltipPosition({left:Math.max(12,Math.min(left,viewportWidth-card.width-12)),top:Math.max(12,Math.min(anchor.top,viewportHeight-card.height-12))});
  },[tooltip]);

  function close(){
    if(pending.current)return;
    cancelHold();setTooltip(null);setCustomOffer(null);
    walletRequest.current++;setLoadingWallet(false);setOpen(false);
    requestAnimationFrame(()=>opener.current?.focus());
  }
  function closeCustom(){
    if(pending.current)return;
    cancelHold();setCustomOffer(null);
    requestAnimationFrame(()=>customOpener.current?.focus());
  }
  function inspect(offer:ExchangeOffer,quantity:Quantity,anchor:HTMLElement){
    if(!customOffer)setTooltip({key:tileKey(offer,quantity),offer,quantity,anchor});
  }
  function clearTooltip(key:string){
    setTooltip(previous=>previous?.key===key?null:previous);
  }
  function chooseCustom(offer:ExchangeOffer,button:HTMLButtonElement){
    if(pending.current||loadingWallet)return;
    cancelHold();setTooltip(null);setError("");setMessage("");
    customOpener.current=button;setCustom("1");setCustomOffer(offer);
  }

  async function exchange(offer:ExchangeOffer,quantity:number){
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
      showActivityLoot({weapons:[],materials:{[result.material]:result.amount},xp:0,source:"Exchange Store",origin:"discordiny"},()=>{});
      setMessage(`+${format(result.amount)} ${offer.label} received.`);
    }catch(e){setError(e instanceof Error?e.message:"Exchange failed. Please try again.");}
    finally{pending.current=false;setBusy(false);}
  }

  function beginHold(offer:ExchangeOffer,quantity:number,key:string){
    if(pending.current||loadingWallet||!canAfford(offer,quantity))return false;
    return hold.current?.begin(key,()=>void exchange(offer,quantity))??false;
  }
  function pointerDown(event:PointerEvent<HTMLButtonElement>,offer:ExchangeOffer,quantity:number,key:string){
    if(event.button!==0||!event.isPrimary)return;
    if(beginHold(offer,quantity,key))pointer.current={id:event.pointerId,key,x:event.clientX,y:event.clientY};
  }
  function pointerMove(event:PointerEvent<HTMLButtonElement>){
    const start=pointer.current;
    if(start?.id===event.pointerId&&Math.hypot(event.clientX-start.x,event.clientY-start.y)>EXCHANGE_HOLD_MOVE_LIMIT)cancelHold(start.key);
  }
  function pointerEnd(event:PointerEvent<HTMLButtonElement>,key:string){
    if(pointer.current?.id===event.pointerId)cancelHold(key);
  }
  function keyDown(event:KeyboardEvent<HTMLButtonElement>,offer:ExchangeOffer,quantity:number,key:string){
    if(event.key!==" "&&event.key!=="Enter")return;
    event.preventDefault();
    if(!event.repeat)beginHold(offer,quantity,key);
  }
  function keyUp(event:KeyboardEvent<HTMLButtonElement>,key:string){
    if(event.key===" "||event.key==="Enter"){event.preventDefault();cancelHold(key);}
  }
  const holdingStyle={"--exchange-hold-duration":`${EXCHANGE_HOLD_MS}ms`} as CSSProperties;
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
      onScrollCapture={()=>{if(!customOffer){cancelHold();setTooltip(null);}}}
      onClick={e=>{if(e.target===e.currentTarget)close();}}>
      <div className="token-store-panel" onPointerDown={e=>{if(!(e.target as HTMLElement).closest(".exchange-tile"))setTooltip(null);}} style={{backgroundImage:`linear-gradient(115deg,rgba(9,15,22,.55),rgba(9,15,22,.94) 67%),url("${STORE_BANNER}")`}}>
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
          <div className="exchange-vendor-columns">
            {groups.map(group=><span key={group.id}>{group.label}</span>)}
          </div>
          {quantities.map(quantity=><section className="exchange-vendor-section" key={quantity} aria-label={quantityLabel(quantity)}>
            <h3>{quantityLabel(quantity)}</h3>
            <div className="exchange-vendor-groups">
              {groups.map(group=><div key={group.id} className="exchange-vendor-group" data-group={group.id} aria-label={group.label}>
                <span className="exchange-vendor-mobile-label">{group.label}</span>
                <div className="exchange-offer-grid">
                  {EXCHANGE_STORE_OFFERS.filter(offer=>offer.group===group.id).map(offer=>{
                    const key=tileKey(offer,quantity),isCustom=quantity==="custom";
                    const affordable=canAfford(offer,isCustom?1:quantity);
                    return <button type="button" key={offer.id} className="exchange-tile" data-material={offer.material} data-inspected={tooltip?.key===key}
                      data-affordable={affordable} data-holding={holding===key} style={holdingStyle}
                      aria-describedby={tooltip?.key===key?"exchange-vendor-price":undefined}
                      aria-label={`${offer.label}, ${isCustom?"set amount":format(offer.amount*quantity)+" for "+quantity+" exchanges"}, ${isCustom?"choose quantity":"hold to exchange"}`}
                      aria-disabled={busy||loadingWallet||(!isCustom&&!affordable)}
                      onPointerEnter={e=>{if(e.pointerType!=="touch")inspect(offer,quantity,e.currentTarget);}}
                      onPointerLeave={e=>{if(e.pointerType!=="touch"){cancelHold(key);clearTooltip(key);}}}
                      onFocus={e=>inspect(offer,quantity,e.currentTarget)} onBlur={()=>{cancelHold(key);clearTooltip(key);}}
                      onPointerDown={e=>{inspect(offer,quantity,e.currentTarget);if(!isCustom)pointerDown(e,offer,quantity,key);}}
                      onPointerMove={pointerMove} onPointerUp={e=>pointerEnd(e,key)} onPointerCancel={e=>pointerEnd(e,key)}
                      onLostPointerCapture={e=>pointerEnd(e,key)} onContextMenu={e=>e.preventDefault()}
                      onKeyDown={e=>{if(!isCustom)keyDown(e,offer,quantity,key);}} onKeyUp={e=>{if(!isCustom)keyUp(e,key);}}
                      onClick={e=>{if(isCustom)chooseCustom(offer,e.currentTarget);else inspect(offer,quantity,e.currentTarget);}}>
                      <img className="exchange-tile-image" src={getMaterialIcon(offer.material)} alt="" draggable={false}/>
                      <span className="exchange-tile-source" aria-hidden="true"><img src={getMaterialIcon(offer.inputs[0].name)} alt="" draggable={false}/></span>
                      <b className="exchange-tile-amount">{isCustom?"…":format(offer.amount*quantity)}</b>
                      <span className="exchange-hold-track" aria-hidden="true"><i/></span>
                    </button>;
                  })}
                </div>
              </div>)}
            </div>
          </section>)}
        </div>
        <footer className="exchange-vendor-footer">
          <span className="exchange-vendor-hint"><span className="exchange-hold-glyph" aria-hidden="true"/> <span className="exchange-hint-desktop">Hover to inspect · Hold to exchange</span><span className="exchange-hint-touch">Tap to inspect · Press and hold to exchange</span></span>
          <div className="token-store-feedback" aria-live="polite">
            {error?<span role="alert" className="token-store-error">{error}</span>:busy?<span>Exchanging…</span>:loadingWallet?<span>Refreshing balances…</span>:message?<span className="token-store-success">{message}</span>:null}
          </div>
        </footer>
      </div>
      {tooltip&&!customOffer&&<div ref={tooltipRef} id="exchange-vendor-price" className="exchange-vendor-tooltip" data-material={tooltip.offer.material} role="tooltip"
        style={{left:tooltipPosition.left,top:tooltipPosition.top}}>
        <div className="exchange-tooltip-heading"><img src={getMaterialIcon(tooltip.offer.material)} alt=""/><div><h3>{tooltip.offer.label}</h3><span>{tooltip.quantity==="custom"?"Per exchange":quantityLabel(tooltip.quantity)}</span></div><strong>+{format(tooltip.offer.amount*tooltipQuantity)}</strong></div>
        <ExchangeCosts offer={tooltip.offer} quantity={tooltipQuantity} owned={owned}/>
        <div className="exchange-tooltip-bottom" data-affordable={canAfford(tooltip.offer,tooltipQuantity)}>
          {tooltip.quantity==="custom"?"Choose quantity":busy?"Exchanging…":loadingWallet?"Refreshing balances…":!canAfford(tooltip.offer,tooltipQuantity)?"Insufficient resources":holding===tooltip.key?"Hold to confirm…":"Hold to exchange"}
        </div>
      </div>}
      {customOffer&&<dialog ref={customDialog} className="exchange-custom-dialog" aria-labelledby="exchange-custom-title" onCancel={e=>{e.preventDefault();e.stopPropagation();closeCustom();}}
        onClick={e=>{if(e.target===e.currentTarget){e.stopPropagation();closeCustom();}}}>
        <div className="exchange-custom-panel" data-material={customOffer.material}>
          <div className="exchange-tooltip-heading"><img src={getMaterialIcon(customOffer.material)} alt=""/><div><h3 id="exchange-custom-title">{customOffer.label}</h3><span>Set amount · {format(customOffer.amount)} per exchange</span></div><button type="button" className="token-store-close" aria-label="Close custom exchange" disabled={busy} onClick={closeCustom}>×</button></div>
          <label className="exchange-custom-label">Quantity<input autoFocus type="number" inputMode="numeric" min={1} max={MAX_EXCHANGE_QUANTITY} step={1} value={custom} disabled={busy}
            onChange={event=>{cancelHold();setCustom(event.target.value);setMessage("");setError("");}}/></label>
          <span className="exchange-custom-limit">Available exchanges: {format(maxFor(customOffer))}</span>
          <ExchangeCosts offer={customOffer} quantity={customQuantity} owned={owned}/>
          <div className="exchange-custom-receive"><span>Receive</span><strong><img src={getMaterialIcon(customOffer.material)} alt=""/>{validExchangeQuantity(customQuantity)?"+"+format(customQuantity*customOffer.amount):"—"}</strong></div>
          <button type="button" className="exchange-custom-confirm" data-holding={holding===CUSTOM_HOLD} style={holdingStyle} disabled={busy||loadingWallet||!customAffordable}
            onPointerDown={e=>pointerDown(e,customOffer,customQuantity,CUSTOM_HOLD)} onPointerMove={pointerMove} onPointerUp={e=>pointerEnd(e,CUSTOM_HOLD)} onPointerCancel={e=>pointerEnd(e,CUSTOM_HOLD)}
            onPointerLeave={()=>cancelHold(CUSTOM_HOLD)} onLostPointerCapture={e=>pointerEnd(e,CUSTOM_HOLD)} onBlur={()=>cancelHold(CUSTOM_HOLD)} onContextMenu={e=>e.preventDefault()}
            onKeyDown={e=>keyDown(e,customOffer,customQuantity,CUSTOM_HOLD)} onKeyUp={e=>keyUp(e,CUSTOM_HOLD)}>
            {busy?"Exchanging…":!validExchangeQuantity(customQuantity)?"Enter a valid quantity":!customAffordable?"Insufficient resources":"Hold to exchange"}<span className="exchange-hold-track" aria-hidden="true"><i/></span>
          </button>
          <div className="token-store-feedback" aria-live="polite">{error?<span role="alert" className="token-store-error">{error}</span>:message?<span className="token-store-success">{message}</span>:null}</div>
        </div>
      </dialog>}
    </dialog>,document.body)}
  </>;
}
