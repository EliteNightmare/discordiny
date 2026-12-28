/** The exact Cosmodrome artwork basenames supplied in the existing icon manifest. */
export const COSMODROME_SIMULATOR_NAMES=[
  "Seventh Seraph CQC-12",
  "Seventh Seraph Carbine",
  "Seventh Seraph Officer Revolver",
  "Seventh Seraph SAW",
  "Seventh Seraph SI-2",
  "Seventh Seraph VY-7",
] as const;
export type SimulatorTier="normal"|"adept";
export type SimulatorPoint={x:number;y:number};
export type SimulatorPlacement=SimulatorPoint&{rotation:number;mirrored:boolean};
export type SimulatorLayout=Record<string,SimulatorPlacement>;
export type SimulatorLayouts={desktop:SimulatorLayout;mobile:SimulatorLayout};
export type SimulatorOwnership={owned:boolean;masterwork:number};
export const SIMULATOR_MAX_MASTERWORK=77;
export type SimulatorWeapon={name:string;rarity:string|null;source:string;activityType:string|null;variantSuffix:"Adept";normal:SimulatorOwnership;adept:SimulatorOwnership};
export type VaultSimulatorSnapshot={
  authenticated:true;
  weapons:SimulatorWeapon[];
};
export const COSMODROME_SVG_NAMES=COSMODROME_SIMULATOR_NAMES.flatMap(name=>[name,name+" (Adept)"]);
const allowed=new Set<string>(COSMODROME_SVG_NAMES);
export function simulatorSvgKey(name:string):string|null{
  return allowed.has(name)?"weapons/cosmodrome/"+name+".svg":null;
}
export function defaultSimulatorLayout(compact=false):SimulatorLayout{
  return Object.fromEntries(COSMODROME_SIMULATOR_NAMES.map((name,i)=>[name,{...(compact?{x:25+50*(i%2),y:17+33*Math.floor(i/2)}:{x:18+32*(i%3),y:29+42*Math.floor(i/3)}),rotation:0,mirrored:false}]));
}
/** Stored positions are untrusted; only known weapons and finite percentages are accepted. */
export function readSimulatorLayout(raw:unknown,compact=false):SimulatorLayout{
  const fallback=defaultSimulatorLayout(compact);
  if(!raw||typeof raw!=="object")return fallback;
  for(const name of COSMODROME_SIMULATOR_NAMES){
    const value=(raw as Record<string,unknown>)[name];
    if(!value||typeof value!=="object")continue;
    const {x,y,rotation,mirrored}=value as Partial<SimulatorPlacement>;
    if(typeof x==="number"&&typeof y==="number"&&Number.isFinite(x)&&Number.isFinite(y))fallback[name]={x:Math.max(0,Math.min(100,x)),y:Math.max(0,Math.min(100,y)),rotation:normalizeSimulatorRotation(rotation),mirrored:mirrored===true};
  }
  return fallback;
}
/** Clamp a weapon's center so its rendered image stays inside the display. */
export function clampSimulatorPoint(point:SimulatorPoint,canvas:{width:number;height:number},item:{width:number;height:number}):SimulatorPoint{
  const inset=(dimension:number,size:number)=>dimension>0?Math.min(50,size/dimension*50):50;
  const x=inset(canvas.width,item.width),y=inset(canvas.height,item.height);
  return {x:Math.max(x,Math.min(100-x,point.x)),y:Math.max(y,Math.min(100-y,point.y))};
}

export function normalizeSimulatorRotation(raw:unknown):number{
  return typeof raw==="number"&&Number.isFinite(raw)?((Math.round(raw)%360)+360)%360:0;
}
/** Normal layout is authoritative when migrating the previously separate tiers. */
export function readSharedSimulatorLayouts(raw:unknown,legacy:unknown):SimulatorLayouts{
  const current=raw&&typeof raw==="object"?raw as Record<string,unknown>:{};
  const old=legacy&&typeof legacy==="object"?legacy as Record<string,unknown>:{};
  return {
    desktop:readSimulatorLayout(current.desktop??old.normal??old.adept),
    mobile:readSimulatorLayout(current.mobile??old["normal-mobile"]??old["adept-mobile"],true),
  };
}
/** A rotated position uses its actual axis-aligned bounding extent, not the
 * unrotated width. Scale down only if rotation would exceed the whole stage. */
export function simulatorWeaponGeometry(placement:SimulatorPlacement,canvas:{width:number;height:number},compact=false){
  const radians=placement.rotation*Math.PI/180;
  const cos=Math.abs(Math.cos(radians)),sin=Math.abs(Math.sin(radians));
  const size={width:canvas.width*(compact?.46:.30),height:canvas.height*(compact?.27:.34)};
  const rotated={width:size.width*cos+size.height*sin,height:size.width*sin+size.height*cos};
  const scale=Math.min(1,rotated.width>0?canvas.width/rotated.width:1,rotated.height>0?canvas.height/rotated.height:1);
  const bounds={width:rotated.width*scale,height:rotated.height*scale};
  const center=clampSimulatorPoint(placement,canvas,bounds);
  return {center,scale,halfWidth:canvas.width>0?bounds.width/canvas.width*50:0,halfHeight:canvas.height>0?bounds.height/canvas.height*50:0,bounds};
}

/** Simulator-only state changes. No account balances, cost rules or writes. */
export function applySimulatorAction(weapons:SimulatorWeapon[],name:string,action:"unlock"|number):SimulatorWeapon[]{
  return weapons.map(weapon=>{
    const variant=name===weapon.name?"normal":name===weapon.name+" (Adept)"?"adept":null;
    if(!variant)return weapon;
    const current=weapon[variant];
    if(action==="unlock")return current.owned?weapon:{...weapon,[variant]:{owned:true,masterwork:0}};
    if(!current.owned||!Number.isFinite(action)||action<=0)return weapon;
    const rank=Math.min(SIMULATOR_MAX_MASTERWORK,current.masterwork+Math.floor(action));
    return rank===current.masterwork?weapon:{...weapon,[variant]:{...current,masterwork:rank}};
  });
}
