import { useState } from "react";
import "./FeedWeaponIcon.css";

export default function FeedWeaponIcon({name, adept, image}: {name:string; adept?:boolean; image?:string | null}) {
  const [open,setOpen]=useState(false);
  const label=name+(adept&&!/\((adept|timelost|harrowed)\)/i.test(name)?" (Adept)":"");
  return <span className="feed-weapon-preview" data-open={open}>
    <button type="button" className="feed-weapon-trigger" aria-label={label} aria-expanded={open} onClick={()=>setOpen(v=>!v)} onBlur={()=>setOpen(false)} onKeyDown={e=>{if(e.key==="Escape")setOpen(false);}}>
      {image?<img src={image} alt="" />:<span aria-hidden="true">◇</span>}
    </button>
    <span className="feed-weapon-tooltip" role="tooltip">{image&&<img src={image} alt="" />}<strong>{label}</strong></span>
  </span>;
}
