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
export type SimulatorLayout=Record<string,SimulatorPoint>;
export type SimulatorOwnership={tokenCost?:number;owned:boolean;masterwork:number};
export type SimulatorWeapon={name:string;rarity:string|null;source:string;activityType:string|null;variantSuffix:"Adept";normal:SimulatorOwnership;adept:SimulatorOwnership};
export type VaultSimulatorSnapshot={
  authenticated:true;
  weapons:SimulatorWeapon[];
  weaponTokens:number;
  profile:{authenticated:true;currencies:Record<string,number>;upgradeMaterials:Record<string,number>};
};
export const COSMODROME_SVG_NAMES=COSMODROME_SIMULATOR_NAMES.flatMap(name=>[name,name+" (Adept)"]);
const allowed=new Set<string>(COSMODROME_SVG_NAMES);
export function simulatorSvgKey(name:string):string|null{
  return allowed.has(name)?"weapons/cosmodrome/"+name+".svg":null;
}
export function defaultSimulatorLayout(compact=false):SimulatorLayout{
  return Object.fromEntries(COSMODROME_SIMULATOR_NAMES.map((name,i)=>[name,compact?{x:25+50*(i%2),y:17+33*Math.floor(i/2)}:{x:18+32*(i%3),y:29+42*Math.floor(i/3)}]));
}
/** Stored positions are untrusted; only known weapons and finite percentages are accepted. */
export function readSimulatorLayout(raw:unknown,compact=false):SimulatorLayout{
  const fallback=defaultSimulatorLayout(compact);
  if(!raw||typeof raw!=="object")return fallback;
  for(const name of COSMODROME_SIMULATOR_NAMES){
    const value=(raw as Record<string,unknown>)[name];
    if(!value||typeof value!=="object")continue;
    const {x,y}=value as Partial<SimulatorPoint>;
    if(typeof x==="number"&&typeof y==="number"&&Number.isFinite(x)&&Number.isFinite(y))fallback[name]={x:Math.max(0,Math.min(100,x)),y:Math.max(0,Math.min(100,y))};
  }
  return fallback;
}
/** Clamp a weapon's center so its rendered image stays inside the display. */
export function clampSimulatorPoint(point:SimulatorPoint,canvas:{width:number;height:number},item:{width:number;height:number}):SimulatorPoint{
  const inset=(dimension:number,size:number)=>dimension>0?Math.min(50,size/dimension*50):50;
  const x=inset(canvas.width,item.width),y=inset(canvas.height,item.height);
  return {x:Math.max(x,Math.min(100-x,point.x)),y:Math.max(y,Math.min(100-y,point.y))};
}
