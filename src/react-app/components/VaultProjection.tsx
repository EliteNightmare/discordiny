import {memo,startTransition,useEffect,useId,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type PointerEvent,type ReactNode,type SyntheticEvent} from "react";
import {fallbackWeaponIconOnError} from "../lib/weaponIcons";
import {simulatorArtCache,type SimulatorArt} from "../lib/simulator-art-cache";
import {sampleWeaponHitShape,iconHitShape,weaponOutlineCut,type WeaponHitShape} from "../lib/weapon-hit-shape";
import {defaultSimulatorLayout,readSharedSimulatorLayouts,normalizeSimulatorRotation,normalizeSimulatorSize,simulatorWeaponGeometry,simulatorCombinedWeaponGeometry,simulatorFocusTransform,simulatorVariantPane,simulatorSlotSize,SIMULATOR_PANE_HEADER,simulatorLayoutKey,simulatorSvgUrl,SIMULATOR_SOURCES,SIMULATOR_MAX_MASTERWORK,SIMULATOR_SIZE_MIN,SIMULATOR_SIZE_MAX,SIMULATOR_SIZE_DEFAULT,type SimulatorLayouts,type SimulatorPlacement,type SimulatorTier} from "../../shared/vault-simulator";
import "./VaultProjection.css";

type ProjectedWeapon={name:string;catalogName:string;tier:SimulatorTier;owned:boolean;masterwork:number;uninspected?:boolean;image:string|null};
const LEGACY_STORE="discordiny-vault-simulator-cosmodrome-v1";
const MOBILE="(max-width: 650px)";
function initialLayouts(source:string,names:readonly string[]):SimulatorLayouts{
  let saved:unknown=null,legacy:unknown=null;
  try{saved=JSON.parse(localStorage.getItem(simulatorLayoutKey(source))??"null");}catch{/* Storage is optional. */}
  try{if(source==="cosmodrome")legacy=JSON.parse(localStorage.getItem(LEGACY_STORE)??"null");}catch{/* Storage is optional. */}
  return readSharedSimulatorLayouts(saved,legacy,names);
}
type Drag={pointer:number;name:string;tier:SimulatorTier;dx:number;dy:number};
const WeaponHitOverlay=memo(function WeaponHitOverlay({hit,scan,uninspected,mirrored}:{hit:WeaponHitShape;scan:string;uninspected:boolean;mirrored:boolean}){
  // Match the navigation gradient (104 degrees, 260% width) in native SVG coordinates.
  const scanWidth=hit.width*2.6,angle=104*Math.PI/180,dx=Math.sin(angle),dy=-Math.cos(angle);
  const half=(scanWidth*Math.abs(dx)+hit.height*Math.abs(dy))/2;
  return <svg className="vault-projection-hit" viewBox={`0 0 ${hit.width} ${hit.height}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false"><path d={hit.path} fill="transparent" pointerEvents="fill"/>{uninspected&&<><defs><clipPath id={scan+"-clip"}><path d={hit.path}/></clipPath><linearGradient id={scan+"-gradient"} gradientUnits="userSpaceOnUse" x1={scanWidth/2-dx*half} y1={hit.height/2-dy*half} x2={scanWidth/2+dx*half} y2={hit.height/2+dy*half}><stop offset="42%" stopColor="#e9f4ff" stopOpacity="0"/><stop offset="47%" stopColor="#e9f4ff" stopOpacity=".10"/><stop offset="50%" stopColor="#e9f4ff" stopOpacity=".30"/><stop offset="53%" stopColor="#e9f4ff" stopOpacity=".10"/><stop offset="58%" stopColor="#e9f4ff" stopOpacity="0"/></linearGradient></defs><g clipPath={`url(#${scan}-clip)`} pointerEvents="none"><g transform={mirrored?`translate(${hit.width} 0) scale(-1 1)`:undefined} pointerEvents="none"><rect className="vault-projection-horizontal-shine" width={scanWidth} height={hit.height} fill={`url(#${scan}-gradient)`} pointerEvents="none"/></g></g></>}</svg>;
});

export default function VaultProjection<T extends ProjectedWeapon>({source,title,banner,weapons,selectedName,detail,detailAction,onSelect,onLook,onClose,canEditLayout=false}:{source:string;canEditLayout?:boolean;title:string;banner?:string;weapons:T[];selectedName:string|null;detail:ReactNode;detailAction?:ReactNode;onSelect:(weapon:T)=>void;onLook:(weapon:T)=>void;onClose:()=>void}){
  const shineId="vault-scan-"+useId().replace(/[^a-zA-Z0-9_-]/g,"");
  const normalWeapons=useMemo(()=>weapons.filter(weapon=>weapon.tier==="normal"),[weapons]);
  const adeptWeapons=useMemo(()=>weapons.filter(weapon=>weapon.tier==="adept"),[weapons]);
  const families=normalWeapons.map(weapon=>weapon.catalogName);
  const familyKey=JSON.stringify(families);
  const artKey=JSON.stringify(weapons.map(weapon=>weapon.name));
  const priorityWeapon=useRef(selectedName);priorityWeapon.current=selectedName;
  const [artworks,setArtworks]=useState<Record<string,SimulatorArt|null>>({});
  useLayoutEffect(()=>{
    // Acquire only the selected loot pool. Reusing the same URLs on return
    // restores both the decoded artwork and its exact alpha hit region.
    const names=JSON.parse(artKey) as string[];
    const priority=priorityWeapon.current;
    if(priority&&names.includes(priority)){names.splice(names.indexOf(priority),1);names.unshift(priority);}
    let alive=true,frame=0;
    let pending:Record<string,SimulatorArt|null>={};
    const flush=()=>{frame=0;if(!alive)return;const next=pending;pending={};setArtworks(old=>({...old,...next}));};
    const queue=(name:string,art:SimulatorArt|null)=>{
      if(!alive)return;
      pending[name]=art;
      if(!frame)frame=requestAnimationFrame(flush);
    };
    const initial:Record<string,SimulatorArt|null>={};
    const leases=names.map(name=>{
      const lease=simulatorArtCache.acquire(simulatorSvgUrl(source,name));
      if(lease.initial!==undefined)initial[name]=lease.initial;
      else lease.ready.then(art=>queue(name,art));
      return lease;
    });
    // Pin cached object URLs before rendering them. A previous pool's cleanup
    // may evict unpinned URLs; layout effects restore available art before paint.
    setArtworks(initial);
    return()=>{alive=false;cancelAnimationFrame(frame);for(const lease of leases)lease.release();};
  },[source,artKey]);
  const STORE=simulatorLayoutKey(source);
  const [editMode,setMoving]=useState(false);
  const moving=canEditLayout===true&&editMode;
  const [compact,setCompact]=useState(()=>window.matchMedia(MOBILE).matches);
  const [layouts,setLayouts]=useState(()=>initialLayouts(source,families));
  const latestLayouts=useRef(layouts);
  latestLayouts.current=layouts;
  const [selectedFamily,setSelectedFamily]=useState<string|null>(null);
  const [stageSize,setStageSize]=useState({width:0,height:0});
  const [hovered,setHovered]=useState<string|null>(null);
  const [dragging,setDragging]=useState<string|null>(null);
  const [failed,setFailed]=useState<Record<string,boolean>>({});
  const [hitShapes,setHitShapes]=useState<Record<string,{src:string;shape:WeaponHitShape|null}>>({});
  const stage=useRef<HTMLDivElement>(null);
  const backButton=useRef<HTMLButtonElement>(null);
  const selectedButton=useRef<HTMLButtonElement|null>(null);
  const drag=useRef<Drag|null>(null);
  const key=compact?"mobile":"desktop";
  const layout=layouts[key];
  const visible=useMemo(()=>[...normalWeapons,...adeptWeapons],[normalWeapons,adeptWeapons]);
  const slots=simulatorSlotSize(families.length,compact);
  const inspecting=visible.some(weapon=>weapon.name===selectedName);
  const complete=visible.length>0&&visible.every(weapon=>weapon.owned);
  const active=inspecting?undefined:visible.find(weapon=>weapon.name===hovered);
  const edited=visible.find(weapon=>weapon.catalogName===selectedFamily)??visible[0];
  const canvas=useMemo(()=>stageSize.width>0&&stageSize.height>0?stageSize:compact?{width:400,height:1000}:{width:1280,height:720},[stageSize,compact]);
  const sideBySide=!compact;
  const placement=(weapon:ProjectedWeapon):SimulatorPlacement=>layout[weapon.catalogName]??{x:50,y:50,rotation:0,mirrored:false,size:SIMULATOR_SIZE_DEFAULT};
  // Positions are stable between hover/inspection/masterwork changes. Only
  // a resize or an actual admin edit recomputes the collection geometry.
  const geometryByFamily=useMemo(()=>{
    const names=JSON.parse(familyKey) as string[];
    return new Map(names.map(name=>{
      const point=layout[name]??{x:50,y:50,rotation:0,mirrored:false,size:SIMULATOR_SIZE_DEFAULT};
      return [name,{
        normal:simulatorCombinedWeaponGeometry(point,canvas,compact,sideBySide,"normal",names.length),
        adept:simulatorCombinedWeaponGeometry(point,canvas,compact,sideBySide,"adept",names.length),
      }];
    }));
  },[familyKey,layout,canvas,compact,sideBySide]);
  const geometry=(weapon:ProjectedWeapon)=>geometryByFamily.get(weapon.catalogName)?.[weapon.tier]??simulatorCombinedWeaponGeometry(placement(weapon),canvas,compact,sideBySide,weapon.tier,families.length);
  const activeGeometry=active?geometry(active):null;
  const editedPlacement=edited?placement(edited):null;
  // Prefer inline text next to the silhouette; if rotation leaves too little
  // room on either side, place it above/below without clipping inside the banner.
  const tipSide=activeGeometry?(()=>{
    const {center,halfWidth}=activeGeometry;
    const left=(center.x-halfWidth)/100*canvas.width,right=(100-center.x-halfWidth)/100*canvas.width;
    if(Math.max(left,right)<132)return center.y>=50?"above":"below";
    return left>right?"left":"right";
  })():"right";
  useEffect(()=>{
    if(!inspecting)return;
    // A favorite may open an inspection directly from layout editing.
    setMoving(false);setDragging(null);drag.current=null;setHovered(null);
    backButton.current?.focus({preventScroll:true});
    const node=stage.current,rect=node?.getBoundingClientRect();
    if(node&&rect&&(rect.top<0||rect.top>window.innerHeight*.65))node.scrollIntoView({block:"start",behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
  },[inspecting]);
  useLayoutEffect(()=>{
    const node=stage.current;if(!node)return;
    const measure=(width:number,height:number)=>{
      width=Math.max(1,width);height=Math.max(1,height);
      setStageSize(old=>old.width===width&&old.height===height?old:{width,height});
      setCompact(width<=650);
    };
    measure(node.clientWidth,node.clientHeight);
    const observer=new ResizeObserver(entries=>{const rect=entries[0]?.contentRect;if(rect)measure(rect.width,rect.height);});observer.observe(node);
    return()=>observer.disconnect();
  },[inspecting]);
  useEffect(()=>{
    if(!canEditLayout)return;
    const save=()=>{try{localStorage.setItem(STORE,JSON.stringify(latestLayouts.current));}catch{/* Storage is optional. */}};
    window.addEventListener("pagehide",save);
    return()=>{save();window.removeEventListener("pagehide",save);};
  },[STORE,canEditLayout]);
  useEffect(()=>{
    if(!canEditLayout)return;
    const timer=window.setTimeout(()=>{try{localStorage.setItem(STORE,JSON.stringify(latestLayouts.current));}catch{/* Storage is optional. */}},180);
    return()=>window.clearTimeout(timer);
  },[layouts,STORE,canEditLayout]);
  function loadedArt(event:SyntheticEvent<HTMLImageElement>,name:string,fallback=false){
    const image=event.currentTarget,src=image.currentSrc||image.src;
    if(hitShapes[name]?.src===src)return;
    const sampled=sampleWeaponHitShape(image);
    // Fallback PNG cards are selectable only over their visible icon, even
    // if its external origin prevents extracting the alpha channel.
    const shape=sampled??(fallback?iconHitShape(image):null);
    setHitShapes(old=>({...old,[name]:{src,shape}}));
  }
  function failedArt(name:string){
    setFailed(old=>({...old,[name]:true}));
    setHitShapes(old=>{const next={...old};delete next[name];return next;});
    setHovered(old=>old===name?null:old);
  }
  function lookAtWeapon(weapon:T){
    setHovered(weapon.name);
    if(weapon.owned&&weapon.uninspected)startTransition(()=>onLook(weapon));
  }
  function cancelDrag(){drag.current=null;setDragging(null);}
  function closeDetail(restoreWeaponFocus:boolean){
    const target=(selectedButton.current?.dataset.weaponName===selectedName?selectedButton.current:null)??Array.from(stage.current?.querySelectorAll<HTMLButtonElement>(".vault-projection-weapon")??[]).find(button=>button.dataset.weaponName===selectedName);
    onClose();setHovered(null);selectedButton.current=null;
    // Return keyboard users to the weapon, but never re-select it on touch or pointer dismissal.
    window.requestAnimationFrame(()=>{
      if(restoreWeaponFocus&&target)target.focus({preventScroll:true});
      else stage.current?.focus({preventScroll:true});
    });
  }
  function move(name:string,point:{x:number;y:number},tier:SimulatorTier){
    if(!moving||!stage.current)return;
    const pane=simulatorVariantPane(canvas,sideBySide,tier);
    setLayouts(old=>{
      const previous=old[key][name];if(!previous)return old;
      const {center}=simulatorWeaponGeometry({...previous,...point},pane,compact,families.length);
      return {...old,[key]:{...old[key],[name]:{...previous,...center}}};
    });
  }
  function pointerDown(event:PointerEvent<HTMLButtonElement>,weapon:ProjectedWeapon){
    if(!moving||drag.current||event.button!==0||!stage.current)return;
    setSelectedFamily(weapon.catalogName);
    const box=event.currentTarget.getBoundingClientRect();
    drag.current={pointer:event.pointerId,name:weapon.catalogName,tier:weapon.tier,dx:event.clientX-box.left-box.width/2,dy:event.clientY-box.top-box.height/2};
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(weapon.name);
    event.preventDefault();
  }
  function pointerMove(event:PointerEvent<HTMLButtonElement>){
    const current=drag.current,node=stage.current;
    if(!moving||!current||current.pointer!==event.pointerId||!node)return;
    const rect=node.getBoundingClientRect();
    const pane=simulatorVariantPane(canvas,sideBySide,current.tier);
    move(current.name,{x:(event.clientX-rect.left-node.clientLeft-pane.x-current.dx)/pane.width*100,y:(event.clientY-rect.top-node.clientTop-pane.y-current.dy)/pane.height*100},current.tier);
  }
  function finish(event:PointerEvent<HTMLButtonElement>){
    if(drag.current?.pointer!==event.pointerId)return;
    cancelDrag();
    if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
  }
  function reset(){
    if(!moving)return;
    cancelDrag();setHovered(null);setLayouts(old=>({...old,[key]:defaultSimulatorLayout(compact,families)}));
  }
  function exportLayouts(){
    if(!moving)return;
    const saved:Record<string,unknown>={};
    for(const pool of SIMULATOR_SOURCES){
      try{const value=JSON.parse(localStorage.getItem(simulatorLayoutKey(pool))??"null");if(value&&typeof value==="object")saved[pool]=value;}catch{/* Skip invalid local layouts. */}
    }
    saved[source]=latestLayouts.current;
    const file=new Blob([JSON.stringify({version:1,layouts:saved},null,2)],{type:"application/json"});
    const url=URL.createObjectURL(file),link=document.createElement("a");
    link.href=url;link.download="discordiny-vault-layouts.json";document.body.append(link);link.click();link.remove();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function orient(changes:Partial<Pick<SimulatorPlacement,"rotation"|"mirrored"|"size">>){
    if(!moving||!edited)return;
    const name=edited.catalogName;
    cancelDrag();
    setLayouts(old=>{
      const next={...old[key][name],...changes};
      next.rotation=normalizeSimulatorRotation(next.rotation);
      next.size=normalizeSimulatorSize(next.size);
      const {center}=simulatorWeaponGeometry(next,simulatorVariantPane(canvas,sideBySide,edited.tier),compact,families.length);
      return {...old,[key]:{...old[key],[name]:{...next,...center}}};
    });
  }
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
        <filter id="vault-projection-gold" x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
          <feMorphology in="SourceAlpha" operator="dilate" radius="2" result="expanded"/>
          <feComposite in="expanded" in2="SourceAlpha" operator="out" result="edge"/>
          <feFlood floodColor="#ffd878" result="gold"/>
          <feComposite in="gold" in2="edge" operator="in" result="outline"/>
          <feGaussianBlur in="outline" stdDeviation="3" result="glow"/>
          <feMerge><feMergeNode in="glow"/><feMergeNode in="outline"/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
        <filter id="vault-projection-gold-progress" x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
          <feMorphology in="SourceAlpha" operator="dilate" radius="2" result="expanded"/>
          <feComposite in="expanded" in2="SourceAlpha" operator="out" result="edge"/>
          <feFlood floodColor="#ffd878" result="gold"/>
          <feComposite in="gold" in2="edge" operator="in" result="outline"/>
          <feGaussianBlur in="outline" stdDeviation="3" result="glow"/>
          <feMerge><feMergeNode in="glow"/><feMergeNode in="outline"/></feMerge>
        </filter>
      </defs>
    </svg>
    <div className="vault-projection-controls">
      <div className="vault-projection-title"><h2>{title}</h2><p>{visible.filter(w=>w.owned).length} / {visible.length} obtained · {visible.filter(w=>w.owned&&w.masterwork>=SIMULATOR_MAX_MASTERWORK).length} masterworked</p></div>
    </div>
    {moving&&<div className="vault-projection-transform" aria-label="Weapon layout controls">
      {moving&&<button type="button" className="vault-projection-reset" onClick={reset}>Reset layout</button>}
      <button type="button" onClick={exportLayouts} title="Export saved positions for all configured loot pools">Export layouts</button>
      <label className="vault-projection-transform-name"><small>SELECTED WEAPON FAMILY</small><select aria-label="Select weapon to edit" value={edited?.catalogName??""} onChange={event=>{cancelDrag();setSelectedFamily(event.target.value);}}>{!edited&&<option value="">Select a weapon</option>}{families.map(name=><option key={name} value={name}>{name}</option>)}</select></label>
      {editedPlacement&&<><div className="vault-projection-rotation"><button type="button" aria-label="Rotate left 15 degrees" onClick={()=>orient({rotation:editedPlacement.rotation-15})}>↶ 15°</button><label><span>Rotation</span><input aria-label="Weapon rotation" type="range" min={0} max={359} step={1} value={editedPlacement.rotation} onChange={event=>orient({rotation:Number(event.target.value)})}/></label><div className="vault-projection-angle"><input aria-label="Rotation angle in degrees" type="number" min={-359} max={359} value={editedPlacement.rotation} onChange={event=>orient({rotation:Number(event.target.value)})}/><span>°</span></div><button type="button" aria-label="Rotate right 15 degrees" onClick={()=>orient({rotation:editedPlacement.rotation+15})}>15° ↷</button></div><button type="button" aria-pressed={editedPlacement.mirrored} onClick={()=>orient({mirrored:!editedPlacement.mirrored})}>↔ Mirror</button><button type="button" disabled={!editedPlacement.rotation&&!editedPlacement.mirrored} onClick={()=>orient({rotation:0,mirrored:false})}>Reset orientation</button><div className="vault-projection-size">
        <button type="button" aria-label="Decrease weapon size by 5%" disabled={editedPlacement.size<=SIMULATOR_SIZE_MIN} onClick={()=>orient({size:editedPlacement.size-5})}>−</button>
        <label><span>Weapon size</span><input aria-label="Weapon size percentage" type="range" min={SIMULATOR_SIZE_MIN} max={SIMULATOR_SIZE_MAX} step={1} value={editedPlacement.size} onChange={event=>orient({size:Number(event.target.value)})}/></label>
        <output aria-label="Selected size" className="vault-projection-size-value">{editedPlacement.size}%</output>
        <button type="button" aria-label="Increase weapon size by 5%" disabled={editedPlacement.size>=SIMULATOR_SIZE_MAX} onClick={()=>orient({size:editedPlacement.size+5})}>+</button>
        <button type="button" disabled={editedPlacement.size===SIMULATOR_SIZE_DEFAULT} onClick={()=>orient({size:SIMULATOR_SIZE_DEFAULT})}>Reset size</button>
      </div></>}
    </div>}
    <div ref={stage} tabIndex={-1} className={"vault-projection-stage combined"+(sideBySide?" side-by-side":" stacked")+(moving?" editing":"")+(inspecting?" inspecting":"")+(complete?" collection-complete":"")+(compact?" compact":"")+(canEditLayout&&!inspecting?" layout-editable":"")} aria-label={title+" Normal and Adept weapon display"} onKeyDown={event=>{if(inspecting&&event.key==="Escape"){event.preventDefault();closeDetail(true);}}} style={{"--projection-rows":slots.rows,"--variant-header":SIMULATOR_PANE_HEADER+"px",backgroundImage:banner?`linear-gradient(180deg,rgba(8,13,20,.17),rgba(8,13,20,.31) 62%,rgba(8,13,20,.6)),url("${banner}")`:undefined} as CSSProperties}>
      {canEditLayout&&!inspecting&&<button type="button" className="vault-projection-move" aria-pressed={moving} onClick={()=>{if(!canEditLayout)return;cancelDrag();setHovered(null);onClose();setMoving(!moving);if(!moving)setSelectedFamily(old=>visible.some(weapon=>weapon.catalogName===old)?old:visible[0]?.catalogName??null);}}>{moving?"Done editing":"Move / resize"}</button>}
      {(["normal","adept"] as const).map(variant=>{
        const group=variant==="normal"?normalWeapons:adeptWeapons;
        const obtained=group.filter(w=>w.owned).length;
        return <div key={variant} className={"vault-projection-variant-zone "+variant}><div className="vault-projection-variant-heading"><strong>{variant==="normal"?"Normal": "Adept"}</strong><small>{obtained}/{group.length} obtained</small></div></div>;
      })}
      {visible.map((weapon,index)=>{
        const point=placement(weapon),shape=geometry(weapon),art=artworks[weapon.name],missing=art===null||failed[weapon.name],selected=moving?edited?.catalogName===weapon.catalogName:hovered===weapon.name;
        const summary=weapon.owned?`Masterwork ${weapon.masterwork}/${SIMULATOR_MAX_MASTERWORK}`:"Not obtained";
        const focused=inspecting&&weapon.name===selectedName,mastered=weapon.owned&&weapon.masterwork>=SIMULATOR_MAX_MASTERWORK;
        const hit=(!missing?art?.shape:null)??hitShapes[weapon.name]?.shape;
        const focus=simulatorFocusTransform(shape,canvas,compact,hit?hit.width/hit.height:undefined);
        const artSrc=missing?weapon.image:art?.src;
        const masterworkProgress=weapon.owned?Math.min(1,Math.max(0,weapon.masterwork/SIMULATOR_MAX_MASTERWORK)):0;
        const scan=shineId+"-"+index;
        return <button type="button" key={weapon.name} data-weapon-name={weapon.name} className={"vault-projection-weapon"+(selected?" selected":"")+(dragging===weapon.name?" dragging":"")+(!weapon.owned?" locked":"")+(missing?" missing":"")+(mastered?" mastered":"")+(focused?" inspected":"")+(weapon.uninspected?" uninspected":"")}
          style={{"--weapon-width":shape.width+"%","--weapon-height":shape.height+"%","--weapon-x":shape.center.x+"%","--weapon-y":shape.center.y+"%","--weapon-half-width":shape.halfWidth+"%","--weapon-half-height":shape.halfHeight+"%","--weapon-rotation":point.rotation+"deg","--weapon-mirror":point.mirrored?-1:1,"--weapon-scale":shape.scale,"--weapon-focus-x":focus.x+"%","--weapon-focus-y":focus.y+"%","--weapon-focus-scale":focus.scale} as CSSProperties}
          tabIndex={inspecting?-1:0} aria-hidden={inspecting||undefined} aria-label={weapon.name+", "+summary+(weapon.uninspected?", uninspected":"")+(moving?", use arrow keys to move":"")} onFocus={event=>{if(inspecting)return;if(moving)setSelectedFamily(weapon.catalogName);else if(event.currentTarget.matches(":focus-visible"))lookAtWeapon(weapon);}} onBlur={()=>setHovered(old=>old===weapon.name?null:old)}
          onPointerEnter={event=>{if(event.pointerType==="mouse"&&!moving&&!inspecting)lookAtWeapon(weapon);}} onPointerLeave={event=>{if(event.pointerType==="mouse")setHovered(old=>old===weapon.name?null:old);}}
          onPointerDown={event=>pointerDown(event,weapon)} onPointerMove={moving?pointerMove:undefined} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
          onClick={event=>{if(inspecting)return;if(!moving){selectedButton.current=event.currentTarget;setHovered(null);onSelect(weapon);}else setSelectedFamily(weapon.catalogName);}} onKeyDown={event=>{
            if(!moving)return;
            const directions:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
            const delta=directions[event.key];if(!delta)return;
            event.preventDefault();const step=event.shiftKey?5:1;move(weapon.catalogName,{x:shape.localCenter.x+delta[0]*step,y:shape.localCenter.y+delta[1]*step},weapon.tier);
          }}>
          {missing&&!weapon.image?<span className="vault-projection-placeholder">{weapon.name}</span>:<span className="vault-projection-art">
            {missing?<img src={weapon.image!} alt="" draggable={false} decoding="async" onLoad={event=>loadedArt(event,weapon.name,true)} onError={fallbackWeaponIconOnError}/>:artSrc?<img src={artSrc} alt="" draggable={false} decoding="async" onLoad={art?.shape?undefined:event=>loadedArt(event,weapon.name)} onError={()=>failedArt(weapon.name)}/>:null}
            {hit?.path&&masterworkProgress>0&&!mastered&&<span className="vault-projection-gold-progress" aria-hidden="true" style={{"--masterwork-cut":weaponOutlineCut(hit,masterworkProgress,point.mirrored),"--masterwork-aspect":hit.width/hit.height} as CSSProperties}><img src={artSrc??undefined} alt="" draggable={false}/></span>}
            {hit?.path&&<WeaponHitOverlay hit={hit} scan={scan} uninspected={Boolean(weapon.uninspected)} mirrored={point.mirrored}/>}
          </span>}
          {missing&&<span className="vault-projection-missing">SVG unavailable</span>}
        </button>;
      })}
      {visible.length>0&&visible.every(weapon=>artworks[weapon.name]===undefined)&&<span className="vault-projection-loading" role="status">Loading weapons…</span>}
      {!moving&&active&&activeGeometry&&<div key={active.name} className={"vault-projection-tooltip "+tipSide+(active.owned&&active.masterwork>=SIMULATOR_MAX_MASTERWORK?" mastered":"")} role="status" style={{"--tip-x":activeGeometry.center.x+"%","--tip-y":activeGeometry.center.y+"%","--tip-half-width":activeGeometry.halfWidth+"%","--tip-half-height":activeGeometry.halfHeight+"%"} as CSSProperties}>
        <strong>{active.name}</strong>
        {active.owned?<><small>{active.masterwork>=SIMULATOR_MAX_MASTERWORK?"FULLY MASTERWORKED":`MASTERWORK ${active.masterwork} / ${SIMULATOR_MAX_MASTERWORK}`}</small><div className="vault-projection-progress"><i style={{width:Math.min(100,active.masterwork/SIMULATOR_MAX_MASTERWORK*100)+"%"}}/></div></>:<small>NOT OBTAINED · Click to unlock</small>}
      </div>}
      {inspecting&&<section className="vault-projection-detail" aria-label={selectedName+" details"}>
        <button ref={backButton} type="button" className="vault-projection-detail-back" onClick={event=>closeDetail(event.detail===0)}>‹ All weapons</button>
        {detailAction}<div className="vault-projection-detail-content">{detail}</div>
      </section>}
      {moving&&<div className="vault-projection-grid" aria-hidden="true"/>}
    </div>

  </section>;
}
