import {useEffect,useRef,useState,type CSSProperties,type PointerEvent} from "react";
import {getDestinationBanner} from "../lib/destinationBanners";
import {getUiIcon} from "../lib/uiIcons";
import {fallbackWeaponIconOnError} from "../lib/weaponIcons";
import {clampSimulatorPoint,defaultSimulatorLayout,readSimulatorLayout,type SimulatorLayout,type SimulatorTier} from "../../shared/vault-simulator";
import "./VaultProjection.css";

type ProjectedWeapon={name:string;catalogName:string;owned:boolean;masterwork:number;tokenCost?:number;image:string|null};
type LayoutKey="normal"|"adept"|"normal-mobile"|"adept-mobile";
type Layouts=Record<LayoutKey,SimulatorLayout>;
const STORE="discordiny-vault-simulator-cosmodrome-v1";
const MOBILE="(max-width: 650px)";
function initialLayouts():Layouts{
  let saved:Record<string,unknown>={};
  try{const data=JSON.parse(localStorage.getItem(STORE)??"null");if(data&&typeof data==="object")saved=data;}catch{/* Storage is optional. */}
  return {normal:readSimulatorLayout(saved.normal),adept:readSimulatorLayout(saved.adept),"normal-mobile":readSimulatorLayout(saved["normal-mobile"],true),"adept-mobile":readSimulatorLayout(saved["adept-mobile"],true)};
}
type Drag={pointer:number;name:string;dx:number;dy:number};
export default function VaultProjection<T extends ProjectedWeapon>({weapons,tokens,onSelect}:{weapons:T[];tokens:number;onSelect:(weapon:T)=>void}){
  const [tier,setTier]=useState<SimulatorTier>("normal");
  const [moving,setMoving]=useState(false);
  const [compact,setCompact]=useState(()=>window.matchMedia(MOBILE).matches);
  const [layouts,setLayouts]=useState(initialLayouts);
  const [hovered,setHovered]=useState<string|null>(null);
  const [dragging,setDragging]=useState<string|null>(null);
  const [failed,setFailed]=useState<Record<string,boolean>>({});
  const stage=useRef<HTMLDivElement>(null);
  const drag=useRef<Drag|null>(null);
  const key:LayoutKey=compact?tier+"-mobile" as LayoutKey:tier;
  const layout=layouts[key];
  const visible=weapons.filter(weapon=>/\(Adept\)$/i.test(weapon.name)===(tier==="adept"));
  const active=visible.find(weapon=>weapon.name===hovered);
  useEffect(()=>{
    const media=window.matchMedia(MOBILE),change=()=>{setCompact(media.matches);drag.current=null;setDragging(null);setHovered(null);};
    media.addEventListener("change",change);return()=>media.removeEventListener("change",change);
  },[]);
  useEffect(()=>{
    const timer=window.setTimeout(()=>{try{localStorage.setItem(STORE,JSON.stringify(layouts));}catch{/* Storage is optional. */}},180);
    return()=>window.clearTimeout(timer);
  },[layouts]);
  function cancelDrag(){drag.current=null;setDragging(null);}
  function switchTier(next:SimulatorTier){cancelDrag();setTier(next);setHovered(null);}
  function move(name:string,point:{x:number;y:number},element:HTMLElement){
    if(!stage.current)return;
    const canvas=stage.current.getBoundingClientRect(),size=element.getBoundingClientRect();
    const next=clampSimulatorPoint(point,canvas,size);
    setLayouts(old=>({...old,[key]:{...old[key],[name]:next}}));
  }
  function pointerDown(event:PointerEvent<HTMLButtonElement>,weapon:ProjectedWeapon){
    if(!moving||drag.current||event.button!==0||!stage.current)return;
    const box=event.currentTarget.getBoundingClientRect();
    drag.current={pointer:event.pointerId,name:weapon.catalogName,dx:event.clientX-box.left-box.width/2,dy:event.clientY-box.top-box.height/2};
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(weapon.name);
    event.preventDefault();
  }
  function pointerMove(event:PointerEvent<HTMLButtonElement>){
    const current=drag.current,canvas=stage.current?.getBoundingClientRect();
    if(!moving||!current||current.pointer!==event.pointerId||!canvas)return;
    move(current.name,{x:(event.clientX-canvas.left-current.dx)/canvas.width*100,y:(event.clientY-canvas.top-current.dy)/canvas.height*100},event.currentTarget);
  }
  function finish(event:PointerEvent<HTMLButtonElement>){
    if(drag.current?.pointer!==event.pointerId)return;
    cancelDrag();
    if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
  }
  function reset(){
    cancelDrag();setHovered(null);setLayouts(old=>({...old,[key]:defaultSimulatorLayout(compact)}));
  }
  const position=(weapon:ProjectedWeapon)=>layout[weapon.catalogName]??{x:50,y:50};
  return <section className="vault-projection">
    <svg className="vault-projection-filter" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        <filter id="vault-projection-silhouette" x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
          <feMorphology in="SourceAlpha" operator="dilate" radius="1.4" result="expanded"/>
          <feComposite in="expanded" in2="SourceAlpha" operator="out" result="edge"/>
          <feFlood floodColor="white" result="white"/>
          <feComposite in="white" in2="edge" operator="in" result="outline"/>
          <feMerge><feMergeNode in="outline"/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
      </defs>
    </svg>
    <div className="vault-projection-controls">
      <div className="vault-projection-title"><small>VAULT / LAYOUT SIMULATOR</small><h1>Cosmodrome</h1><p>{visible.filter(w=>w.owned).length} / {visible.length} obtained · {visible.filter(w=>w.masterwork>=77).length} masterworked</p></div>
      <div className="vault-projection-settings">
        <div className="vault-projection-balance" title="Simulated Weapon Token balance"><img src={getUiIcon("currencies/weapon-token.png")} alt="Weapon Tokens"/><strong>{tokens.toLocaleString()}</strong></div>
        <div className="vault-projection-tier" role="group" aria-label="Weapon variant"><button type="button" aria-pressed={tier==="normal"} onClick={()=>switchTier("normal")}>Normal</button><button type="button" aria-pressed={tier==="adept"} onClick={()=>switchTier("adept")}>Adept</button></div>
        <label className="vault-projection-move"><input type="checkbox" checked={moving} onChange={event=>{cancelDrag();setHovered(null);setMoving(event.target.checked);}}/><span>Move weapons</span></label>
        {moving&&<button type="button" className="vault-projection-reset" onClick={reset}>Reset {tier} layout</button>}
      </div>
    </div>
    <div ref={stage} className={"vault-projection-stage"+(moving?" editing":"")} aria-label={tier+" Cosmodrome weapon display"} style={{backgroundImage:`linear-gradient(180deg,rgba(8,13,20,.17),rgba(8,13,20,.31) 62%,rgba(8,13,20,.6)),url("${getDestinationBanner("Cosmodrome")}")`}}>
      {visible.map(weapon=>{
        const point=position(weapon),missing=failed[weapon.name],selected=!moving&&hovered===weapon.name;
        const summary=weapon.owned?`Masterwork ${weapon.masterwork}/77`:weapon.tokenCost?`${weapon.tokenCost} Weapon Tokens`:"Not obtained";
        return <button type="button" key={weapon.name} className={"vault-projection-weapon"+(selected?" selected":"")+(dragging===weapon.name?" dragging":"")+(!weapon.owned?" locked":"")+(missing?" missing":"")}
          style={{"--weapon-x":point.x+"%","--weapon-y":point.y+"%"} as CSSProperties}
          aria-label={weapon.name+", "+summary+(moving?", use arrow keys to move":"")} onFocus={()=>{if(!moving)setHovered(weapon.name);}} onBlur={()=>setHovered(old=>old===weapon.name?null:old)}
          onPointerEnter={()=>{if(!moving)setHovered(weapon.name);}} onPointerLeave={()=>setHovered(old=>old===weapon.name?null:old)}
          onPointerDown={event=>pointerDown(event,weapon)} onPointerMove={pointerMove} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
          onClick={()=>{if(!moving)onSelect(weapon);}} onKeyDown={event=>{
            if(!moving)return;
            const directions:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
            const delta=directions[event.key];if(!delta)return;
            event.preventDefault();const step=event.shiftKey?5:1;move(weapon.catalogName,{x:point.x+delta[0]*step,y:point.y+delta[1]*step},event.currentTarget);
          }}>
          {missing?(weapon.image?<img src={weapon.image} alt="" draggable={false} onError={fallbackWeaponIconOnError}/>:<span className="vault-projection-placeholder">{weapon.name}</span>):<img src={"/api/game/vault/simulator/weapon?name="+encodeURIComponent(weapon.name)} alt="" draggable={false} onError={()=>setFailed(old=>({...old,[weapon.name]:true}))}/>}
          {missing&&<span className="vault-projection-missing">SVG unavailable</span>}
          {moving&&<span className="vault-projection-move-label">{weapon.catalogName.replace("Seventh Seraph ","")}</span>}
        </button>;
      })}
      {!moving&&active&&<div className={"vault-projection-tooltip"+(position(active).x>57?" left":"")} role="status" style={{"--tip-x":position(active).x+"%","--tip-y":position(active).y+"%"} as CSSProperties}>
        <strong>{active.name}</strong>
        {active.owned?<><small>MASTERWORK {active.masterwork} / 77</small><div className="vault-projection-progress"><i style={{width:Math.min(100,active.masterwork/77*100)+"%"}}/></div></>:<><small>NOT OBTAINED</small>{!!active.tokenCost&&<span className="vault-projection-cost"><img src={getUiIcon("currencies/weapon-token.png")} alt=""/><b>{active.tokenCost} Weapon Tokens</b>{tokens<active.tokenCost&&<small> · Insufficient</small>}</span>}</>}
      </div>}
      {moving&&<div className="vault-projection-grid" aria-hidden="true"/>}
    </div>
    <footer className="vault-projection-footer"><span>{moving?"Drag the weapons or use arrow keys to reposition them. Layout changes are saved in this browser.":"Hover over a weapon to inspect it. Click to open its purchase or masterwork menu."}</span><span>Preview only · no real account changes</span></footer>
  </section>;
}
