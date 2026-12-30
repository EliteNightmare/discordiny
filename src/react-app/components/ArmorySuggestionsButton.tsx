import {useState} from "react";
import {createPortal} from "react-dom";
import type {ArmoryObjectiveOverview} from "../../shared/armory-objectives";
import {getUiIcon} from "../lib/uiIcons";
import ArmoryObjectivePlanner from "./ArmoryObjectivePlanner";
import "./ArmoryObjectivePlanner.css";

const ignoreOverview=(_data:ArmoryObjectiveOverview)=>{};

export default function ArmorySuggestionsButton({onOverview=ignoreOverview}:{onOverview?:(data:ArmoryObjectiveOverview)=>void}){
  const [open,setOpen]=useState(false);
  return <>
    <button type="button" className="armory-objective-open" aria-haspopup="dialog" onClick={()=>setOpen(true)}>
      <img src={getUiIcon("general/armor.png")} alt=""/>
      <span>ARMORY SUGGESTIONS</span><span className="armory-suggestions-arrow" aria-hidden="true">›</span>
    </button>
    {open&&createPortal(<ArmoryObjectivePlanner onClose={()=>setOpen(false)} onOverview={onOverview}/>,document.body)}
  </>;
}
