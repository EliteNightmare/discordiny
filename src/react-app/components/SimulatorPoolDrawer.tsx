import {useCallback,useEffect,useLayoutEffect,useRef,useState} from "react";
import {VAULT_CATEGORIES,type VaultActivity,type VaultCategory} from "../data/vaultCategories";
import {simulatorCountUninspectedSources} from "../../shared/vault-simulator";
import "./SimulatorPoolDrawer.css";

type SourceProgress={normal:{owned:number;total:number;maxed:number};adept:{owned:number;total:number;maxed:number}};
type Props={
  category:VaultCategory;
  activeGroup:string|null;
  activitySlug?:string;
  sourceProgress:Readonly<Record<string,SourceProgress>>;
  uninspectedCounts:ReadonlyMap<string,number>;
  onChoose:(category:VaultCategory,activity?:VaultActivity)=>void;
};
const MOBILE="(max-width: 999px)";
const categorySources=(category:VaultCategory)=>category.directSource?[category.directSource]:(category.activities??[]).map(activity=>activity.weaponSource);
const categoryGroups=(category:VaultCategory)=>[...new Set((category.activities??[]).map(activity=>activity.group).filter((group):group is string=>Boolean(group)))];

function NewCount({count}:{count:number}){
  const label=count+" unviewed weapon"+(count===1?"":"s");
  return <span className="simulator-uninspected-marker" role="img" aria-label={label} title={label}>{count}</span>;
}

/** A mobile-only, top-layer drawer. Browsing a category/group is local to
 * the drawer: the live projection only switches when a loot pool is chosen. */
export default function SimulatorPoolDrawer({category,activeGroup,activitySlug,sourceProgress,uninspectedCounts,onChoose}:Props){
  const dialog=useRef<HTMLDialogElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const scroll=useRef<HTMLDivElement>(null);
  const title=useRef<HTMLHeadingElement>(null);
  const savedOverflow=useRef<string|null>(null);
  const [open,setOpen]=useState(false);
  const [browseCategory,setBrowseCategory]=useState<VaultCategory|null>(null);
  const [browseGroup,setBrowseGroup]=useState<string|null>(null);
  const groups=browseCategory?categoryGroups(browseCategory):[];
  const showingGroups=groups.length>0&&browseGroup===null;
  const activities=browseCategory?.activities?.filter(activity=>!groups.length||activity.group===browseGroup)??[];
  const newTotal=simulatorCountUninspectedSources(uninspectedCounts,VAULT_CATEGORIES.flatMap(categorySources));

  const unlockScroll=useCallback(()=>{
    if(savedOverflow.current!==null){
      document.body.style.overflow=savedOverflow.current;
      savedOverflow.current=null;
    }
  },[]);
  const close=useCallback(()=>{
    if(dialog.current?.open)dialog.current.close();
    unlockScroll();
    setOpen(false);
  },[unlockScroll]);
  useEffect(()=>{
    const query=window.matchMedia(MOBILE);
    const resize=()=>{if(!query.matches)close();};
    query.addEventListener("change",resize);
    return()=>{query.removeEventListener("change",resize);unlockScroll();};
  },[close,unlockScroll]);
  useLayoutEffect(()=>{
    if(!open)return;
    scroll.current?.scrollTo({top:0,behavior:"instant"});
    title.current?.focus({preventScroll:true});
  },[open,browseCategory,browseGroup]);

  function openDrawer(){
    if(!window.matchMedia(MOBILE).matches||!dialog.current||dialog.current.open)return;
    setBrowseCategory(null);setBrowseGroup(null);
    dialog.current.showModal();
    savedOverflow.current=document.body.style.overflow;
    document.body.style.overflow="hidden";
    setOpen(true);
  }
  function choose(next:VaultCategory,activity?:VaultActivity){
    close();
    onChoose(next,activity);
  }
  function showCategory(next:VaultCategory){
    if(next.directSource){choose(next);return;}
    if(next.activities?.length===1&&!next.activities[0].group){choose(next,next.activities[0]);return;}
    setBrowseCategory(next);setBrowseGroup(null);
  }
  function goBack(){
    if(browseGroup!==null)setBrowseGroup(null);
    else setBrowseCategory(null);
  }
  function row(name:string,sources:string[],selected:boolean,action:()=>void,branch:boolean){
    const unique=[...new Set(sources.map(source=>source.toLowerCase()))];
    const totals=unique.reduce((sum,source)=>{
      const progress=sourceProgress[source];
      if(progress){
        sum.owned+=progress.normal.owned+progress.adept.owned;
        sum.total+=progress.normal.total+progress.adept.total;
        sum.maxed+=progress.normal.maxed+progress.adept.maxed;
      }
      return sum;
    },{owned:0,total:0,maxed:0});
    const newCount=simulatorCountUninspectedSources(uninspectedCounts,unique);
    const complete=totals.total>0&&totals.owned>=totals.total;
    const mastered=complete&&totals.maxed>=totals.total;
    return <button key={name} type="button" className={"simulator-pool-row"+(selected?" selected":"")+(mastered?" mastered":complete?" complete":"")+(newCount>0?" has-uninspected":"")} aria-current={selected?"page":undefined} onClick={action}>
      <span className="simulator-pool-row-label"><strong>{name}</strong>{totals.total>0&&<small>{complete?`${totals.maxed}/${totals.total} MAXED`:`${totals.owned}/${totals.total} UNLOCKED`}</small>}</span>
      {newCount>0&&<NewCount count={newCount}/>}
      {branch&&<span className="simulator-pool-chevron" aria-hidden="true">›</span>}
      {!branch&&selected&&<span className="simulator-pool-chevron" aria-hidden="true">✓</span>}
    </button>;
  }
  return <>
    <button ref={trigger} type="button" className={"simulator-mobile-pool-trigger"+(newTotal>0?" has-uninspected":"")} aria-haspopup="dialog" aria-controls="simulator-pool-drawer" aria-expanded={open} onClick={openDrawer}>
      <span className="simulator-pool-menu-icon" aria-hidden="true"><i/><i/><i/></span><strong>Loot pools</strong><span className="simulator-pool-trigger-category">{category.name}</span>{newTotal>0&&<NewCount count={newTotal}/>}<span className="simulator-pool-chevron" aria-hidden="true">›</span>
    </button>
    <dialog ref={dialog} id="simulator-pool-drawer" className="simulator-pool-drawer" aria-labelledby="simulator-pool-title" onCancel={event=>{event.preventDefault();close();}} onClose={()=>{if(dialog.current?.open)return;unlockScroll();setOpen(false);if(window.matchMedia(MOBILE).matches)trigger.current?.focus({preventScroll:true});}} onClick={event=>{
      if(event.target!==event.currentTarget)return;
      const rect=event.currentTarget.getBoundingClientRect();
      if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)close();
    }}>
      <header className="simulator-pool-drawer-header"><h2 id="simulator-pool-title">Loot pools</h2><button type="button" className="simulator-pool-close" aria-label="Close loot pools" onClick={close}>×</button></header>
      <div className="simulator-pool-view">
        {browseCategory&&<button type="button" className="simulator-pool-back" onClick={goBack} aria-label={browseGroup?"Back to activity types":"Back to categories"}>‹ Back</button>}
        <h3 ref={title} tabIndex={-1}>{browseGroup??browseCategory?.name??"Categories"}</h3>
      </div>
      <div ref={scroll} className="simulator-pool-menu-scroll">
        {open&&(!browseCategory?VAULT_CATEGORIES.map(next=>row(next.name,categorySources(next),category.slug===next.slug,()=>showCategory(next),!next.directSource&&next.activities?.length!==1)):
          showingGroups?groups.map(group=>row(group,(browseCategory.activities??[]).filter(activity=>activity.group===group).map(activity=>activity.weaponSource),category.slug===browseCategory.slug&&activeGroup===group,()=>setBrowseGroup(group),true)):
          activities.length?activities.map(activity=>row(activity.name,[activity.weaponSource],category.slug===browseCategory.slug&&activitySlug===activity.slug,()=>choose(browseCategory,activity),false)):
          <p className="simulator-pool-empty">No loot pools available.</p>)}
      </div>
    </dialog>
  </>;
}
