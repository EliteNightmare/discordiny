import { useEffect, useRef, useState } from "react";
import TopBar from "../components/TopBar";
import "./Profile.css";
import "./Armory.css";

const ARMORY_CLASSES = ["Hunter", "Warlock", "Titan"] as const;
const ARMORY_CLASS_ITEMS = ["Cloak", "Bond", "Mark"] as const;
function ArmoryPreview() {
  const [active, setActive] = useState(0);
  const touch = useRef<{x:number;y:number} | null>(null);
  const move = (delta:number) => setActive(index => (index + delta + 3) % 3);
  return <section className="profile-block armory-preview">
    <div className="profile-block-header"><div><div className="profile-eyebrow">ARMORY</div><h2>Armor Sets</h2></div><span className="profile-chip">PREVIEW</span></div>
    <div className="armory-classes" onTouchStart={e => {touch.current={x:e.touches[0].clientX,y:e.touches[0].clientY};}} onTouchCancel={() => {touch.current=null;}} onTouchEnd={e => {
      const start=touch.current; touch.current=null;
      if (!start) return;
      const dx=e.changedTouches[0].clientX-start.x, dy=e.changedTouches[0].clientY-start.y;
      if (Math.abs(dx)>40 && Math.abs(dx)>Math.abs(dy)*1.3) move(dx<0?1:-1);
    }}>
      {ARMORY_CLASSES.map((cls,index) => <div key={cls} className={"armory-class"+(active===index?" armory-active":"")}>
        <div className="armory-class-heading"><strong>{cls}</strong><small>RANK 1 · COSMODROME</small></div>
        <div className="armory-pieces">{["helmet","arms","chest","legs","class"].map((slot,i) => {
          const label=["Helmet","Arms","Chestpiece","Legs",ARMORY_CLASS_ITEMS[index]][i];
          return <div className="armory-piece" key={slot}><div className="armory-icon"><img src={`https://assets.discordiny.com/armoury/cosmodrome/${cls.toLowerCase()}_${slot}.png`} alt={label} draggable={false} onError={e=>{e.currentTarget.style.visibility="hidden";}} /></div><small>{label}</small></div>;
        })}</div>
      </div>)}
    </div>
    <nav className="armory-controls" aria-label="Armory classes"><button type="button" aria-label="Previous class" onClick={()=>move(-1)}>‹</button>{ARMORY_CLASSES.map((cls,index)=><button type="button" key={cls} aria-pressed={active===index} onClick={()=>setActive(index)}>{cls}</button>)}<button type="button" aria-label="Next class" onClick={()=>move(1)}>›</button></nav>
  </section>;
}


export default function Armory() {
  useEffect(() => { const previous = document.title; document.title = "Armory | Discordiny"; return () => { document.title = previous; }; }, []);
  return <div className="profile-screen"><TopBar/><main className="profile-page profile-page-static"><div className="armory-page"><ArmoryPreview /></div></main></div>;
}
