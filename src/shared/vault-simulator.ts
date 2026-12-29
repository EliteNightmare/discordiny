import {VAULT_CATEGORIES} from "./vault-categories.ts";
import {WEAPON_ICON_KEYS} from "../react-app/lib/weapon-icon-manifest.ts";

/** Retain the original Cosmodrome layout and asset paths. */
export const COSMODROME_SIMULATOR_NAMES=[
  "Seventh Seraph CQC-12","Seventh Seraph Carbine","Seventh Seraph Officer Revolver","Seventh Seraph SAW","Seventh Seraph SI-2","Seventh Seraph VY-7",
] as const;
export type SimulatorTier="normal"|"adept";
export type SimulatorSuffix="Adept"|"Timelost"|"Harrowed";
export type SimulatorPoint={x:number;y:number};
export type SimulatorPlacement=SimulatorPoint&{rotation:number;mirrored:boolean;size:number};
export const SIMULATOR_SIZE_MIN=25;
export const SIMULATOR_SIZE_MAX=300;
export const SIMULATOR_SIZE_DEFAULT=100;
export type SimulatorLayout=Record<string,SimulatorPlacement>;
export type SimulatorLayouts={desktop:SimulatorLayout;mobile:SimulatorLayout};
export type SimulatorOwnership={owned:boolean;masterwork:number};
export const SIMULATOR_MAX_MASTERWORK=77;
export type SimulatorWeapon={name:string;rarity:string|null;source:string;activityType:string|null;variantSuffix:SimulatorSuffix;normal:SimulatorOwnership;adept:SimulatorOwnership};
export type SimulatorFavorite={name:string;source:string};
export type SimulatorRecent={name:string;source:string;masterwork:number;acquiredAt:string};
export type VaultSimulatorSnapshot={authenticated:true;playerId:number;canEditLayout:boolean;weapons:SimulatorWeapon[];favorites?:string[]};
export const COSMODROME_SVG_NAMES=COSMODROME_SIMULATOR_NAMES.flatMap(name=>[name,name+" (Adept)"]);
export const SIMULATOR_SOURCES=VAULT_CATEGORIES.flatMap(category=>category.directSource?[category.directSource]:(category.activities??[]).map(activity=>activity.weaponSource));
const sourceSet=new Set<string>(SIMULATOR_SOURCES);
const normalized=(value:string)=>value.trim().toLowerCase().replace(/’/g,"'").replace(/\s+/g," ");
const safeName=(name:string)=>name.length>0&&name.length<=300&&!/[\\/\x00-\x1f]/.test(name)&&name!=="."&&name!==".."&&!/\.svg$/i.test(name);
export function simulatorBaseName(name:string){return name.replace(/\s*\((Adept|Timelost|Harrowed)\)\s*$/i,"").trim();}
export function simulatorVariantSuffix(name:string):SimulatorSuffix|null{
  const match=name.match(/\((Adept|Timelost|Harrowed)\)\s*$/i)?.[1]?.toLowerCase();
  return match==="adept"?"Adept":match==="timelost"?"Timelost":match==="harrowed"?"Harrowed":null;
}
const artBySource=new Map<string,Map<string,string>>();
const artFolders=new Map<string,string>();
for(const path of WEAPON_ICON_KEYS){
  const [folder,...rest]=path.split("/");
  const source=folder.toLowerCase(),name=rest.join("/").replace(/\.(png|jpe?g|webp)$/i,"");
  if(!sourceSet.has(source)||rest.length!==1||!safeName(name))continue;
  artFolders.set(source,folder);
  let entries=artBySource.get(source);if(!entries){entries=new Map();artBySource.set(source,entries);}
  entries.set(normalized(name),name);
}
/** Exact icon basename and folder, with lower-case folder fallback for R2 exports. */
export function simulatorSvgCandidates(name:string,source="cosmodrome",catalogVerified=false):string[]{
  source=source.trim().toLowerCase();
  if(!sourceSet.has(source)||!safeName(name))return [];
  const artName=artBySource.get(source)?.get(normalized(name));
  if(!artName&&!catalogVerified)return [];
  const folder=artFolders.get(source)??source;
  const folders=source==="cosmodrome"?[source,folder]:[folder,source];
  return [...new Set(folders)].map(f=>"weapons/"+f+"/"+(artName??name)+".svg");
}
export function simulatorSvgKey(name:string,source="cosmodrome"):string|null{return simulatorSvgCandidates(name,source)[0]??null;}
// Bump whenever the backdrop-cleaning or art representation changes.
export const SIMULATOR_ART_VERSION=2;
export function simulatorSvgUrl(source:string,name:string){return "/api/game/vault/simulator/weapon?source="+encodeURIComponent(source)+"&name="+encodeURIComponent(name)+"&v="+SIMULATOR_ART_VERSION;}

type CatalogRow={name:string;source:string|null;rarity:string|null;activity_type:string|null};
export function buildSimulatorWeapons(catalog:readonly CatalogRow[],owned:readonly {weapon_name:string;masterwork:number}[]):SimulatorWeapon[]{
  const families=new Map<string,{name:string;source:string;rarity:string|null;activityType:string|null;variantSuffix:SimulatorSuffix}>();
  for(const row of catalog){
    const source=row.source?.trim().toLowerCase()??"",name=simulatorBaseName(row.name);
    if(!sourceSet.has(source)||!safeName(name))continue;
    const key=source+"\0"+normalized(name),suffix=simulatorVariantSuffix(row.name);
    const previous=families.get(key);
    const inferred=(["Timelost","Harrowed","Adept"] as const).find(s=>artBySource.get(source)?.has(normalized(name+" ("+s+")")))??"Adept";
    if(!previous)families.set(key,{name,source,rarity:row.rarity,activityType:row.activity_type,variantSuffix:suffix??inferred});
    else if(suffix)previous.variantSuffix=suffix;
    else Object.assign(previous,{name,rarity:row.rarity,activityType:row.activity_type});
  }
  const map=new Map(owned.map(row=>[normalized(row.weapon_name),row.masterwork]));
  const ownership=(name:string):SimulatorOwnership=>({owned:map.has(normalized(name)),masterwork:Math.min(SIMULATOR_MAX_MASTERWORK,Math.max(0,Number(map.get(normalized(name)))||0))});
  return [...families.values()].map(weapon=>({...weapon,normal:ownership(weapon.name),adept:ownership(weapon.name+" ("+weapon.variantSuffix+")")}));
}
export function simulatorDisplayWeapons(weapons:readonly SimulatorWeapon[]){
  return weapons.flatMap(weapon=>(["normal","adept"] as const).map(tier=>({
    name:tier==="normal"?weapon.name:weapon.name+" ("+weapon.variantSuffix+")",
    catalogName:weapon.name,source:weapon.source,rarity:weapon.rarity,tier,...weapon[tier],
  })));
}
/** Inspection identities are separate for every source and exact Normal/Adept variant. */
export function simulatorInspectionKey(source:string,name:string){return JSON.stringify([source.trim().toLowerCase(),normalized(name)]);}
export function readSimulatorInspections(value:unknown):Set<string>{
  return new Set(Array.isArray(value)?value.filter((entry):entry is string=>typeof entry==="string"):[]);
}
export function simulatorUninspectedWeapons(weapons:readonly SimulatorWeapon[],inspected:ReadonlySet<string>){
  return simulatorDisplayWeapons(weapons).filter(weapon=>weapon.owned&&!inspected.has(simulatorInspectionKey(weapon.source,weapon.name)));
}
export function simulatorUninspectedSourceCounts(uninspected:readonly {source:string}[]){
  const counts=new Map<string,number>();
  for(const weapon of uninspected){
    const source=weapon.source.trim().toLowerCase();
    counts.set(source,(counts.get(source)??0)+1);
  }
  return counts;
}
export function simulatorCountUninspectedSources(counts:ReadonlyMap<string,number>,sources:readonly string[]){
  return [...new Set(sources.map(source=>source.trim().toLowerCase()))].reduce((total,source)=>total+(counts.get(source)??0),0);
}
export function buildSimulatorOverview(weapons:readonly SimulatorWeapon[],recent:readonly SimulatorRecent[],favorites:readonly (string|SimulatorFavorite)[]){
  const sources:Record<string,{normal:{owned:number;total:number;maxed:number};adept:{owned:number;total:number;maxed:number}}>={};
  const display=simulatorDisplayWeapons(weapons);
  for(const weapon of display){
    const source=sources[weapon.source]??={normal:{owned:0,total:0,maxed:0},adept:{owned:0,total:0,maxed:0}};
    const stats=source[weapon.tier];stats.total++;if(weapon.owned){stats.owned++;if(weapon.masterwork>=SIMULATOR_MAX_MASTERWORK)stats.maxed++;}
  }
  const favoriteWeapons=favorites.flatMap(favorite=>{
    const weapon=typeof favorite==="string"
      ?display.find(w=>w.owned&&normalized(w.name)===normalized(favorite))
      :display.find(w=>w.source===favorite.source&&normalized(w.name)===normalized(favorite.name));
    return weapon?[{name:weapon.name,source:weapon.source,masterwork:weapon.masterwork}]:[];
  });
  return {sources,favorites:favoriteWeapons.map(w=>w.name),favoriteWeapons,recent:recent.flatMap(row=>{
    const weapon=display.find(w=>w.source===row.source.trim().toLowerCase()&&normalized(w.name)===normalized(row.name));
    return weapon?.owned?[{...row,name:weapon.name,masterwork:weapon.masterwork}]:[];
  }).slice(0,15)};
}
/** Preview favorites are source-scoped and can include weapons not unlocked yet. */
export function toggleSimulatorFavorite(weapons:readonly SimulatorWeapon[],favorites:SimulatorFavorite[],name:string,source:string):SimulatorFavorite[]{
  const weapon=simulatorDisplayWeapons(weapons).find(w=>w.source===source&&w.name===name);
  if(!weapon)return favorites;
  const matches=(f:SimulatorFavorite)=>f.name===name&&f.source===source;
  if(favorites.some(matches))return favorites.filter(f=>!matches(f));
  if(favorites.filter(f=>Boolean(simulatorVariantSuffix(f.name))===(weapon.tier==="adept")).length>=4)return favorites;
  return [...favorites,{name,source}];
}
export function simulatorLayoutKey(source:string){return "discordiny-vault-simulator-"+source+"-v2";}
export function simulatorSlotSize(count:number,compact=false){
  const columns=compact?2:count>9?4:3,rows=Math.max(1,Math.ceil(count/columns));
  return {columns,rows,width:compact ? .46 : Math.min(.30,.9/columns),height:Math.min(compact ? .27 : .34,.82/rows)};
}
export function defaultSimulatorLayout(compact=false,names:readonly string[]=COSMODROME_SIMULATOR_NAMES):SimulatorLayout{
  const {columns,rows}=simulatorSlotSize(names.length,compact);
  return Object.fromEntries(names.map((name,i)=>{
    const row=Math.floor(i/columns),n=Math.min(columns,names.length-row*columns);
    // Keep the original six slots exactly for the saved Cosmodrome design.
    const point=names.length===6?compact?{x:25+50*(i%2),y:17+33*Math.floor(i/2)}:{x:18+32*(i%3),y:29+42*Math.floor(i/3)}:{x:((i%columns)+.5+(columns-n)/2)/columns*100,y:(row+.5)/rows*100};
    return [name,{...point,rotation:0,mirrored:false,size:SIMULATOR_SIZE_DEFAULT}];
  }));
}
export function readSimulatorLayout(raw:unknown,compact=false,names:readonly string[]=COSMODROME_SIMULATOR_NAMES):SimulatorLayout{
  const fallback=defaultSimulatorLayout(compact,names);
  if(!raw||typeof raw!=="object")return fallback;
  for(const name of names){
    const value=(raw as Record<string,unknown>)[name];
    if(!value||typeof value!=="object")continue;
    const {x,y,rotation,mirrored,size}=value as Partial<SimulatorPlacement>;
    if(typeof x==="number"&&typeof y==="number"&&Number.isFinite(x)&&Number.isFinite(y))fallback[name]={x:Math.max(0,Math.min(100,x)),y:Math.max(0,Math.min(100,y)),rotation:normalizeSimulatorRotation(rotation),mirrored:mirrored===true,size:normalizeSimulatorSize(size)};
  }
  return fallback;
}
export function clampSimulatorPoint(point:SimulatorPoint,canvas:{width:number;height:number},item:{width:number;height:number}):SimulatorPoint{
  const inset=(dimension:number,size:number)=>dimension>0?Math.min(50,size/dimension*50):50;
  const x=inset(canvas.width,item.width),y=inset(canvas.height,item.height);
  return {x:Math.max(x,Math.min(100-x,point.x)),y:Math.max(y,Math.min(100-y,point.y))};
}
export function normalizeSimulatorRotation(raw:unknown):number{return typeof raw==="number"&&Number.isFinite(raw)?((Math.round(raw)%360)+360)%360:0;}
/** Existing layouts without a size retain their original visual dimensions. */
export function normalizeSimulatorSize(raw:unknown):number{
  return typeof raw==="number"&&Number.isFinite(raw)?Math.min(SIMULATOR_SIZE_MAX,Math.max(SIMULATOR_SIZE_MIN,Math.round(raw))):SIMULATOR_SIZE_DEFAULT;
}
export function readSharedSimulatorLayouts(raw:unknown,legacy:unknown,names:readonly string[]=COSMODROME_SIMULATOR_NAMES):SimulatorLayouts{
  const current=raw&&typeof raw==="object"?raw as Record<string,unknown>:{};
  const old=legacy&&typeof legacy==="object"?legacy as Record<string,unknown>:{};
  return {desktop:readSimulatorLayout(current.desktop??old.normal??old.adept,false,names),mobile:readSimulatorLayout(current.mobile??old["normal-mobile"]??old["adept-mobile"],true,names)};
}
export function simulatorWeaponGeometry(placement:SimulatorPlacement,canvas:{width:number;height:number},compact=false,count=6){
  const radians=placement.rotation*Math.PI/180,cos=Math.abs(Math.cos(radians)),sin=Math.abs(Math.sin(radians));
  const slots=simulatorSlotSize(count,compact);
  // Preserve the original 6-weapon mobile dimensions.
  const size={width:canvas.width*slots.width,height:canvas.height*slots.height};
  const rotated={width:size.width*cos+size.height*sin,height:size.width*sin+size.height*cos};
  // Use one uniform scale for the art and its rotated hitbox. Cap only at the
  // banner boundaries; save the requested percentage for later layouts.
  const requestedScale=normalizeSimulatorSize(placement.size)/100;
  const scale=Math.min(requestedScale,rotated.width>0?canvas.width/rotated.width:requestedScale,rotated.height>0?canvas.height/rotated.height:requestedScale);
  const bounds={width:rotated.width*scale,height:rotated.height*scale};
  const center=clampSimulatorPoint(placement,canvas,bounds);
  return {center,scale,halfWidth:canvas.width>0?bounds.width/canvas.width*50:0,halfHeight:canvas.height>0?bounds.height/canvas.height*50:0,bounds};
}
/** Both variants use the same local coordinates, in two separate areas of one banner. */
export const SIMULATOR_PANE_HEADER=36;
export function simulatorVariantPane(canvas:{width:number;height:number},sideBySide:boolean,tier:SimulatorTier){
  const index=tier==="adept"?1:0;
  const width=sideBySide?canvas.width/2:canvas.width;
  const panelHeight=sideBySide?canvas.height:canvas.height/2;
  const header=Math.min(SIMULATOR_PANE_HEADER,panelHeight/2);
  return {x:sideBySide?width*index:0,y:(sideBySide?0:panelHeight*index)+header,width,height:Math.max(1,panelHeight-header),header};
}
export function simulatorCombinedWeaponGeometry(placement:SimulatorPlacement,canvas:{width:number;height:number},compact:boolean,sideBySide:boolean,tier:SimulatorTier,count:number){
  const pane=simulatorVariantPane(canvas,sideBySide,tier);
  const shape=simulatorWeaponGeometry(placement,pane,compact,count);
  const slots=simulatorSlotSize(count,compact);
  return {...shape,localCenter:shape.center,center:{
    x:(pane.x+shape.center.x/100*pane.width)/canvas.width*100,
    y:(pane.y+shape.center.y/100*pane.height)/canvas.height*100,
  },halfWidth:shape.bounds.width/canvas.width*50,halfHeight:shape.bounds.height/canvas.height*50,
    width:slots.width*pane.width/canvas.width*100,height:slots.height*pane.height/canvas.height*100};
}
/** A focus transition keeps the normal slot's layout box intact. Only its
 * transform changes. Calculate the uniform scale from the fitted artwork
 * (rather than the empty space around an unusually wide/tall SVG). */
export function simulatorFocusTransform(shape:{width:number;height:number;center:SimulatorPoint},canvas:{width:number;height:number},compact:boolean,aspect?:number){
  const width=Math.max(1,shape.width*canvas.width/100-10),height=Math.max(1,shape.height*canvas.height/100-10);
  const ratio=typeof aspect==="number"&&Number.isFinite(aspect)&&aspect>0?aspect:width/height;
  const fittedWidth=Math.min(width,height*ratio),fittedHeight=fittedWidth/ratio;
  const focusWidth=canvas.width*(compact ? .91 : .53),focusHeight=canvas.height*(compact ? .38 : .78);
  const padding=compact?16:Math.min(36,Math.max(14,canvas.width*.024));
  return {
    x:((compact?50:28)-shape.center.x)/Math.max(1e-6,shape.width)*100,
    y:((compact?25:50)-shape.center.y)/Math.max(1e-6,shape.height)*100,
    scale:Math.max(.01,Math.min(Math.max(1,focusWidth-padding*2)/fittedWidth,Math.max(1,focusHeight-padding*2)/fittedHeight)),
  };
}
/** Simulator-only state changes, scoped to the selected source and variant. */
export function applySimulatorAction(weapons:SimulatorWeapon[],name:string,action:"unlock"|number,source?:string):SimulatorWeapon[]{
  return weapons.map(weapon=>{
    if(source&&weapon.source!==source)return weapon;
    const variant=name===weapon.name?"normal":name===weapon.name+" ("+weapon.variantSuffix+")"?"adept":null;
    if(!variant)return weapon;
    const current=weapon[variant];
    if(action==="unlock")return current.owned?weapon:{...weapon,[variant]:{owned:true,masterwork:0}};
    if(!current.owned||!Number.isFinite(action)||action<=0)return weapon;
    const rank=Math.min(SIMULATOR_MAX_MASTERWORK,current.masterwork+Math.floor(action));
    return rank===current.masterwork?weapon:{...weapon,[variant]:{...current,masterwork:rank}};
  });
}
