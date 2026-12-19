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
