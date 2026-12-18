import { ACTIVITIES } from "./activities";

export const DESTINY_LINK_CATEGORIES = ["infiltration", "showdown", "crawl", "dungeon", "raid", "daily_showdown"] as const;
export type LinkCategory = typeof DESTINY_LINK_CATEGORIES[number];

type Target = { id: string; name: string; source: string };
const targets = (pool: Record<string, {name:string;weapon_source:string}>): Target[] =>
  Object.entries(pool).map(([id,a]) => ({id, name:a.name, source:a.weapon_source}));

export const LINK_TARGETS: Record<LinkCategory, Target[]> = {
  infiltration: targets(ACTIVITIES.infiltrations),
  showdown: targets(ACTIVITIES.showdowns),
  crawl: targets(ACTIVITIES.crawls),
  dungeon: targets({...ACTIVITIES.dungeons,...ACTIVITIES.daily.dungeons}),
  raid: targets({...ACTIVITIES.raids,...ACTIVITIES.daily.raids}),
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
export function validTier(value: unknown): value is number|null {
  return value===null || (typeof value==="number" && Number.isInteger(value) && value>=0 && value<=2147483647);
}
export type LinkRewards = {multiplier:number; rolls:number; fresh:boolean; featured:boolean};
export const defaultRewards = (category: LinkCategory): LinkRewards => ({
  multiplier: category === "raid" ? 2 : 1, rolls: category === "raid" ? 2 : 1,
  fresh: category === "raid" || category === "dungeon", featured:category==="raid",
});
export function validRewards(body: Record<string, unknown>): body is LinkRewards & {category:LinkCategory} {
  return isLinkCategory(body.category) && typeof body.multiplier === "number" &&
    Number.isFinite(body.multiplier) && body.multiplier >= 0 && body.multiplier <= 100 &&
    typeof body.rolls === "number" && Number.isInteger(body.rolls) && body.rolls >= 0 && body.rolls <= 20 &&
    typeof body.fresh === "boolean" && typeof body.featured === "boolean" &&
    (!body.featured || body.category==="raid" || body.category==="dungeon");
}

const ready = new WeakSet<D1Database>();
export async function ensureDestinyLinkTables(db: D1Database) {
  if (ready.has(db)) return;
  const exists=()=>db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='d2_reward_links_v2'").first();
  if(!await exists()){
    try{
      // One atomic migration. Keep the legacy tables as a recovery/archive source,
      // but never read them for new reward settings after migrating.
      await db.batch([
        db.prepare(`CREATE TABLE IF NOT EXISTS d2_reward_links (
          hash TEXT PRIMARY KEY, name TEXT NOT NULL, bungie_category TEXT NOT NULL,
          category TEXT NOT NULL, activity_id TEXT, updated_at TEXT NOT NULL
        )`),
        db.prepare(`CREATE TABLE IF NOT EXISTS d2_reward_policies (
          category TEXT PRIMARY KEY, multiplier REAL NOT NULL, rolls INTEGER NOT NULL,
          fresh INTEGER NOT NULL, updated_at TEXT NOT NULL
        )`),
        db.prepare(`CREATE TABLE d2_reward_links_v2 (
          hash TEXT NOT NULL, difficulty_tier INTEGER NOT NULL DEFAULT -1,
          name TEXT NOT NULL, bungie_category TEXT NOT NULL, category TEXT NOT NULL,
          activity_id TEXT, multiplier REAL NOT NULL, rolls INTEGER NOT NULL,
          fresh INTEGER NOT NULL, featured INTEGER NOT NULL, updated_at TEXT NOT NULL,
          PRIMARY KEY(hash,difficulty_tier)
        ) WITHOUT ROWID`),
        db.prepare(`INSERT INTO d2_reward_links_v2
          (hash,difficulty_tier,name,bungie_category,category,activity_id,multiplier,rolls,fresh,featured,updated_at)
          SELECT l.hash,-1,l.name,l.bungie_category,l.category,l.activity_id,
            COALESCE(p.multiplier,CASE WHEN l.category='raid' THEN 2 ELSE 1 END),
            COALESCE(p.rolls,CASE WHEN l.category='raid' THEN 2 ELSE 1 END),
            COALESCE(p.fresh,CASE WHEN l.category IN ('raid','dungeon') THEN 1 ELSE 0 END),
            CASE WHEN l.category='raid' THEN 1 ELSE 0 END,l.updated_at
          FROM d2_reward_links l LEFT JOIN d2_reward_policies p ON l.category=p.category
          WHERE l.category IN ('infiltration','showdown','crawl','dungeon','raid','daily_showdown')`)
      ]);
    }catch(error){if(!await exists())throw error;}
  }
  ready.add(db);
}
export async function readDestinyLinks(db: D1Database) {
  await ensureDestinyLinkTables(db);
  const mappings=await db.prepare("SELECT hash,CASE WHEN difficulty_tier=-1 THEN NULL ELSE difficulty_tier END AS tier,name,bungie_category,category,activity_id,multiplier,rolls,fresh,featured,updated_at FROM d2_reward_links_v2 ORDER BY name,hash,difficulty_tier").all<{hash:string;tier:number|null;name:string;bungie_category:string;category:LinkCategory;activity_id:string|null;multiplier:number;rolls:number;fresh:number;featured:number;updated_at:string}>();
  return {targets:LINK_TARGETS, mappings:mappings.results.map(m=>({...m,fresh:m.fresh===1,featured:m.featured===1})), payoutsEnabled:false};
}

export async function saveDestinyMapping(db:D1Database, mapping:LinkRewards & {hash:string;tier:number|null;name:string;bungieCategory:string;category:LinkCategory;activityId:string|null}) {
  await ensureDestinyLinkTables(db);
  await db.prepare(`INSERT INTO d2_reward_links_v2(hash,difficulty_tier,name,bungie_category,category,activity_id,multiplier,rolls,fresh,featured,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(hash,difficulty_tier) DO UPDATE SET name=excluded.name,bungie_category=excluded.bungie_category,category=excluded.category,activity_id=excluded.activity_id,multiplier=excluded.multiplier,rolls=excluded.rolls,fresh=excluded.fresh,featured=excluded.featured,updated_at=excluded.updated_at`)
    .bind(mapping.hash,mapping.tier??-1,mapping.name.trim(),mapping.bungieCategory.trim(),mapping.category,mapping.activityId,mapping.multiplier,mapping.rolls,mapping.fresh?1:0,mapping.featured?1:0,new Date().toISOString()).run();
}
export async function removeDestinyMapping(db:D1Database, hash:string,tier:number|null) {
  await ensureDestinyLinkTables(db);
  await db.prepare("DELETE FROM d2_reward_links_v2 WHERE hash=? AND difficulty_tier=?").bind(hash,tier??-1).run();
}
