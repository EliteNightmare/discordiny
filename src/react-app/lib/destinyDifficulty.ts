import {difficultyForTier,PGCR_TIER_DIFFICULTIES} from "../../shared/destiny-tier.ts";
// Prefer the owner-confirmed PGCR tier mapping; fall back to Manifest labels.
type Display={name?:string;description?:string};
export type DifficultyDefinition={displayProperties?:Display;originalDisplayProperties?:Display;selectionScreenDisplayProperties?:Display};
const names:Record<string,string>={standard:"Standard",normal:"Normal",advanced:"Advanced",expert:"Expert",master:"Master",grandmaster:"Grandmaster",legend:"Legend",legendary:"Legendary",hero:"Hero",adept:"Adept",ultimate:"Ultimate",contest:"Contest",challenging:"Challenging",easy:"Easy"};
const labelPattern="standard|normal|advanced|expert|master|grandmaster|legend|legendary|hero|adept|ultimate|contest|challenging|easy";
const exact=new RegExp("^("+labelPattern+")(?: difficulty| mode)?$","i");
const suffix=new RegExp("(?:[:–—-]\\s*|\\(\\s*)("+labelPattern+")(?: difficulty| mode)?\\)?$","i");
function explicit(value:string|undefined){
 const text=value?.trim()??"";
 const match=exact.exec(text)??suffix.exec(text);
 return match?names[match[1].toLowerCase()]:undefined;
}
function fromDefinition(def:DifficultyDefinition|undefined){
 if(!def)return undefined;
 return explicit(def.selectionScreenDisplayProperties?.name)??explicit(def.displayProperties?.name)??explicit(def.originalDisplayProperties?.name);
}
function normalize(name:string|undefined,category:string){
 return name==="Normal"&&["Dungeons","Raids"].includes(category)?"Standard":name;
}
export function identifyDifficulty(director:DifficultyDefinition|undefined,reference:DifficultyDefinition|undefined,category:string,tier?:number|null):string|null{
 const mapped=difficultyForTier(tier);
 if(mapped)return mapped;
 // The Director selection-screen label describes the selected launch variant.
 const selected=normalize(explicit(director?.selectionScreenDisplayProperties?.name),category);
 if(selected)return selected;
 const a=normalize(fromDefinition(director),category),b=normalize(fromDefinition(reference),category);
 if(a&&b&&a!==b)return null;
 return a??b??null;
}
export function difficultyOptions(category:string):string[]{
 if(category==="Dungeons"||category==="Raids")return [...PGCR_TIER_DIFFICULTIES,"Contest"];
 return [...PGCR_TIER_DIFFICULTIES,"Normal","Legendary"];
}

export const isEndgameCategory=(category:string)=>category==="Raids"||category==="Dungeons";
export function activityVerificationStatus(category:string,detected:number,confirmed:number,unresolved:number,drafts:number){
 if(category==="Needs review")return "Activity identity unresolved";
 if(!detected)return "Not yet detected";
 if(!confirmed||unresolved>0)return "Difficulty not confirmed";
 if(drafts>0)return "Some difficulties pending";
 // Old reports without a stored tier do not invalidate new verified evidence.
 return "Difficulty confirmed";
}
