import { ACTIVITIES } from "./activities";

export const DESTINY_LINK_CATEGORIES = ["infiltration", "showdown", "crawl", "dungeon", "raid", "exploration", "daily_showdown"] as const;
export type LinkCategory = typeof DESTINY_LINK_CATEGORIES[number];

const destinations = ["Cosmodrome", "EDZ", "Nessus", "Dreaming City", "Moon", "Europa", "Throne World", "Neomuna", "Pale Heart", "Plaguelands"];
type Target = { id: string; name: string; source: string };
const targets = (pool: Record<string, {name:string;weapon_source:string}>): Target[] =>
  Object.entries(pool).map(([id,a]) => ({id, name:a.name, source:a.weapon_source}));

export const LINK_TARGETS: Record<LinkCategory, Target[]> = {
  infiltration: targets(ACTIVITIES.infiltrations),
  showdown: targets(ACTIVITIES.showdowns),
  crawl: targets(ACTIVITIES.crawls),
  dungeon: targets({...ACTIVITIES.dungeons,...ACTIVITIES.daily.dungeons}),
  raid: targets({...ACTIVITIES.raids,...ACTIVITIES.daily.raids}),
  exploration: destinations.map(name=>({id:name.toLowerCase(),name,source:name.toLowerCase()})),
  daily_showdown: targets(ACTIVITIES.daily.showdowns),
};

export function isLinkCategory(value: unknown): value is LinkCategory {
  return typeof value === "string" && (DESTINY_LINK_CATEGORIES as readonly string[]).includes(value);
}
export function validHash(value: unknown): value is string {
  return typeof value === "string" && /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 4294967295;
}
export function validTarget(category: LinkCategory, activityId: unknown): activityId is string | null {
  return activityId === null || (typeof activityId === "string" && LINK_TARGETS[category].some(a=>a.id===activityId));
}
export type LinkPolicy = {category:LinkCategory; multiplier:number; rolls:number; fresh:boolean};
export const defaultPolicy = (category: LinkCategory): LinkPolicy => ({
  category, multiplier: category === "raid" ? 2 : 1, rolls: category === "raid" ? 2 : 1,
  fresh: category === "raid" || category === "dungeon",
});
export function validPolicy(body: Record<string, unknown>): body is LinkPolicy {
  return isLinkCategory(body.category) && typeof body.multiplier === "number" &&
    Number.isFinite(body.multiplier) && body.multiplier >= 0 && body.multiplier <= 100 &&
    typeof body.rolls === "number" && Number.isInteger(body.rolls) && body.rolls >= 0 && body.rolls <= 20 &&
    typeof body.fresh === "boolean";
}

const ready = new WeakSet<D1Database>();
export async function ensureDestinyLinkTables(db: D1Database) {
  if (ready.has(db)) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS d2_reward_links (
      hash TEXT PRIMARY KEY, name TEXT NOT NULL, bungie_category TEXT NOT NULL,
      category TEXT NOT NULL, activity_id TEXT, updated_at TEXT NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS d2_reward_policies (
      category TEXT PRIMARY KEY, multiplier REAL NOT NULL, rolls INTEGER NOT NULL,
      fresh INTEGER NOT NULL, updated_at TEXT NOT NULL
    )`)
  ]);
  ready.add(db);
}
export async function readDestinyLinks(db: D1Database) {
  await ensureDestinyLinkTables(db);
  const [mappings, policies] = await db.batch([
    db.prepare("SELECT hash,name,bungie_category,category,activity_id,updated_at FROM d2_reward_links ORDER BY name,hash"),
    db.prepare("SELECT category,multiplier,rolls,fresh FROM d2_reward_policies"),
  ]);
  const stored = policies.results as {category:LinkCategory;multiplier:number;rolls:number;fresh:number}[];
  return {targets:LINK_TARGETS, mappings:mappings.results, policies:DESTINY_LINK_CATEGORIES.map(category=>{
    const row=stored.find(p=>p.category===category);
    return row?{...row,fresh:row.fresh===1}:defaultPolicy(category);
  }), payoutsEnabled:false};
}

export async function saveDestinyMapping(db:D1Database, mapping:{hash:string;name:string;bungieCategory:string;category:LinkCategory;activityId:string|null}) {
  await ensureDestinyLinkTables(db);
  await db.prepare("INSERT INTO d2_reward_links(hash,name,bungie_category,category,activity_id,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(hash) DO UPDATE SET name=excluded.name,bungie_category=excluded.bungie_category,category=excluded.category,activity_id=excluded.activity_id,updated_at=excluded.updated_at")
    .bind(mapping.hash,mapping.name.trim(),mapping.bungieCategory.trim(),mapping.category,mapping.activityId,new Date().toISOString()).run();
}
export async function removeDestinyMapping(db:D1Database, hash:string) {
  await ensureDestinyLinkTables(db);
  await db.prepare("DELETE FROM d2_reward_links WHERE hash=?").bind(hash).run();
}
export async function saveDestinyPolicy(db:D1Database, policy:LinkPolicy) {
  await ensureDestinyLinkTables(db);
  await db.prepare("INSERT INTO d2_reward_policies(category,multiplier,rolls,fresh,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(category) DO UPDATE SET multiplier=excluded.multiplier,rolls=excluded.rolls,fresh=excluded.fresh,updated_at=excluded.updated_at")
    .bind(policy.category,policy.multiplier,policy.rolls,policy.fresh?1:0,new Date().toISOString()).run();
}
