import { fallbackWeaponIconOnError } from "../lib/weaponIcons";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./FeedWeaponIcon.css";

export default function FeedWeaponIcon({name, adept, image}: {name:string; adept?:boolean; image?:string | null}) {
  const trigger=useRef<HTMLButtonElement>(null);
  const tooltip=useRef<HTMLDivElement>(null);
  const [position,setPosition]=useState<{left:number;top:number}|null>(null);
  const label=name+(adept&&!/\((adept|timelost|harrowed)\)/i.test(name)?" (Adept)":"");
  function show(){
    const rect=trigger.current?.getBoundingClientRect();
    if(rect)setPosition({left:Math.max(8,Math.min(rect.left,window.innerWidth-228)),top:rect.bottom+8});
  }
  useEffect(()=>{
    if(!position)return;
    const layer=tooltip.current;
    if(layer && typeof layer.showPopover==="function" && !layer.matches(":popover-open")) layer.showPopover();
    const close=()=>setPosition(null);
    const outside=(e:PointerEvent)=>{if(!trigger.current?.contains(e.target as Node))close();};
    const key=(e:KeyboardEvent)=>{if(e.key==="Escape")close();};
    document.addEventListener("pointerdown",outside);
    document.addEventListener("keydown",key);
    window.addEventListener("scroll",close,true);
    window.addEventListener("resize",close);
    return ()=>{document.removeEventListener("pointerdown",outside);document.removeEventListener("keydown",key);window.removeEventListener("scroll",close,true);window.removeEventListener("resize",close);};
  },[position]);
  return <span className="feed-weapon-preview">
    <button ref={trigger} type="button" className="feed-weapon-trigger" aria-label={label} aria-expanded={!!position}
      onPointerEnter={e=>{if(e.pointerType==="mouse")show();}} onPointerLeave={e=>{if(e.pointerType==="mouse")setPosition(null);}}
      onFocus={e=>{if(e.currentTarget.matches(":focus-visible"))show();}} onBlur={()=>setPosition(null)}
      onClick={()=>{if(window.matchMedia("(hover: hover) and (pointer: fine)").matches)show();else if(position)setPosition(null);else show();}}>
      {image?<img src={image} onError={fallbackWeaponIconOnError} alt="" />:<span aria-hidden="true">◇</span>}
    </button>
    {position&&createPortal(<div ref={tooltip} popover="manual" className="feed-weapon-tooltip" role="tooltip" style={{margin:0,right:"auto",bottom:"auto",left:position.left,top:position.top,transform:position.top>window.innerHeight-100?"translateY(calc(-100% - 40px))":undefined}}>{image&&<img src={image} onError={fallbackWeaponIconOnError} alt="" />}<strong>{label}</strong></div>,trigger.current?.closest("dialog")??document.body)}
  </span>;
}
