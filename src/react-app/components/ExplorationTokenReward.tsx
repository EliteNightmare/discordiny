import {explorationWeaponTokens} from "../../shared/exploration-rewards";
import {getUiIcon} from "../lib/uiIcons";
import "./ExplorationTokenReward.css";

export default function ExplorationTokenReward({elapsedSeconds}:{elapsedSeconds:number}){
  const count=explorationWeaponTokens(elapsedSeconds);
  const title="1 guaranteed Weapon Token for every full 4 hours of exploration. Claiming resets the timer; partial blocks do not carry over.";
  return <span className={"exploration-token-reward"+(count>0?" ready":"")} title={title}
    aria-label={`${count} Weapon Token${count===1?"":"s"} ready. ${title}`}>
    <img src={getUiIcon("currencies/weapon-token.png")} alt=""/>
    <b>{count}</b><span>Token{count===1?"":"s"} ready</span>
  </span>;
}
