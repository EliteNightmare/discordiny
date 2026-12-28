import {useEffect,useId,useLayoutEffect,useRef,useState,type ReactNode} from "react";
import {createPortal} from "react-dom";
import "./DirectorTooltip.css";

// Render within the nearest modal's top layer; otherwise escape clipped cards.
export default function DirectorTooltip({children,content,className="",focusable=false}:{children:ReactNode;content:ReactNode;className?:string;focusable?:boolean}){
  const anchor=useRef<HTMLSpanElement>(null),panel=useRef<HTMLSpanElement>(null),closeTimer=useRef<number|undefined>(undefined);
  const id=useId(),[open,setOpen]=useState(false);
  const [position,setPosition]=useState<{left:number;top:number}|null>(null);
  const show=()=>{window.clearTimeout(closeTimer.current);setOpen(true);};
  const hide=()=>{window.clearTimeout(closeTimer.current);closeTimer.current=window.setTimeout(()=>{setOpen(false);setPosition(null);},150);};
  useEffect(()=>()=>window.clearTimeout(closeTimer.current),[]);
  // Touch has no persistent hover. Keep a tapped hint visible until the
  // player taps elsewhere, without opening it during a swipe.
  useEffect(()=>{
    if(!open)return;
    const dismiss=(e:PointerEvent)=>{
      if(e.target instanceof Node&&(anchor.current?.contains(e.target)||panel.current?.contains(e.target)))return;
      window.clearTimeout(closeTimer.current);setOpen(false);setPosition(null);
    };
    document.addEventListener("pointerdown",dismiss);
    return()=>document.removeEventListener("pointerdown",dismiss);
  },[open]);
  useLayoutEffect(()=>{
    if(!open)return;
    const place=()=>{
      if(!anchor.current||!panel.current)return;
      const a=anchor.current.getBoundingClientRect(),p=panel.current.getBoundingClientRect();
      if(a.bottom<0||a.top>window.innerHeight){setOpen(false);return;}
      const left=Math.max(8,Math.min(window.innerWidth-p.width-8,a.left+(a.width-p.width)/2));
      const top=a.bottom+8+p.height<=window.innerHeight-8? a.bottom+8 : Math.max(8,a.top-p.height-8);
      setPosition({left,top});
    };
    place();
    window.addEventListener("resize",place);window.addEventListener("scroll",place,true);
    const observer=new ResizeObserver(place);observer.observe(panel.current!);
    return()=>{observer.disconnect();window.removeEventListener("resize",place);window.removeEventListener("scroll",place,true);};
  },[open]);
  return <span ref={anchor} className={"director-tooltip-trigger "+className} tabIndex={focusable?0:undefined} aria-describedby={open?id:undefined}
    onPointerEnter={e=>{if(e.pointerType!=="touch")show();}} onPointerLeave={e=>{if(e.pointerType!=="touch")hide();}}
    onPointerUp={e=>{if(e.pointerType==="touch")show();}} onFocus={show} onBlur={hide}
    onKeyDown={e=>{if(e.key==="Escape"&&open){e.stopPropagation();setOpen(false);setPosition(null);}}}>
    {children}
    {open&&createPortal(<span id={id} role="tooltip" ref={panel} className="director-tooltip-panel"
      onPointerEnter={e=>{if(e.pointerType!=="touch")show();}} onPointerLeave={e=>{if(e.pointerType!=="touch")hide();}} style={position??{visibility:"hidden",left:0,top:0}}>{content}</span>,anchor.current?.closest("dialog")??document.body)}
  </span>;
}
export function InfoHint({label,children}:{label:string;children:ReactNode}){
  return <DirectorTooltip className="director-info-hint" content={children} focusable><span className="director-info-symbol" aria-label={label}>i</span></DirectorTooltip>;
}
export function CompletedActivitiesHint({names,children}:{names:readonly string[];children:ReactNode}){
  return <DirectorTooltip focusable className="director-objective-hint" content={names.length?<span className="director-tooltip-list">{[...new Set(names)].map(name=><span key={name}>{name}</span>)}</span>:<span>No completions yet.</span>}>{children}</DirectorTooltip>;
}
