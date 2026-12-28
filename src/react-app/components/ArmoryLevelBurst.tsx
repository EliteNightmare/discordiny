import type {CSSProperties} from "react";
import "./ArmoryLevelBurst.css";

// Decorative, one-shot effects only: no progress changes, timers or randomness.
const SPARKS=Array.from({length:20},(_,i)=>{
  const angle=Math.PI*(.09+.82*((i*7)%20)/19);
  const distance=65+(i%5)*24;
  return {
    "--spark-x":Math.cos(angle)*distance+"px",
    "--spark-y":-Math.sin(angle)*distance+"px",
    "--spark-turn":(i%2?-1:1)*(35+i*13)+"deg",
    "--spark-delay":i%4*22+"ms",
    "--spark-size":(i%3+2)+"px",
  } as CSSProperties;
});
export default function ArmoryLevelBurst({rarity,compact=false}:{rarity:number;compact?:boolean}){
  return <div className={"armory-level-burst"+(compact?" armory-level-burst-compact":"")} data-rarity={rarity} aria-hidden="true">
    <div className="armory-burst-halo"/>
    <div className="armory-burst-floor"/>
    <div className="armory-burst-rays"/>
    <div className="armory-burst-column"/>
    <div className="armory-burst-shockwave"/>
    <div className="armory-burst-spark-field">{SPARKS.slice(0,compact?12:20).map((style,i)=><i key={i} style={style}/>)}</div>
    <div className="armory-burst-glyph"><span/><span/><i/></div>
    <div className="armory-burst-ring"/>
  </div>;
}
