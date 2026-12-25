// Configuration-only categories shared by the owner editor and tracker API.
export const DESTINY_LINK_LABELS = {
  infiltration: "Infiltration",
  showdown: "Showdown",
  crawl: "Crawl",
  dungeon: "Dungeon",
  raid: "Raid",
  daily_showdown: "Daily Showdown",
  solo_ops: "Solo Ops",
  fireteam_ops: "Fireteam Ops",
  arena_ops: "Arena Ops",
} as const;

export type LinkCategory = keyof typeof DESTINY_LINK_LABELS;
export const DESTINY_LINK_CATEGORIES = Object.keys(DESTINY_LINK_LABELS) as LinkCategory[];

// Preselect the matching target category from an explicit Bungie catalogue
// classification, never from generic PGCR modes shared by several activities.
export function opsCategoryForCatalogue(category: string): LinkCategory | "" {
  switch (category) {
    case "Solo Ops": return "solo_ops";
    case "Fireteam Ops": return "fireteam_ops";
    case "Arena Ops": return "arena_ops";
    default: return "";
  }
}

// Quickplay is a launch name shared by several playlists. Only explicit
// catalogue evidence may identify its Ops category; a shared mode is not proof.
export const isQuickplayName=(name:string)=>/\bquick[\s-]*play\b/i.test(name);
const opsTypes=["Solo Ops","Fireteam Ops","Arena Ops"] as const;
export type OpsCatalogueCategory=typeof opsTypes[number];

function explicitOpsTypes(values:readonly string[]):OpsCatalogueCategory[]{
  return opsTypes.filter(label=>values.some(value=>new RegExp("\\b"+label.replace(" ","\\s+")+"\\b","i").test(value)));
}
export function quickplayOpsCategory(primary:readonly string[],descriptions:readonly string[]=[]):OpsCatalogueCategory|""{
  if(!primary.some(isQuickplayName))return "";
  const matches=explicitOpsTypes(primary);
  if(matches.length)return matches.length===1?matches[0]:"";
  const fallback=explicitOpsTypes(descriptions);
  return fallback.length===1?fallback[0]:"";
}
export function opsCatalogueLabel(category:string):OpsCatalogueCategory|""{
  return opsTypes.find(label=>category===label||category===opsCategoryForCatalogue(label))??"";
}
export function activityLinkTitle(name:string,category:string):string{
  if(!isQuickplayName(name))return name;
  const label=opsCatalogueLabel(category);
  if(label)return explicitOpsTypes([name]).includes(label)?name:name+" — "+label;
  return !category||["Misc","Extras","Needs review"].includes(category)?name+" — Ops category unverified":name;
}
export function activityLinkKey(name:string,category:string):string{
  const normalized=name.trim().toLowerCase().replace(/\s+/g," ");
  if(!isQuickplayName(name))return normalized;
  const ops=opsCatalogueLabel(category);
  // A plain Quickplay and its explicitly named Ops version are the same
  // launch group within one category, but never across the three categories.
  const queueName=normalized.replace(/\bquick[\s-]*play\b/g,"quickplay");
  const unqualified=ops?queueName.replace(/\b(?:solo|fireteam|arena)\s+ops\b/g,"").replace(/^[\s:–—()-]+|[\s:–—()-]+$/g,"").trim():queueName;
  return JSON.stringify([unqualified,ops||category]);
}
