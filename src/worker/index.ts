declare global {
  interface Env {
    DISCORD_CLIENT_SECRET: string;
    BUNGIE_API_KEY: string;
    DB: D1Database;
    ACCESS_DB?: D1Database;
    DISCORDINY_ENV?: string;
    ASSETS_BUCKET: R2Bucket;
  }
}

import { Hono } from "hono";
import { globalChecklistTables, readGlobalDetections, findGlobalDetection, commitGlobalScan, readGlobalVariants, pgcrDifficulty, type GlobalDetection } from "./bungie-detections";
import { MASTERWORK_POWER } from "./game/power";
import { registerArticleRoutes } from "./articles.routes";
import { registerAdminAssetRoutes } from "./admin-assets.routes";
import { registerBetaRoutes } from "./beta.routes";
import { registerAdminManagementRoutes } from "./admin-management.routes";
import {
  deleteCookie,
  getCookie,
  setCookie,
} from "hono/cookie";
import { ACTIVITIES } from "./game/activities";
import { readGroupedRules, parseRule, saveGroupedRule, saveGroupedRules, removeGroupedRule } from "./game/destiny-rules";
import { readDestinyLinks, validHash, validTarget, validTier, validRewards, saveDestinyMapping, removeDestinyMapping } from "./game/destiny-links";
import {
  runEndgameActivity,
  type EndgameActivity,
  type WeaponStats,
} from "./game/endgame";
import {
  GM_MIN_LEVEL,
  makeVanguardResult,
  rollVanguardRewards,
  rollVanguardWeapon,
  type VanguardActivity,
} from "./game/vanguard";

import {
  runInfiltration,
} from "./game/infiltration";

import {
  runShowdownActivity,
  type ShowdownActivity,
  type ShowdownWeaponSource,
} from "./game/showdown";

import {
  finalizeCrawlWithoutSecret,
  finalizeFailedCrawlSecret,
  finalizeSuccessfulCrawlSecret,
  getPublicCrawlRun,
  runCrawl,
  validateCrawlSecret,
  type CrawlActivity,
  type CrawlRunResult,
  type CrawlWeaponCatalogEntry,
  type CrawlWeaponSource,
} from "./game/crawl";

const REGULAR_SHOWDOWN_SOURCES =
  new Set<ShowdownWeaponSource>([
    "seraph",
    "elivagar",
    "lucent",
  ]);

const DAILY_SHOWDOWN_SOURCES =
  new Set<ShowdownWeaponSource>([
    "cos",
    "sos",
    "eow",
  ]);

const DAILY_SHOWDOWN_MAX_CHARGES = 3;

type WeaponRow = {
  weapon_name: string;
  masterwork: number;
  rarity: string | null;
};

type ArmorRow = {
  helmet: string;
  arms: string;
  chest: string;
  legs: string;
};

type ArtifactRow = {
  artifact_name: string;
  level: number;
};

const app = new Hono<{ Bindings: Env }>();
const betaOwnerRequests = new WeakSet<Request>();

// Beta gameplay is isolated. Access is checked against the production invitation
// registry; beta account IDs must never confer administrator privileges.
app.use("/api/*", async (c, next) => {
  if (c.env.DISCORDINY_ENV !== "beta") return next();
  const path = c.req.path;
  if (path.startsWith("/api/bungie/") && !["/api/bungie/tracker","/api/bungie/me"].includes(path)) return c.json({ error: "Bungie linking is not yet supported on beta" }, 403);
  if (path === "/api/auth/login" || path === "/api/auth/callback" ||
      path === "/api/auth/logout" || path === "/api/auth/me" ||
      path === "/api/beta/status" || path === "/api/beta/redeem") return next();
  // The beta shutdown switch applies to every account, including the owner.
  // Management endpoints independently verify the production owner identity.
  // The frontend hides every beta page while closed; production can reopen it.
  if (path.startsWith("/api/beta/admin/")) return next();
  // Existing administrative endpoints trust local user ID 1; never expose
  // them in beta until converted to production Discord-identity checks.
  if (path.startsWith("/api/admin/")) return c.json({ error: "Beta admin endpoint disabled" }, 403);
  const session = await getTerminalUser(c);
  if (!session) return c.json({ error: "Beta login required" }, 401);
  const accessDb = c.env.ACCESS_DB;
  if (!accessDb) return c.json({ error: "Beta access registry not configured" }, 503);
  const setting = await accessDb.prepare("SELECT enabled FROM beta_settings WHERE id = 1")
    .first<{ enabled: number }>();
  const owner = await accessDb.prepare("SELECT discord_id FROM users WHERE id = 1")
    .first<{ discord_id: string }>();
  if (setting?.enabled !== 1) return c.json({ error: "Beta is currently closed" }, 403);
  if (owner?.discord_id === session.discord_id) { betaOwnerRequests.add(c.req.raw); return next(); }
  const invited = await accessDb.prepare(
    "SELECT 1 AS allowed FROM beta_invites WHERE redeemed_by_discord_id = ? LIMIT 1"
  ).bind(session.discord_id).first();
  if (!invited) return c.json({ error: "A beta invitation is required" }, 403);
  return next();
});


/* Read-only Armory assets from the shared R2 binding. */
app.get("/api/game/armory/icons", async c => {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await c.env.ASSETS_BUCKET.list({ prefix: "armory/", cursor });
    for (const object of page.objects) {
      if (/\.png$/i.test(object.key)) keys.push(object.key);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return c.json({ keys });
});
app.get("/api/game/armory/icon", async c => {
  const key = c.req.query("key") ?? "";
  if (!key.startsWith("armory/") || !/\.png$/i.test(key) || key.includes("..")) return c.json({ error: "Invalid armor icon" }, 400);
  const object = await c.env.ASSETS_BUCKET.get(key);
  if (!object) return c.json({ error: "Icon not found" }, 404);
  return new Response(object.body, { headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=3600", "ETag": object.httpEtag } });
});

app.get("/api/game/cache/icon", async c => {
  const kind=c.req.query("kind");
  if(kind!=="raid" && kind!=="dungeon") return c.json({error:"Invalid cache"},400);
  const object=await c.env.ASSETS_BUCKET.get(kind==="raid"?"icons/caches/RaidCache.png":"icons/caches/DungeonCache.png");
  if(!object)return c.json({error:"Icon not found"},404);
  return new Response(object.body,{headers:{"Content-Type":"image/png","Cache-Control":"public, max-age=3600","ETag":object.httpEtag}});
});

// Serve only known Vanguard activity banners from R2 using their exact display names.
app.get("/api/game/vanguard/banner", async c => {
  const type = c.req.query("type");
  const id = c.req.query("id") ?? "";
  if (type !== "solo_ops" && type !== "fireteam_ops" && type !== "arena_ops") return c.json({error:"Invalid Vanguard playlist"},400);
  const pool = ACTIVITIES[type] as Readonly<Record<string, {name:string}>>;
  if (!Object.prototype.hasOwnProperty.call(pool,id)) return c.json({error:"Unknown activity"},404);
  const key = `banners/${type.replaceAll("_","-")}/${pool[id].name.replaceAll(":", "")}.png`;
  const object = await c.env.ASSETS_BUCKET.get(key);
  if (!object) return c.json({error:"Banner not found"},404);
  return new Response(object.body,{headers:{"Content-Type":"image/png","Cache-Control":"public, max-age=3600","ETag":object.httpEtag}});
});

const DISCORD_CLIENT_ID = "1529513718176813166";

const DISCORD_REDIRECT_URI =
  "https://discordiny.com/api/auth/callback";
const DISCORD_PREVIEW_REDIRECT_URI =
  "https://game-updates-vite-react-template.darko-kennedy12.workers.dev/api/auth/callback";

function discordRedirectUri(requestUrl: string): string {
  const host = new URL(requestUrl).hostname.toLowerCase();
  if (host === "game-updates-vite-react-template.darko-kennedy12.workers.dev") return DISCORD_PREVIEW_REDIRECT_URI;
  if (host === "beta.discordiny.com" || host === "beta.api.discordiny.com") return "https://beta.discordiny.com/api/auth/callback";
  return DISCORD_REDIRECT_URI;
}

const BUNGIE_CLIENT_ID =
  "55059";

const BUNGIE_REDIRECT_URI =
  "https://discordiny.com/api/bungie/callback";

function bungieRedirectUri(_requestUrl: string): string {
  // Bungie supports a single registered redirect URI per application.
  // Beta linking is disabled until a secure production callback broker exists.
  return BUNGIE_REDIRECT_URI;
}

const SESSION_COOKIE =
  "__Host-discordiny_session";

const BUNGIE_STATE_COOKIE =
  "__Host-discordiny_bungie_state";

const SESSION_DURATION_SECONDS =
  60 * 60 * 24 * 30;

const BUNGIE_STATE_DURATION_SECONDS =
  60 * 10;



/* =========================================================
   OPERATION: CLEANSE // OPERATION: NANITE BREAK
   Shared public Plaguelands activity.
========================================================= */

const CLEANSE_TARGET = 777_777;
const OPNB_MAX_NODES = 15;
const OPNB_HIDDEN_CHANCE = 0.08;
const OPNB_PRESENCE_SECONDS = 20;
const OPNB_ENCOUNTER_RADIUS = 3.25;

const OPNB_NORMAL_ENCOUNTERS = [
  "dresiks",
  "monster",
  "nanitecrew",
  "perfectedsquad",
  "rahndel",
  "servitors",
  "shankswarm",
  "stealthswarm",
  "walker",
] as const;

const OPNB_HIDDEN_ENCOUNTERS = [
  "clear",
  "cyclone",
  "defense",
  "infiltrate",
] as const;

const OPNB_MAP_POLYGON: Array<[number, number]> = [
  [83.716, 53.837],
  [77.586, 46.704],
  [73.222, 44.415],
  [71.248, 37.013],
  [69.689, 30.822],
  [69.17, 26.515],
  [68.131, 21.669],
  [64.287, 20.323],
  [62.936, 14.132],
  [59.507, 10.633],
  [54.001, 9.556],
  [47.455, 9.96],
  [39.975, 9.287],
  [34.053, 9.691],
  [31.559, 12.248],
  [27.195, 13.325],
  [24.598, 13.998],
  [21.896, 12.113],
  [17.533, 11.844],
  [13.689, 14.267],
  [13.273, 18.439],
  [13.377, 24.765],
  [14.728, 30.014],
  [15.559, 36.609],
  [19.507, 39.166],
  [22.208, 42.127],
  [24.702, 45.492],
  [25.533, 50.741],
  [25.948, 56.529],
  [27.299, 63.258],
  [26.884, 68.238],
  [28.65, 71.872],
  [31.975, 76.179],
  [34.26, 81.563],
  [35.507, 88.293],
  [36.962, 93.138],
  [42.053, 93.945],
  [46.105, 96.099],
  [51.611, 97.31],
  [59.923, 94.618],
  [67.3, 90.984],
  [75.3, 86.947],
  [79.768, 78.737],
  [83.923, 71.199],
  [89.118, 63.797],
];
function opnbInsideMap(x: number, y: number) {
  let inside = false;
  for (let i = 0, j = OPNB_MAP_POLYGON.length - 1; i < OPNB_MAP_POLYGON.length; j = i++) {
    const [xi, yi] = OPNB_MAP_POLYGON[i];
    const [xj, yj] = OPNB_MAP_POLYGON[j];
    const intersects =
      (yi > y) !== (yj > y) &&
      x < ((xj - xi) * (y - yi)) / ((yj - yi) || 0.00001) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function opnbDistance(ax: number, ay: number, bx: number, by: number) {
  return Math.hypot(ax - bx, ay - by);
}

function opnbRandomPoint() {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const x = 9 + Math.random() * 82;
    const y = 10 + Math.random() * 80;
    if (opnbInsideMap(x, y)) return { x, y };
  }
  return { x: 50, y: 55 };
}

function opnbEncounterImage(kind: "normal" | "hidden", encounter: string) {
  return kind === "hidden"
    ? `nanitebreak_hidden_${encounter}.png`
    : `nanitebreak_encounter_${encounter}.png`;
}

async function getEventUser(c: any) {
  const sessionId = getCookie(c, SESSION_COOKIE, "host");
  if (!sessionId) return null;
  return await c.env.DB.prepare(`
    SELECT
      sessions.user_id,
      users.username,
      users.global_name
    FROM sessions
    INNER JOIN users ON users.id = sessions.user_id
    WHERE sessions.id = ?
    LIMIT 1
  `).bind(sessionId).first() as {
    user_id: number;
    username: string;
    global_name: string | null;
  } | null;
}

async function ensureCleanseSchema(c: any) {
  await c.env.DB.batch([
    c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS operation_cleanse_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        progress INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `),
    c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS opnb_nodes (
        id TEXT PRIMARY KEY,
        x REAL NOT NULL,
        y REAL NOT NULL,
        kind TEXT NOT NULL,
        encounter TEXT NOT NULL,
        image TEXT NOT NULL,
        spawned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `),
    c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS opnb_player_presence (
        user_id INTEGER PRIMARY KEY,
        x REAL NOT NULL DEFAULT 50,
        y REAL NOT NULL DEFAULT 55,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `),
    c.env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS opnb_player_state (
        user_id INTEGER PRIMARY KEY,
        encounters_cleared INTEGER NOT NULL DEFAULT 0,
        next_weapon_roll INTEGER NOT NULL DEFAULT 3,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `),
  ]);
  await c.env.DB.prepare(`
    INSERT INTO operation_cleanse_state (id, progress)
    VALUES (1, 0)
    ON CONFLICT(id) DO NOTHING
  `).run();
}

type OpnbNodeRow = {
  id: string;
  x: number;
  y: number;
  kind: "normal" | "hidden";
  encounter: string;
  image: string;
  spawned_at?: string;
};

type OpnbPresenceRow = {
  user_id: number;
  x: number;
  y: number;
  updated_at: string;
  username?: string;
  global_name?: string | null;
};

async function ensureOpnbNodes(c: any) {
  const rows = await c.env.DB.prepare(`
    SELECT id, x, y, kind, encounter, image, spawned_at
    FROM opnb_nodes
    ORDER BY spawned_at ASC
  `).all() as { results?: OpnbNodeRow[] };

  let count = rows.results?.length ?? 0;
  const existing = [...(rows.results ?? [])];

  while (count < OPNB_MAX_NODES) {
    let point = opnbRandomPoint();
    for (let retry = 0; retry < 80; retry += 1) {
      if (existing.every((node) => opnbDistance(point.x, point.y, Number(node.x), Number(node.y)) >= 8)) break;
      point = opnbRandomPoint();
    }

    const hidden = Math.random() < OPNB_HIDDEN_CHANCE;
    const pool = hidden ? OPNB_HIDDEN_ENCOUNTERS : OPNB_NORMAL_ENCOUNTERS;
    const encounter = pool[Math.floor(Math.random() * pool.length)];
    const kind: "hidden" | "normal" = hidden ? "hidden" : "normal";
    const node = {
      id: crypto.randomUUID(),
      x: point.x,
      y: point.y,
      kind,
      encounter,
      image: opnbEncounterImage(kind, encounter),
      spawned_at: new Date().toISOString(),
    };

    await c.env.DB.prepare(`
      INSERT INTO opnb_nodes (id, x, y, kind, encounter, image, spawned_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(
      node.id, node.x, node.y, node.kind, node.encounter, node.image, node.spawned_at,
    ).run();

    existing.push(node);
    count += 1;
  }
}

async function opnbWorld(c: any, user: { user_id: number; username: string; global_name: string | null }) {
  await ensureCleanseSchema(c);
  await ensureOpnbNodes(c);

  const now = new Date().toISOString();
  await c.env.DB.prepare(`
    INSERT INTO opnb_player_presence (user_id, x, y, updated_at)
    VALUES (?, 50, 55, ?)
    ON CONFLICT(user_id) DO UPDATE SET updated_at = excluded.updated_at
  `).bind(user.user_id, now).run();

  const self = await c.env.DB.prepare(`
    SELECT user_id, x, y, updated_at
    FROM opnb_player_presence
    WHERE user_id = ?
    LIMIT 1
  `).bind(user.user_id).first() as OpnbPresenceRow | null;

  const cutoff = new Date(Date.now() - OPNB_PRESENCE_SECONDS * 1000).toISOString();
  const players = await c.env.DB.prepare(`
    SELECT
      opnb_player_presence.user_id,
      opnb_player_presence.x,
      opnb_player_presence.y,
      opnb_player_presence.updated_at,
      users.username,
      users.global_name
    FROM opnb_player_presence
    INNER JOIN users ON users.id = opnb_player_presence.user_id
    WHERE opnb_player_presence.updated_at >= ?
    ORDER BY opnb_player_presence.updated_at DESC
  `).bind(cutoff).all() as { results?: Array<OpnbPresenceRow & {
    username: string;
    global_name: string | null;
  }> };

  const nodes = await c.env.DB.prepare(`
    SELECT id, x, y, kind, encounter, image
    FROM opnb_nodes
    ORDER BY spawned_at ASC
    LIMIT ?
  `).bind(OPNB_MAX_NODES).all() as { results?: OpnbNodeRow[] };

  return {
    success: true,
    self: {
      userId: user.user_id,
      username: user.username,
      globalName: user.global_name,
      x: Number(self?.x ?? 50),
      y: Number(self?.y ?? 55),
      updatedAt: self?.updated_at ?? now,
    },
    players: (players.results ?? []).map((player) => ({
      userId: player.user_id,
      username: player.username,
      globalName: player.global_name,
      x: Number(player.x),
      y: Number(player.y),
      updatedAt: player.updated_at,
    })),
    nodes: (nodes.results ?? []).map((node) => ({
      id: node.id,
      x: Number(node.x),
      y: Number(node.y),
      kind: node.kind,
      encounter: node.encounter,
      image: node.image,
    })),
  };
}

app.get("/api/events/operation-cleanse", async (c) => {
  await ensureCleanseSchema(c);
  const state = await c.env.DB.prepare(`
    SELECT progress FROM operation_cleanse_state WHERE id = 1 LIMIT 1
  `).first() as { progress: number } | null;
  const progress = Math.max(0, Math.min(CLEANSE_TARGET, Number(state?.progress ?? 0)));
  return c.json({
    success: true,
    progress,
    target: CLEANSE_TARGET,
    completed: progress >= CLEANSE_TARGET,
  });
});

app.get("/api/events/operation-cleanse/nanite-break/world", async (c) => {
  const user = await getEventUser(c);
  if (!user) return c.json({ success: false, error: "ACCOUNT AUTHENTICATION REQUIRED" }, 401);
  return c.json(await opnbWorld(c, user));
});

app.post("/api/events/operation-cleanse/nanite-break/position", async (c) => {
  const user = await getEventUser(c);
  if (!user) return c.json({ success: false, error: "ACCOUNT AUTHENTICATION REQUIRED" }, 401);
  await ensureCleanseSchema(c);

  let body: { x?: number; y?: number };
  try { body = await c.req.json(); }
  catch { return c.json({ success: false, error: "INVALID POSITION REQUEST" }, 400); }

  const x = Number(body.x);
  const y = Number(body.y);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !opnbInsideMap(x, y)) {
    return c.json({ success: false, error: "DESTINATION IS OUTSIDE THE PLAGUELANDS PERIMETER" }, 400);
  }

  const now = new Date().toISOString();
  await c.env.DB.prepare(`
    INSERT INTO opnb_player_presence (user_id, x, y, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      x = excluded.x,
      y = excluded.y,
      updated_at = excluded.updated_at
  `).bind(user.user_id, x, y, now).run();

  return c.json({
    success: true,
    self: {
      userId: user.user_id,
      username: user.username,
      globalName: user.global_name,
      x, y, updatedAt: now,
    },
  });
});

app.post("/api/events/operation-cleanse/nanite-break/encounters/:id/clear", async (c) => {
  const user = await getEventUser(c);
  if (!user) return c.json({ success: false, error: "ACCOUNT AUTHENTICATION REQUIRED" }, 401);
  await ensureCleanseSchema(c);

  const nodeId = c.req.param("id");
  const node = await c.env.DB.prepare(`
    SELECT id, x, y, kind, encounter, image
    FROM opnb_nodes
    WHERE id = ?
    LIMIT 1
  `).bind(nodeId).first() as OpnbNodeRow | null;

  if (!node) return c.json({ success: false, error: "ENCOUNTER SIGNAL NO LONGER EXISTS" }, 409);

  const presence = await c.env.DB.prepare(`
    SELECT x, y FROM opnb_player_presence WHERE user_id = ? LIMIT 1
  `).bind(user.user_id).first() as { x: number; y: number } | null;

  if (!presence || opnbDistance(Number(presence.x), Number(presence.y), Number(node.x), Number(node.y)) > OPNB_ENCOUNTER_RADIUS) {
    return c.json({ success: false, error: "PLAYER SIGNAL IS NOT WITHIN ENCOUNTER RANGE" }, 403);
  }

  const deleteResult = await c.env.DB.prepare(`
    DELETE FROM opnb_nodes WHERE id = ?
  `).bind(node.id).run();

  if (Number(deleteResult.meta?.changes ?? 0) !== 1) {
    return c.json({ success: false, error: "ENCOUNTER WAS CLEARED BY ANOTHER PLAYER" }, 409);
  }

  const hidden = node.kind === "hidden";
  const multiplier = hidden ? 3 : 1;

  const glimmer = (700 + Math.floor(Math.random() * 801)) * multiplier;
  const cores = (1 + Math.floor(Math.random() * 3)) * multiplier;
  const prisms = (Math.random() < 0.22 ? 1 : 0) * multiplier;
  const xp = hidden
    ? 1200 + Math.floor(Math.random() * 801)
    : 180 + Math.floor(Math.random() * 221);

  let state = await c.env.DB.prepare(`
    SELECT encounters_cleared, next_weapon_roll
    FROM opnb_player_state
    WHERE user_id = ?
    LIMIT 1
  `).bind(user.user_id).first() as {
    encounters_cleared: number;
    next_weapon_roll: number;
  } | null;

  if (!state) {
    const firstRoll = 3 + Math.floor(Math.random() * 3);
    await c.env.DB.prepare(`
      INSERT INTO opnb_player_state (user_id, encounters_cleared, next_weapon_roll)
      VALUES (?, 0, ?)
    `).bind(user.user_id, firstRoll).run();
    state = { encounters_cleared: 0, next_weapon_roll: firstRoll };
  }

  const cleared = Number(state.encounters_cleared) + 1;
  let nextWeaponRoll = Number(state.next_weapon_roll);
  let weapon: { dropped: boolean; name: string | null; rarity: string | null } = {
    dropped: false, name: null, rarity: null,
  };

  if (cleared >= nextWeaponRoll) {
    const statsRow = await c.env.DB.prepare(`
      SELECT stats FROM player_stats WHERE user_id = ? LIMIT 1
    `).bind(user.user_id).first() as { stats: string } | null;

    let baseChance = 0.2;
    if (statsRow?.stats) {
      try {
        const parsed = JSON.parse(statsRow.stats) as {
          weapons?: { exotic_chance?: number; legendary_chance?: number };
        };
        baseChance = Math.max(
          0.05,
          Math.min(
            1,
            Number(parsed.weapons?.exotic_chance ?? 0) +
            Number(parsed.weapons?.legendary_chance ?? 0),
          ),
        );
      } catch {}
    }

    const weaponChance = Math.min(1, hidden ? baseChance * 2 : baseChance);
    if (Math.random() < weaponChance) {
      const catalog = await c.env.DB.prepare(`
        SELECT name, rarity
        FROM weapons
        WHERE lower(source) = 'opnb'
        ORDER BY name
      `).all() as { results?: Array<{ name: string; rarity: string | null }> };

      const owned = await c.env.DB.prepare(`
        SELECT weapon_name FROM player_weapons WHERE user_id = ?
      `).bind(user.user_id).all() as { results?: Array<{ weapon_name: string }> };

      const ownedNames = new Set((owned.results ?? []).map((row) => row.weapon_name.toLowerCase()));
      const available = (catalog.results ?? []).filter((row) => !ownedNames.has(row.name.toLowerCase()));

      if (available.length) {
        const drop = available[Math.floor(Math.random() * available.length)];
        weapon = { dropped: true, name: drop.name, rarity: drop.rarity };
      }
    }
    nextWeaponRoll = cleared + 3 + Math.floor(Math.random() * 3);
  }

  const progressAmount = hidden ? 3 : 1;
  const writes: D1PreparedStatement[] = [
    c.env.DB.prepare(`
      INSERT INTO player_currencies (user_id, currency_name, amount)
      VALUES (?, 'Glimmer', ?)
      ON CONFLICT(user_id, currency_name)
      DO UPDATE SET amount = player_currencies.amount + excluded.amount
    `).bind(user.user_id, glimmer),
    c.env.DB.prepare(`
      INSERT INTO player_upgrade_materials (user_id, material_name, amount)
      VALUES (?, 'Enhancement Core', ?)
      ON CONFLICT(user_id, material_name)
      DO UPDATE SET amount = player_upgrade_materials.amount + excluded.amount
    `).bind(user.user_id, cores),
    c.env.DB.prepare(`
      UPDATE player_profiles
      SET exp = exp + ?, updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ?
    `).bind(xp, user.user_id),
    c.env.DB.prepare(`
      INSERT INTO opnb_player_state (user_id, encounters_cleared, next_weapon_roll, updated_at)
      VALUES (?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(user_id) DO UPDATE SET
        encounters_cleared = excluded.encounters_cleared,
        next_weapon_roll = excluded.next_weapon_roll,
        updated_at = CURRENT_TIMESTAMP
    `).bind(user.user_id, cleared, nextWeaponRoll),
    c.env.DB.prepare(`
      UPDATE operation_cleanse_state
      SET progress = MIN(?, progress + ?), updated_at = CURRENT_TIMESTAMP
      WHERE id = 1
    `).bind(CLEANSE_TARGET, progressAmount),
  ];

  if (prisms > 0) {
    writes.push(c.env.DB.prepare(`
      INSERT INTO player_upgrade_materials (user_id, material_name, amount)
      VALUES (?, 'Enhancement Prism', ?)
      ON CONFLICT(user_id, material_name)
      DO UPDATE SET amount = player_upgrade_materials.amount + excluded.amount
    `).bind(user.user_id, prisms));
  }

  if (weapon.dropped && weapon.name) {
    writes.push(c.env.DB.prepare(`
      INSERT INTO player_weapons (user_id, weapon_name, masterwork)
      VALUES (?, ?, 0)
      ON CONFLICT(user_id, weapon_name) DO NOTHING
    `).bind(user.user_id, weapon.name));
  }

  await c.env.DB.batch(writes);
  await ensureOpnbNodes(c);

  const progressRow = await c.env.DB.prepare(`
    SELECT progress FROM operation_cleanse_state WHERE id = 1 LIMIT 1
  `).first() as { progress: number } | null;

  const rewards: Record<string, number> = {
    Glimmer: glimmer,
    "Enhancement Core": cores,
  };
  if (prisms > 0) rewards["Enhancement Prism"] = prisms;

  return c.json({
    success: true,
    hidden,
    rewards,
    xp,
    weapon,
    cleanseProgress: Number(progressRow?.progress ?? 0),
    cleanseTarget: CLEANSE_TARGET,
  });
});



/* =========================================================
   API ROOT
========================================================= */

app.get("/api/", (c) => {
  return c.json({
    name: "Discordiny",
  });
});

/* =========================================================
   TERMINAL - ACCOUNT LIBRARY
========================================================= */
const TERMINAL_ORIGIN = "https://terminal.discordiny.com";
const TERMINAL_URL = "https://terminal.discordiny.com/";
const TERMINAL_ROOT_CODE = "ROOT.INITIATE.KEY=8556";
const TERMINAL_ROOT_URL = "https://root.discordiny.com/5dfg46df4gs4gs6";
const TERMINAL_ADMIN_USER_ID = 1;

function terminalCors(c: any) {
  if (c.req.header("Origin") === TERMINAL_ORIGIN) {
    c.header("Access-Control-Allow-Origin", TERMINAL_ORIGIN);
    c.header("Access-Control-Allow-Credentials", "true");
    c.header("Vary", "Origin");
  }
}
app.options("/api/terminal/*", (c) => {
  terminalCors(c);
  c.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  c.header("Access-Control-Allow-Headers", "Content-Type");
  return c.body(null, 204);
});
app.use("/api/terminal/*", async (c, next) => { await next(); terminalCors(c); });

async function getTerminalUser(c: any) {
  const sessionId = getCookie(c, SESSION_COOKIE, "host");
  if (!sessionId) return null;
  const row = await c.env.DB.prepare(`SELECT sessions.user_id, sessions.expires_at, users.discord_id, users.username, users.global_name, users.avatar FROM sessions INNER JOIN users ON users.id=sessions.user_id WHERE sessions.id=? LIMIT 1`).bind(sessionId).first() as {user_id:number;expires_at:string;discord_id:string;username:string;global_name:string|null;avatar:string|null}|null;
  if (!row || new Date(row.expires_at).getTime() <= Date.now()) return null;
  return row;
}
async function ensureTerminalRow(c:any,userId:number){
  await c.env.DB.prepare(`INSERT INTO player_terminal_access (user_id,terminal_unlocked,root_unlocked) VALUES (?,0,0) ON CONFLICT(user_id) DO NOTHING`).bind(userId).run();
}

const RELIC_EMBLEM_CODE = "EAJD-E24A-8J4K";
const RELIC_TYPE = "01100001 01100101 01110011 00110010 00110101 00110110";
const RELIC_KEY = "CONSUME";
const RELIC_CIPHER = "UPoq6U77vCS13V+u9NQfIw==";
const RELIC_PHASE_NAMES = ["", "Awakened Relic", "Cracked Relic", "Restored Relic", "Enhanced Relic", "Perfected Relic"] as const;

function createRelicRevealOrder() {
  const order = Array.from({ length: 12 }, (_, i) => i);
  const random = new Uint32Array(12);
  crypto.getRandomValues(random);
  for (let i = order.length - 1; i > 0; i--) {
    const j = random[i] % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

function parseRelicRevealOrder(raw: string | null | undefined) {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (!Array.isArray(value) || value.length !== 12) return null;
    const order = value.map(Number);
    const unique = new Set(order);
    if (unique.size !== 12 || order.some(n => !Number.isInteger(n) || n < 0 || n > 11)) return null;
    return order;
  } catch {
    return null;
  }
}

async function ensureRelicProgress(c: any, userId: number) {
  await c.env.DB.prepare(`
    INSERT INTO player_relic_progress (user_id, phase, reveal_order)
    VALUES (?, 1, '')
    ON CONFLICT(user_id) DO NOTHING
  `).bind(userId).run();

  let row = await c.env.DB.prepare(`
    SELECT phase, reveal_order, completed_at
    FROM player_relic_progress
    WHERE user_id=?
    LIMIT 1
  `).bind(userId).first() as { phase:number; reveal_order:string; completed_at:string|null } | null;

  let order = parseRelicRevealOrder(row?.reveal_order);
  if (!order) {
    order = createRelicRevealOrder();
    await c.env.DB.prepare(`
      UPDATE player_relic_progress
      SET reveal_order=?, updated_at=CURRENT_TIMESTAMP
      WHERE user_id=?
    `).bind(JSON.stringify(order), userId).run();
    row = { phase: row?.phase ?? 1, reveal_order: JSON.stringify(order), completed_at: row?.completed_at ?? null };
  }

  const phase = Math.max(1, Math.min(5, Number(row?.phase ?? 1)));
  return { phase, order, completed_at: row?.completed_at ?? null };
}

function relicPublicState(progress: { phase:number; order:number[]; completed_at:string|null }) {
  const compact = RELIC_EMBLEM_CODE.replace(/-/g, "");
  const revealCount = progress.phase === 1 ? 0 : Math.min(12, (progress.phase - 1) * 3);
  const revealed = new Set(progress.order.slice(0, revealCount));
  const chars = Array.from(compact, (ch, i) => revealed.has(i) ? ch : "□");
  const maskedCode = `${chars.slice(0,4).join("")}-${chars.slice(4,8).join("")}-${chars.slice(8,12).join("")}`;
  return {
    phase: progress.phase,
    phaseName: RELIC_PHASE_NAMES[progress.phase],
    maskedCode,
    revealedCount: revealCount,
    complete: progress.phase === 5,
    final: progress.phase === 5 ? {
      type: RELIC_TYPE,
      key: RELIC_KEY,
      cipher: RELIC_CIPHER,
    } : null,
  };
}

async function getRelicPublicState(c: any, userId: number) {
  return relicPublicState(await ensureRelicProgress(c, userId));
}

async function advanceRelicPhase(c: any, userId: number, fromPhase: number, toPhase: number) {
  const current = await ensureRelicProgress(c, userId);
  if (current.phase !== fromPhase) {
    return { relic: relicPublicState(current), advanced: false };
  }

  const now = new Date().toISOString();
  await c.env.DB.prepare(`
    UPDATE player_relic_progress
    SET phase=?,
        updated_at=?,
        completed_at=CASE WHEN ?=5 THEN COALESCE(completed_at, ?) ELSE completed_at END
    WHERE user_id=? AND phase=?
  `).bind(toPhase, now, toPhase, now, userId, fromPhase).run();

  return {
    relic: relicPublicState({
      ...current,
      phase: toPhase,
      completed_at: toPhase === 5 ? (current.completed_at ?? now) : current.completed_at,
    }),
    advanced: true,
  };
}

app.get("/api/terminal/status", async c => {
  const u=await getTerminalUser(c);
  if(!u) return c.json({authenticated:false,terminalUnlocked:false,rootUnlocked:false,isAdmin:false});
  await ensureTerminalRow(c,u.user_id);
  const x=await c.env.DB.prepare(`SELECT terminal_unlocked,root_unlocked,unknown_signal_resolved FROM player_terminal_access WHERE user_id=?`).bind(u.user_id).first() as {terminal_unlocked:number;root_unlocked:number;unknown_signal_resolved:number}|null;
  return c.json({authenticated:true,terminalUnlocked:!!x?.terminal_unlocked,rootUnlocked:!!x?.root_unlocked,unknownSignalResolved:!!x?.unknown_signal_resolved,isAdmin:u.user_id===1,user:{id:u.user_id,discord_id:u.discord_id,username:u.username,global_name:u.global_name,avatar:u.avatar}});
});

app.post("/api/terminal/unlock", async c => {
  const u=await getTerminalUser(c);
  if(!u) return c.json({success:false,error:"ACCOUNT AUTHENTICATION REQUIRED"},401);
  const now=new Date().toISOString();
  await c.env.DB.prepare(`INSERT INTO player_terminal_access (user_id,terminal_unlocked,root_unlocked,terminal_unlocked_at) VALUES (?,1,0,?) ON CONFLICT(user_id) DO UPDATE SET terminal_unlocked=1, terminal_unlocked_at=COALESCE(player_terminal_access.terminal_unlocked_at,excluded.terminal_unlocked_at)`).bind(u.user_id,now).run();
  return c.json({success:true,redirectUrl:TERMINAL_URL});
});

app.get("/api/terminal/library", async c => {
  const u=await getTerminalUser(c);
  if(!u) return c.json({authenticated:false,error:"ACCOUNT AUTHENTICATION REQUIRED"},401);
  await ensureTerminalRow(c,u.user_id);
  const x=await c.env.DB.prepare(`SELECT terminal_unlocked,root_unlocked,unknown_signal_resolved FROM player_terminal_access WHERE user_id=?`).bind(u.user_id).first() as {terminal_unlocked:number;root_unlocked:number;unknown_signal_resolved:number}|null;
  if(!x?.terminal_unlocked) return c.json({authenticated:true,terminalUnlocked:false,error:"TERMINAL NOT DISCOVERED"},403);
  const f=await c.env.DB.prepare(`SELECT terminal_files.id,terminal_files.code,terminal_files.title,terminal_files.subtitle,terminal_files.classification,terminal_files.content,player_terminal_files.discovered_at FROM player_terminal_files INNER JOIN terminal_files ON terminal_files.id=player_terminal_files.file_id WHERE player_terminal_files.user_id=? ORDER BY player_terminal_files.discovered_at DESC`).bind(u.user_id).all();
  const relic=await getRelicPublicState(c,u.user_id);
  return c.json({authenticated:true,terminalUnlocked:true,rootUnlocked:!!x.root_unlocked,unknownSignalResolved:!!x.unknown_signal_resolved,isAdmin:u.user_id===1,files:f.results,relic,user:{id:u.user_id,discord_id:u.discord_id,username:u.username,global_name:u.global_name,avatar:u.avatar}});
});

app.get("/api/terminal/relic", async c => {
  const u=await getTerminalUser(c);
  if(!u) return c.json({success:false,error:"ACCOUNT AUTHENTICATION REQUIRED"},401);
  await ensureTerminalRow(c,u.user_id);
  const access=await c.env.DB.prepare(`SELECT terminal_unlocked FROM player_terminal_access WHERE user_id=?`).bind(u.user_id).first() as {terminal_unlocked:number}|null;
  if(!access?.terminal_unlocked) return c.json({success:false,error:"TERMINAL NOT DISCOVERED"},403);
  return c.json({success:true,relic:await getRelicPublicState(c,u.user_id)});
});

app.post("/api/terminal/execute", async c => {
  const u=await getTerminalUser(c); if(!u) return c.json({success:false,error:"ACCOUNT AUTHENTICATION REQUIRED"},401);
  let body:{code?:string}; try{body=await c.req.json()}catch{return c.json({success:false,error:"INVALID TERMINAL REQUEST"},400)}
  const code=body.code?.trim(); if(!code) return c.json({success:false,error:"ACCESS CODE REQUIRED"},400);
  await ensureTerminalRow(c,u.user_id);
  const access=await c.env.DB.prepare(`SELECT terminal_unlocked FROM player_terminal_access WHERE user_id=?`).bind(u.user_id).first() as {terminal_unlocked:number}|null;
  if(!access?.terminal_unlocked) return c.json({success:false,error:"TERMINAL NOT DISCOVERED"},403);
  if(code.toUpperCase()===TERMINAL_ROOT_CODE){
    await c.env.DB.prepare(`UPDATE player_terminal_access SET root_unlocked=1,root_unlocked_at=COALESCE(root_unlocked_at,?) WHERE user_id=?`).bind(new Date().toISOString(),u.user_id).run();
    return c.json({success:true,type:"root",rootUnlocked:true,redirectUrl:TERMINAL_ROOT_URL});
  }
  if(code.toUpperCase()==="BACKWASH"){
    const progress=await advanceRelicPhase(c,u.user_id,2,3);
    return c.json({
      success:true,
      type:"backwash",
      relic:progress.relic,
      relicAdvanced:progress.advanced,
      relicTransition:progress.advanced ? {from:2,to:3} : null
    });
  }
  let requestedRelicTransition:null|{from:number;to:number}=null;
  if(code.toUpperCase()==="ASCENSION.RELIC-OVERRIDE.KEY=WHM742") requestedRelicTransition={from:3,to:4};
  if(code.toUpperCase()==="RED-CORAL.RELIC-OVERRIDE.KEY=CVB786") requestedRelicTransition={from:4,to:5};
  const file=await c.env.DB.prepare(`SELECT id,code,title,subtitle,classification,content FROM terminal_files WHERE lower(code)=lower(?) LIMIT 1`).bind(code).first() as {id:number;code:string;title:string;subtitle:string;classification:string;content:string}|null;
  if(!file) return c.json({success:false,error:"ACCESS CODE NOT RECOGNIZED"},404);
  await c.env.DB.prepare(`INSERT INTO player_terminal_files (user_id,file_id,discovered_at) VALUES (?,?,?) ON CONFLICT(user_id,file_id) DO NOTHING`).bind(u.user_id,file.id,new Date().toISOString()).run();

  const unknownSignalResolved=file.code.toUpperCase()==="UH3C";
  if(unknownSignalResolved){
    await c.env.DB.prepare(`UPDATE player_terminal_access SET unknown_signal_resolved=1 WHERE user_id=?`).bind(u.user_id).run();
  }

  let relic=await getRelicPublicState(c,u.user_id);
  let relicAdvanced=false;
  let relicTransition:null|{from:number;to:number}=null;
  if(file.code.toUpperCase()==="CBME"){
    const progress=await advanceRelicPhase(c,u.user_id,1,2);
    relic=progress.relic;
    relicAdvanced=progress.advanced;
    if(progress.advanced) relicTransition={from:1,to:2};
  } else if(requestedRelicTransition){
    const progress=await advanceRelicPhase(c,u.user_id,requestedRelicTransition.from,requestedRelicTransition.to);
    relic=progress.relic;
    relicAdvanced=progress.advanced;
    if(progress.advanced) relicTransition=requestedRelicTransition;
  }

  return c.json({success:true,type:"file",file,unknownSignalResolved,relic,relicAdvanced,relicTransition});
});

app.post("/api/terminal/root-access", async c => {
  const u=await getTerminalUser(c); if(!u) return c.json({success:false,error:"ACCOUNT AUTHENTICATION REQUIRED"},401);
  const x=await c.env.DB.prepare(`SELECT root_unlocked FROM player_terminal_access WHERE user_id=?`).bind(u.user_id).first() as {root_unlocked:number}|null;
  if(!x?.root_unlocked) return c.json({success:false,error:"ROOT ACCESS NOT DISCOVERED"},403);
  return c.json({success:true,redirectUrl:TERMINAL_ROOT_URL});
});

app.get("/api/terminal/admin/files", async c => {
  const u=await getTerminalUser(c); if(!u||u.user_id!==TERMINAL_ADMIN_USER_ID) return c.json({error:"ADMINISTRATOR ACCESS REQUIRED"},403);
  const f=await c.env.DB.prepare(`SELECT id,code,title,subtitle,classification,content,created_by,created_at,updated_at FROM terminal_files ORDER BY updated_at DESC,id DESC`).all();
  return c.json({success:true,files:f.results});
});

app.get("/api/terminal/admin/users", async c => {
  const u=await getTerminalUser(c);
  if(!u||u.user_id!==TERMINAL_ADMIN_USER_ID) return c.json({error:"ADMINISTRATOR ACCESS REQUIRED"},403);
  const name=(c.req.query("name")??"").trim();
  if(!name) return c.json({success:true,users:[]});
  const escaped=name.replace(/[\\%_]/g,m=>`\\${m}`);
  const pattern=`%${escaped}%`;
  const users=await c.env.DB.prepare(`SELECT id,discord_id,username,global_name,avatar FROM users WHERE username LIKE ? ESCAPE '\\' COLLATE NOCASE OR global_name LIKE ? ESCAPE '\\' COLLATE NOCASE ORDER BY CASE WHEN username = ? COLLATE NOCASE THEN 0 WHEN global_name = ? COLLATE NOCASE THEN 1 ELSE 2 END,username COLLATE NOCASE ASC,id ASC LIMIT 25`).bind(pattern,pattern,name,name).all();
  return c.json({success:true,users:users.results});
});

app.get("/api/terminal/admin/users/:id/discoveries", async c => {
  const u=await getTerminalUser(c);
  if(!u||u.user_id!==TERMINAL_ADMIN_USER_ID) return c.json({error:"ADMINISTRATOR ACCESS REQUIRED"},403);
  const userId=Number(c.req.param("id"));
  if(!Number.isInteger(userId)||userId<=0) return c.json({error:"INVALID USER ID"},400);
  const target=await c.env.DB.prepare(`SELECT id,discord_id,username,global_name,avatar FROM users WHERE id=? LIMIT 1`).bind(userId).first();
  if(!target) return c.json({error:"USER NOT FOUND"},404);
  const discoveries=await c.env.DB.prepare(`SELECT terminal_files.id,terminal_files.code,terminal_files.title,terminal_files.subtitle,terminal_files.classification,player_terminal_files.discovered_at FROM player_terminal_files INNER JOIN terminal_files ON terminal_files.id=player_terminal_files.file_id WHERE player_terminal_files.user_id=? ORDER BY player_terminal_files.discovered_at DESC,terminal_files.id DESC`).bind(userId).all();
  const relic=await getRelicPublicState(c,userId);
  return c.json({success:true,user:target,discoveries:discoveries.results,relic});
});

app.put("/api/terminal/admin/users/:id/relic", async c => {
  const u=await getTerminalUser(c);
  if(!u||u.user_id!==TERMINAL_ADMIN_USER_ID) return c.json({error:"ADMINISTRATOR ACCESS REQUIRED"},403);
  const userId=Number(c.req.param("id"));
  if(!Number.isInteger(userId)||userId<=0) return c.json({error:"INVALID USER ID"},400);
  const target=await c.env.DB.prepare(`SELECT id FROM users WHERE id=? LIMIT 1`).bind(userId).first();
  if(!target) return c.json({error:"USER NOT FOUND"},404);
  let body:{phase?:number}; try{body=await c.req.json()}catch{return c.json({error:"INVALID RELIC REQUEST"},400)}
  const phase=Number(body.phase);
  if(!Number.isInteger(phase)||phase<1||phase>5) return c.json({error:"RELIC PHASE MUST BE BETWEEN 1 AND 5"},400);

  const current=await ensureRelicProgress(c,userId);
  const now=new Date().toISOString();
  await c.env.DB.prepare(`
    UPDATE player_relic_progress
    SET phase=?, updated_at=?,
        completed_at=CASE WHEN ?=5 THEN COALESCE(completed_at, ?) ELSE NULL END
    WHERE user_id=?
  `).bind(phase,now,phase,now,userId).run();

  return c.json({success:true,relic:relicPublicState({...current,phase,completed_at:phase===5?(current.completed_at??now):null})});
});

app.delete("/api/terminal/admin/users/:id/discoveries/:fileId", async c => {
  const u=await getTerminalUser(c);
  if(!u||u.user_id!==TERMINAL_ADMIN_USER_ID) return c.json({error:"ADMINISTRATOR ACCESS REQUIRED"},403);
  const userId=Number(c.req.param("id"));
  const fileId=Number(c.req.param("fileId"));
  if(!Number.isInteger(userId)||userId<=0||!Number.isInteger(fileId)||fileId<=0) return c.json({error:"INVALID USER OR FILE ID"},400);
  const file=await c.env.DB.prepare(`SELECT id,code,title FROM terminal_files WHERE id=? LIMIT 1`).bind(fileId).first() as {id:number;code:string;title:string}|null;
  if(!file) return c.json({error:"TERMINAL FILE NOT FOUND"},404);
  const result=await c.env.DB.prepare(`DELETE FROM player_terminal_files WHERE user_id=? AND file_id=?`).bind(userId,fileId).run();
  if(!result.meta.changes) return c.json({error:"FILE WAS NOT DISCOVERED BY THIS USER"},404);
  if(file.code.trim().toUpperCase()==="UH3C"){
    await c.env.DB.prepare(`UPDATE player_terminal_access SET unknown_signal_resolved=0 WHERE user_id=?`).bind(userId).run();
  }
  return c.json({success:true,resetFile:{id:file.id,code:file.code,title:file.title}});
});
app.post("/api/terminal/admin/files", async c => {
  const u=await getTerminalUser(c); if(!u||u.user_id!==1) return c.json({error:"ADMINISTRATOR ACCESS REQUIRED"},403);
  let b:{code?:string;title?:string;subtitle?:string;classification?:string;content?:string}; try{b=await c.req.json()}catch{return c.json({error:"INVALID FILE REQUEST"},400)}
  const code=b.code?.trim(),title=b.title?.trim(); if(!code||!title)return c.json({error:"ACCESS CODE AND TITLE ARE REQUIRED"},400);
  try{const r=await c.env.DB.prepare(`INSERT INTO terminal_files (code,title,subtitle,classification,content,created_by) VALUES (?,?,?,?,?,?)`).bind(code,title,b.subtitle?.trim()??"",b.classification?.trim()??"",b.content??"",u.user_id).run();return c.json({success:true,id:r.meta.last_row_id})}catch{return c.json({error:"ACCESS CODE ALREADY EXISTS OR FILE COULD NOT BE CREATED"},409)}
});
app.put("/api/terminal/admin/files/:id", async c => {
  const u=await getTerminalUser(c); if(!u||u.user_id!==1)return c.json({error:"ADMINISTRATOR ACCESS REQUIRED"},403); const id=Number(c.req.param("id"));
  let b:{code?:string;title?:string;subtitle?:string;classification?:string;content?:string};try{b=await c.req.json()}catch{return c.json({error:"INVALID FILE REQUEST"},400)}
  if(!b.code?.trim()||!b.title?.trim())return c.json({error:"ACCESS CODE AND TITLE ARE REQUIRED"},400);
  try{const r=await c.env.DB.prepare(`UPDATE terminal_files SET code=?,title=?,subtitle=?,classification=?,content=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`).bind(b.code.trim(),b.title.trim(),b.subtitle?.trim()??"",b.classification?.trim()??"",b.content??"",id).run();return r.meta.changes?c.json({success:true}):c.json({error:"FILE NOT FOUND"},404)}catch{return c.json({error:"ACCESS CODE ALREADY EXISTS OR FILE COULD NOT BE UPDATED"},409)}
});
app.delete("/api/terminal/admin/files/:id", async c => {
  const u=await getTerminalUser(c);if(!u||u.user_id!==1)return c.json({error:"ADMINISTRATOR ACCESS REQUIRED"},403);const id=Number(c.req.param("id"));
  const r=await c.env.DB.prepare(`DELETE FROM terminal_files WHERE id=?`).bind(id).run();return r.meta.changes?c.json({success:true}):c.json({error:"FILE NOT FOUND"},404);
});


/* =========================================================
   ROOT - LIVE FILESYSTEM + DISCORDINY ADMIN
========================================================= */

const ROOT_ORIGIN = "https://root.discordiny.com";
const ROOT_ADMIN_USER_ID = 1;

const ROOT_LOGINS = [
  {
    name: "ADMIN",
    username: "admin",
    password: "admin",
    level: 1,
  },
  {
    name: "WILHELMINA",
    username: "wlhlm.bray",
    password: "XJ57-4BA6-QSM9",
    level: 2,
  },
  {
    name: "CLOVIS",
    username: "The Lord of Logic, King of Code",
    password: "TELL YOURSELF A STORY... LET THE STORY TWIST IN UNLIKELY DIRECTIONS",
    level: 3,
  },
] as const;

function rootCors(c: any) {
  if (c.req.header("Origin") === ROOT_ORIGIN) {
    c.header("Access-Control-Allow-Origin", ROOT_ORIGIN);
    c.header("Access-Control-Allow-Credentials", "true");
    c.header("Vary", "Origin");
  }
}

app.options("/api/root/*", (c) => {
  rootCors(c);
  c.header(
    "Access-Control-Allow-Methods",
    "GET, POST, PUT, DELETE, OPTIONS",
  );
  c.header("Access-Control-Allow-Headers", "Content-Type");
  return c.body(null, 204);
});

app.use("/api/root/*", async (c, next) => {
  await next();
  rootCors(c);
});

function normalizeRootFsPath(value: unknown): string {
  return String(value ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .replace(/\/{2,}/g, "/");
}

function validRootFsPath(value: string): boolean {
  if (!value || value.length > 500) return false;
  const parts = value.split("/");
  return parts.every(
    (part) =>
      part.length > 0 &&
      part.length <= 120 &&
      part !== "." &&
      part !== ".." &&
      !/[\u0000-\u001f]/.test(part),
  );
}

function normalizeRootAssetReference(value: unknown): string | null {
  const path = normalizeRootFsPath(value);
  if (!path) return null;

  const lower = path.toLowerCase();
  if (lower.startsWith("assets/root/")) {
    return path.slice("assets/root/".length);
  }

  if (lower.startsWith("discordiny/assets/root/")) {
    return path.slice("discordiny/assets/root/".length);
  }

  return path;
}

async function requireRootAdmin(c: any) {
  const user = await getTerminalUser(c);
  if (!user || user.user_id !== ROOT_ADMIN_USER_ID) {
    return null;
  }
  return user;
}

app.get("/api/root/status", async (c) => {
  const user = await getTerminalUser(c);

  if (!user) {
    return c.json({
      authenticated: false,
      isAdmin: false,
      savedAuthorizationLevel: 0,
    });
  }

  const saved = await c.env.DB.prepare(
    `SELECT authorization_level
     FROM player_root_authorization
     WHERE user_id = ?
     LIMIT 1`,
  ).bind(user.user_id).first<{ authorization_level: number }>();

  return c.json({
    authenticated: true,
    isAdmin: user.user_id === ROOT_ADMIN_USER_ID,
    savedAuthorizationLevel: Math.max(
      0,
      Math.min(3, Number(saved?.authorization_level) || 0),
    ),
    user: {
      id: user.user_id,
      discord_id: user.discord_id,
      username: user.username,
      global_name: user.global_name,
      avatar: user.avatar,
    },
  });
});

app.post("/api/root/login", async (c) => {
  const user = await getTerminalUser(c);

  if (!user) {
    return c.json(
      {
        success: false,
        error: "DISCORDINY ACCOUNT AUTHENTICATION REQUIRED",
      },
      401,
    );
  }

  let body: { username?: string; password?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json(
      { success: false, error: "INVALID ROOT LOGIN REQUEST" },
      400,
    );
  }

  const username = String(body.username ?? "").trim();
  const password = String(body.password ?? "").trim();

  const rootLogin = ROOT_LOGINS.find(
    (candidate) =>
      candidate.username === username &&
      candidate.password === password,
  );

  if (!rootLogin) {
    return c.json(
      {
        success: false,
        error: "AUTHENTICATION FAILURE // INVALID ROOT CREDENTIALS",
      },
      401,
    );
  }

  const now = new Date().toISOString();

  await c.env.DB.prepare(
    `INSERT INTO player_root_authorization (
       user_id,
       authorization_level,
       first_authorized_at,
       last_authorized_at
     )
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       authorization_level =
         MAX(player_root_authorization.authorization_level,
             excluded.authorization_level),
       last_authorized_at = excluded.last_authorized_at`,
  ).bind(
    user.user_id,
    rootLogin.level,
    now,
    now,
  ).run();

  const saved = await c.env.DB.prepare(
    `SELECT authorization_level
     FROM player_root_authorization
     WHERE user_id = ?
     LIMIT 1`,
  ).bind(user.user_id).first<{ authorization_level: number }>();

  return c.json({
    success: true,
    name: rootLogin.name,
    authorizationLevel: rootLogin.level,
    savedAuthorizationLevel: Math.max(
      rootLogin.level,
      Number(saved?.authorization_level) || 0,
    ),
  });
});

app.post("/api/root/resume", async (c) => {
  const user = await getTerminalUser(c);

  if (!user) {
    return c.json(
      {
        success: false,
        error: "DISCORDINY ACCOUNT AUTHENTICATION REQUIRED",
      },
      401,
    );
  }

  const saved = await c.env.DB.prepare(
    `SELECT authorization_level
     FROM player_root_authorization
     WHERE user_id = ?
     LIMIT 1`,
  ).bind(user.user_id).first<{ authorization_level: number }>();

  const level = Math.max(
    0,
    Math.min(3, Number(saved?.authorization_level) || 0),
  );

  if (level < 1) {
    return c.json(
      {
        success: false,
        error: "NO SAVED ROOT AUTHORIZATION",
      },
      404,
    );
  }

  const name =
    level >= 3
      ? "CLOVIS"
      : level >= 2
        ? "WILHELMINA"
        : "ADMIN";

  return c.json({
    success: true,
    name,
    authorizationLevel: level,
  });
});

app.get("/api/root/content", async (c) => {
  const [directories, files] = await Promise.all([
    c.env.DB.prepare(
      `SELECT id, path, created_by, created_at, updated_at
       FROM root_directories
       ORDER BY path COLLATE NOCASE ASC`,
    ).all(),
    c.env.DB.prepare(
      `SELECT
         id,
         directory_path,
         filename,
         title,
         description,
         embed_description,
         authorization_level,
         authorization_status,
         fields_json,
         images_json,
         created_by,
         created_at,
         updated_at
       FROM root_files
       ORDER BY directory_path COLLATE NOCASE ASC,
                filename COLLATE NOCASE ASC`,
    ).all(),
  ]);

  return c.json({
    success: true,
    directories: directories.results,
    files: files.results,
  });
});

app.post("/api/root/admin/directories", async (c) => {
  const user = await requireRootAdmin(c);
  if (!user) {
    return c.json({ error: "ADMINISTRATOR ACCESS REQUIRED" }, 403);
  }

  let body: { path?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "INVALID DIRECTORY REQUEST" }, 400);
  }

  const path = normalizeRootFsPath(body.path);
  if (!validRootFsPath(path)) {
    return c.json({ error: "INVALID DIRECTORY PATH" }, 400);
  }

  const parts = path.split("/");
  const statements = parts.map((_, index) => {
    const currentPath = parts.slice(0, index + 1).join("/");
    return c.env.DB.prepare(
      `INSERT INTO root_directories
         (path, created_by, created_at, updated_at)
       VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
       ON CONFLICT(path) DO NOTHING`,
    ).bind(currentPath, user.user_id);
  });

  await c.env.DB.batch(statements);
  return c.json({ success: true, path });
});

app.delete("/api/root/admin/directories", async (c) => {
  const user = await requireRootAdmin(c);
  if (!user) {
    return c.json({ error: "ADMINISTRATOR ACCESS REQUIRED" }, 403);
  }

  let body: { path?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "INVALID DIRECTORY REQUEST" }, 400);
  }

  const path = normalizeRootFsPath(body.path);
  if (!validRootFsPath(path)) {
    return c.json({ error: "INVALID DIRECTORY PATH" }, 400);
  }

  await c.env.DB.batch([
    c.env.DB.prepare(
      `DELETE FROM root_files
       WHERE directory_path = ?
          OR directory_path LIKE ?`,
    ).bind(path, `${path}/%`),
    c.env.DB.prepare(
      `DELETE FROM root_directories
       WHERE path = ?
          OR path LIKE ?`,
    ).bind(path, `${path}/%`),
  ]);

  return c.json({ success: true });
});

app.post("/api/root/admin/files", async (c) => {
  const user = await requireRootAdmin(c);
  if (!user) {
    return c.json({ error: "ADMINISTRATOR ACCESS REQUIRED" }, 403);
  }

  let body: {
    directoryPath?: string;
    filename?: string;
    title?: string;
    description?: string;
    embedDescription?: string;
    authorizationLevel?: number;
    authorizationStatus?: string;
    fields?: unknown[];
    images?: unknown[];
  };

  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "INVALID FILE REQUEST" }, 400);
  }

  const directoryPath = normalizeRootFsPath(body.directoryPath);
  const filename = String(body.filename ?? "").trim();

  if (
    (directoryPath && !validRootFsPath(directoryPath)) ||
    !filename ||
    filename.length > 160 ||
    filename === "." ||
    filename === ".." ||
    /[\/\\\u0000-\u001f]/.test(filename)
  ) {
    return c.json({ error: "INVALID FILE PATH" }, 400);
  }

  const level = Math.max(
    1,
    Math.min(3, Math.trunc(Number(body.authorizationLevel) || 1)),
  );
  const status =
    String(body.authorizationStatus ?? "AUTHORIZED").trim() ||
    "AUTHORIZED";

  const fields = Array.isArray(body.fields) ? body.fields : [];
  const images = (Array.isArray(body.images) ? body.images : [])
    .map(normalizeRootAssetReference)
    .filter((value): value is string => Boolean(value));

  if (directoryPath) {
    const parts = directoryPath.split("/");
    await c.env.DB.batch(
      parts.map((_, index) =>
        c.env.DB.prepare(
          `INSERT INTO root_directories
             (path, created_by, created_at, updated_at)
           VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
           ON CONFLICT(path) DO NOTHING`,
        ).bind(parts.slice(0, index + 1).join("/"), user.user_id),
      ),
    );
  }

  try {
    const result = await c.env.DB.prepare(
      `INSERT INTO root_files (
         directory_path,
         filename,
         title,
         description,
         embed_description,
         authorization_level,
         authorization_status,
         fields_json,
         images_json,
         created_by,
         created_at,
         updated_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    ).bind(
      directoryPath,
      filename,
      String(body.title ?? "").trim(),
      String(body.description ?? ""),
      String(body.embedDescription ?? ""),
      level,
      status,
      JSON.stringify(fields),
      JSON.stringify(images),
      user.user_id,
    ).run();

    return c.json({
      success: true,
      id: result.meta.last_row_id,
    });
  } catch {
    return c.json(
      { error: "FILE ALREADY EXISTS OR COULD NOT BE CREATED" },
      409,
    );
  }
});

app.put("/api/root/admin/files/:id", async (c) => {
  const user = await requireRootAdmin(c);
  if (!user) {
    return c.json({ error: "ADMINISTRATOR ACCESS REQUIRED" }, 403);
  }

  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: "INVALID FILE ID" }, 400);
  }

  let body: {
    directoryPath?: string;
    filename?: string;
    title?: string;
    description?: string;
    embedDescription?: string;
    authorizationLevel?: number;
    authorizationStatus?: string;
    fields?: unknown[];
    images?: unknown[];
  };

  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "INVALID FILE REQUEST" }, 400);
  }

  const directoryPath = normalizeRootFsPath(body.directoryPath);
  const filename = String(body.filename ?? "").trim();

  if (
    (directoryPath && !validRootFsPath(directoryPath)) ||
    !filename ||
    filename.length > 160 ||
    filename === "." ||
    filename === ".." ||
    /[\/\\\u0000-\u001f]/.test(filename)
  ) {
    return c.json({ error: "INVALID FILE PATH" }, 400);
  }

  const level = Math.max(
    1,
    Math.min(3, Math.trunc(Number(body.authorizationLevel) || 1)),
  );
  const status =
    String(body.authorizationStatus ?? "AUTHORIZED").trim() ||
    "AUTHORIZED";
  const fields = Array.isArray(body.fields) ? body.fields : [];
  const images = (Array.isArray(body.images) ? body.images : [])
    .map(normalizeRootAssetReference)
    .filter((value): value is string => Boolean(value));

  if (directoryPath) {
    const parts = directoryPath.split("/");
    await c.env.DB.batch(
      parts.map((_, index) =>
        c.env.DB.prepare(
          `INSERT INTO root_directories
             (path, created_by, created_at, updated_at)
           VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
           ON CONFLICT(path) DO NOTHING`,
        ).bind(parts.slice(0, index + 1).join("/"), user.user_id),
      ),
    );
  }

  try {
    const result = await c.env.DB.prepare(
      `UPDATE root_files
       SET directory_path = ?,
           filename = ?,
           title = ?,
           description = ?,
           embed_description = ?,
           authorization_level = ?,
           authorization_status = ?,
           fields_json = ?,
           images_json = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
    ).bind(
      directoryPath,
      filename,
      String(body.title ?? "").trim(),
      String(body.description ?? ""),
      String(body.embedDescription ?? ""),
      level,
      status,
      JSON.stringify(fields),
      JSON.stringify(images),
      id,
    ).run();

    return result.meta.changes
      ? c.json({ success: true })
      : c.json({ error: "FILE NOT FOUND" }, 404);
  } catch {
    return c.json(
      { error: "FILE ALREADY EXISTS OR COULD NOT BE UPDATED" },
      409,
    );
  }
});

app.delete("/api/root/admin/files/:id", async (c) => {
  const user = await requireRootAdmin(c);
  if (!user) {
    return c.json({ error: "ADMINISTRATOR ACCESS REQUIRED" }, 403);
  }

  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: "INVALID FILE ID" }, 400);
  }

  const result = await c.env.DB.prepare(
    `DELETE FROM root_files WHERE id = ?`,
  ).bind(id).run();

  return result.meta.changes
    ? c.json({ success: true })
    : c.json({ error: "FILE NOT FOUND" }, 404);
});


app.get("/5dfg46df4gs4gs6", c => {
  const host=c.req.header("Host")?.split(":")[0]?.toLowerCase();
  if(host!=="root.discordiny.com") return c.notFound();
  return c.html(`<!doctype html><html><head><meta charset="utf-8"><title></title></head><body></body></html>`);
});

/* =========================================================
   DISCORD LOGIN
========================================================= */

app.get("/api/auth/login", (c) => {
  const params = new URLSearchParams({
    client_id: DISCORD_CLIENT_ID,
    response_type: "code",
    redirect_uri: discordRedirectUri(c.req.url),
    scope: "identify",
  });

  return c.redirect(
    `https://discord.com/oauth2/authorize?${params.toString()}`
  );
});


/* =========================================================
   DISCORD CALLBACK
========================================================= */

app.get("/api/auth/callback", async (c) => {
  const code = c.req.query("code");

  if (!code) {
    return c.json(
      {
        error: "Missing authorization code",
      },
      400
    );
  }

  const basicAuth = btoa(
    `${DISCORD_CLIENT_ID}:${c.env.DISCORD_CLIENT_SECRET}`
  );

  const tokenResponse = await fetch(
    "https://discord.com/api/v10/oauth2/token",
    {
      method: "POST",
      headers: {
        "Content-Type":
          "application/x-www-form-urlencoded",
        "Authorization": `Basic ${basicAuth}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: discordRedirectUri(c.req.url),
      }),
    }
  );

  if (!tokenResponse.ok) {
    const error = await tokenResponse.text();

    console.error(
      "Discord token exchange failed:",
      error
    );

    return c.json(
      {
        error: "Discord token exchange failed",
      },
      500
    );
  }

  const tokenData =
    await tokenResponse.json<{
      access_token: string;
      token_type: string;
      expires_in: number;
      refresh_token?: string;
      scope: string;
    }>();

  const userResponse = await fetch(
    "https://discord.com/api/users/@me",
    {
      headers: {
        Authorization:
          `${tokenData.token_type} ${tokenData.access_token}`,
      },
    }
  );

  if (!userResponse.ok) {
    const error = await userResponse.text();

    console.error(
      "Discord user lookup failed:",
      error
    );

    return c.json(
      {
        error: "Could not retrieve Discord user",
      },
      500
    );
  }

  const user =
    await userResponse.json<{
      id: string;
      username: string;
      global_name?: string | null;
      avatar?: string | null;
    }>();


  /* =======================================================
     FIND OR CREATE DISCORDINY USER
  ======================================================= */

  const existingUser = await c.env.DB
    .prepare(
      `SELECT
        id,
        discord_id,
        username,
        global_name,
        avatar
       FROM users
       WHERE discord_id = ?`
    )
    .bind(user.id)
    .first<{
      id: number;
      discord_id: string;
      username: string;
      global_name: string | null;
      avatar: string | null;
    }>();

  let discordinyUser;

  if (existingUser) {
    await c.env.DB
      .prepare(
        `UPDATE users
         SET username = ?,
             global_name = ?,
             avatar = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE discord_id = ?`
      )
      .bind(
        user.username,
        user.global_name ?? null,
        user.avatar ?? null,
        user.id
      )
      .run();

    discordinyUser = {
      ...existingUser,
      username: user.username,
      global_name: user.global_name ?? null,
      avatar: user.avatar ?? null,
    };
  } else {
    const result = await c.env.DB
      .prepare(
        `INSERT INTO users
         (discord_id, username, global_name, avatar)
         VALUES (?, ?, ?, ?)`
      )
      .bind(
        user.id,
        user.username,
        user.global_name ?? null,
        user.avatar ?? null
      )
      .run();

    discordinyUser = {
      id: result.meta.last_row_id,
      discord_id: user.id,
      username: user.username,
      global_name: user.global_name ?? null,
      avatar: user.avatar ?? null,
    };
  }


  /* =======================================================
     CREATE LOGIN SESSION
  ======================================================= */

  const sessionId = crypto.randomUUID();

  const expiresAt = new Date(
    Date.now() +
      SESSION_DURATION_SECONDS * 1000
  ).toISOString();

  await c.env.DB
    .prepare(
      `INSERT INTO sessions
       (id, user_id, expires_at)
       VALUES (?, ?, ?)`
    )
    .bind(
      sessionId,
      discordinyUser.id,
      expiresAt
    )
    .run();


  /* =======================================================
     SET SECURE SESSION COOKIE
  ======================================================= */

  setCookie(
    c,
    SESSION_COOKIE,
    sessionId,
    {
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
      path: "/",
      maxAge: SESSION_DURATION_SECONDS,
      prefix: "host",
    }
  );

  return c.redirect("/");
});


/* =========================================================
   CURRENT USER
========================================================= */

app.get("/api/auth/me", async (c) => {
  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host"
  );

  if (!sessionId) {
    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  const session = await c.env.DB
    .prepare(
      `SELECT
        sessions.id,
        sessions.user_id,
        sessions.expires_at,
        users.discord_id,
        users.username,
        users.global_name,
        users.avatar
       FROM sessions
       INNER JOIN users
         ON users.id = sessions.user_id
       WHERE sessions.id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{
      id: string;
      user_id: number;
      expires_at: string;
      discord_id: string;
      username: string;
      global_name: string | null;
      avatar: string | null;
    }>();

  if (!session) {
    deleteCookie(c, SESSION_COOKIE, {
      path: "/",
      secure: true,
      prefix: "host",
    });

    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  if (
    new Date(session.expires_at).getTime() <=
    Date.now()
  ) {
    await c.env.DB
      .prepare(
        `DELETE FROM sessions
         WHERE id = ?`
      )
      .bind(sessionId)
      .run();

    deleteCookie(c, SESSION_COOKIE, {
      path: "/",
      secure: true,
      prefix: "host",
    });

    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  return c.json({
    authenticated: true,
    user: {
      id: session.user_id,
      discord_id: session.discord_id,
      username: session.username,
      global_name: session.global_name,
      avatar: session.avatar,
    },
  });
});


/* =========================================================
   LOGOUT
========================================================= */

app.get("/api/auth/logout", async (c) => {
  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host"
  );

  if (sessionId) {
    await c.env.DB
      .prepare(
        `DELETE FROM sessions
         WHERE id = ?`
      )
      .bind(sessionId)
      .run();
  }

  deleteCookie(c, SESSION_COOKIE, {
    path: "/",
    secure: true,
    prefix: "host",
  });

  return c.redirect("/");
});


/* =========================================================
   BUNGIE LINK
========================================================= */

app.get("/api/bungie/link", async (c) => {
  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host"
  );

  if (!sessionId) {
    return c.redirect("/api/auth/login");
  }

  const session = await c.env.DB
    .prepare(
      `SELECT
        id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{
      id: string;
    }>();

  if (!session) {
    return c.redirect("/api/auth/login");
  }

  const state = crypto.randomUUID();

  setCookie(
    c,
    BUNGIE_STATE_COOKIE,
    state,
    {
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
      path: "/",
      maxAge: BUNGIE_STATE_DURATION_SECONDS,
      prefix: "host",
    }
  );

  const params = new URLSearchParams({
    client_id: BUNGIE_CLIENT_ID,
    response_type: "code",
    state,
    redirect_uri: bungieRedirectUri(c.req.url),
  });

  return c.redirect(
    `https://www.bungie.net/en/OAuth/Authorize?${params.toString()}`
  );
});


/* =========================================================
   BUNGIE CALLBACK
========================================================= */

app.get("/api/bungie/callback", async (c) => {
  const code = c.req.query("code");

  const returnedState = c.req.query("state");

  const savedState = getCookie(
    c,
    BUNGIE_STATE_COOKIE,
    "host"
  );

  /* -------------------------------------------------------
     Verify authorization code
  ------------------------------------------------------- */

  if (!code) {
    return c.json(
      {
        error:
          "Missing Bungie authorization code",
      },
      400
    );
  }


  /* -------------------------------------------------------
     Verify OAuth state
  ------------------------------------------------------- */

  if (
    !returnedState ||
    !savedState ||
    returnedState !== savedState
  ) {
    return c.json(
      {
        error:
          "Invalid Bungie OAuth state",
      },
      400
    );
  }


  /* -------------------------------------------------------
     Find logged-in Discordiny user
  ------------------------------------------------------- */

  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host"
  );

  if (!sessionId) {
    return c.redirect(
      "/api/auth/login"
    );
  }

  const session = await c.env.DB
    .prepare(
      `SELECT
        user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{
      user_id: number;
    }>();

  if (!session) {
    return c.redirect(
      "/api/auth/login"
    );
  }


  /* -------------------------------------------------------
     Exchange Bungie authorization code
     for an access token
  ------------------------------------------------------- */

  const tokenResponse = await fetch(
    "https://www.bungie.net/Platform/App/OAuth/Token/",
    {
      method: "POST",

      headers: {
        "Content-Type":
          "application/x-www-form-urlencoded",

        "X-API-Key":
          c.env.BUNGIE_API_KEY,
      },

      body: new URLSearchParams({
        grant_type:
          "authorization_code",

        client_id:
          BUNGIE_CLIENT_ID,

        code,

        redirect_uri:
          bungieRedirectUri(c.req.url),
      }),
    }
  );

  if (!tokenResponse.ok) {
    const error =
      await tokenResponse.text();

    console.error(
      "Bungie token exchange failed:",
      error
    );

    return c.json(
      {
        error:
          "Bungie token exchange failed",
      },
      500
    );
  }


  const tokenData =
    await tokenResponse.json<{
      access_token: string;
      token_type: string;
      expires_in: number;
      refresh_token?: string;
    }>();


  /* -------------------------------------------------------
     Get Bungie memberships for current user
  ------------------------------------------------------- */

  const membershipResponse = await fetch(
    "https://www.bungie.net/Platform/User/GetMembershipsForCurrentUser/",
    {
      method: "GET",

      headers: {
        "X-API-Key":
          c.env.BUNGIE_API_KEY,

        "Authorization":
          `Bearer ${tokenData.access_token}`,
      },
    }
  );

  if (!membershipResponse.ok) {
    const error =
      await membershipResponse.text();

    console.error(
      "Bungie membership lookup failed:",
      error
    );

    return c.json(
      {
        error:
          "Could not retrieve Bungie account",
      },
      500
    );
  }


  /* -------------------------------------------------------
     Bungie membership response
  ------------------------------------------------------- */

  const membershipData =
    await membershipResponse.json<{
      Response?: {
        bungieNetUser?: {
          membershipId?: string;
          displayName?: string;
          uniqueName?: string;
        };
        destinyMemberships?: Array<{
          membershipId?: string;
          membershipType?: number;
          displayName?: string;
          displayNameCode?: number;
          uniqueName?: string;
          crossSaveOverride?: number;
        }>;
      };
      ErrorCode?: number;
      ErrorStatus?: string;
      Message?: string;
    }>();


  /* -------------------------------------------------------
     Make sure Bungie returned account information
  ------------------------------------------------------- */

  const bungieNetUser =
    membershipData.Response?.bungieNetUser;

  const destinyMemberships =
    membershipData.Response?.destinyMemberships ?? [];

  if (
    !bungieNetUser ||
    !bungieNetUser.membershipId
  ) {
    console.error(
      "Bungie membership response did not contain a Bungie.net user:",
      JSON.stringify(membershipData)
    );

    return c.json(
      {
        error:
          "Bungie account information was not returned",
      },
      500
    );
  }


  /* -------------------------------------------------------
     Determine Bungie Name
  ------------------------------------------------------- */

  const bungieName =
    bungieNetUser.uniqueName ||
    bungieNetUser.displayName;

  if (!bungieName) {
    console.error(
      "Bungie membership response did not contain a Bungie name:",
      JSON.stringify(membershipData)
    );

    return c.json(
      {
        error:
          "Bungie account name was not returned",
      },
      500
    );
  }


  /* -------------------------------------------------------
     Determine membership type
     
     Prefer the active/cross-save membership when available.
     Otherwise use the first Destiny membership returned.
  ------------------------------------------------------- */

  let selectedMembership =
    destinyMemberships.find(
      (membership) =>
        membership.membershipId &&
        membership.membershipType !== undefined
    );

  if (!selectedMembership) {
    return c.json(
      {
        error:
          "No Destiny membership was returned for this Bungie account",
      },
      400
    );
  }


  const membershipId =
    selectedMembership.membershipId!;

  const membershipType =
    selectedMembership.membershipType!;


  /* -------------------------------------------------------
     Make sure this Bungie membership is not already
     linked to another Discordiny account.
  ------------------------------------------------------- */

  const existingBungieOwner =
    await c.env.DB
      .prepare(
        `SELECT user_id
         FROM bungie_accounts
         WHERE membership_type = ?
           AND membership_id = ?
         LIMIT 1`
      )
      .bind(
        membershipType,
        membershipId
      )
      .first<{
        user_id: number;
      }>();

  if (
    existingBungieOwner &&
    existingBungieOwner.user_id !==
      session.user_id
  ) {
    deleteCookie(
      c,
      BUNGIE_STATE_COOKIE,
      {
        path: "/",
        secure: true,
        prefix: "host",
      }
    );

    return c.redirect(
      "/account?bungie_error=already_linked"
    );
  }
  
  /* -------------------------------------------------------
     Save Bungie account
     
     If this Discordiny user already has a Bungie
     account linked, update it instead.
  ------------------------------------------------------- */

  await c.env.DB
    .prepare(
      `INSERT INTO bungie_accounts
       (
         user_id,
         membership_id,
         membership_type,
         bungie_name,
         access_token,
         updated_at
       )
       VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(user_id)
       DO UPDATE SET
         membership_id = excluded.membership_id,
         membership_type = excluded.membership_type,
         bungie_name = excluded.bungie_name,
         access_token = excluded.access_token,
         updated_at = CURRENT_TIMESTAMP`
    )
    .bind(
      session.user_id,
      membershipId,
      membershipType,
      bungieName,
      tokenData.access_token
    )
    .run();


  /* -------------------------------------------------------
     Remove OAuth state cookie
  ------------------------------------------------------- */

  deleteCookie(
    c,
    BUNGIE_STATE_COOKIE,
    {
      path: "/",
      secure: true,
      prefix: "host",
    }
  );


  /* -------------------------------------------------------
     Redirect Success
  ------------------------------------------------------- */

  return c.redirect("/account");
});

/* =========================================================
   CURRENT BUNGIE ACCOUNT
========================================================= */

async function trackerAccount(env:Env,user:{discord_id:string}){
 const db=env.DISCORDINY_ENV==="beta"?env.ACCESS_DB:env.DB;
 return db?db.prepare("SELECT b.membership_id,b.membership_type,b.bungie_name FROM bungie_accounts b JOIN users u ON u.id=b.user_id WHERE u.discord_id=?").bind(user.discord_id).first<{membership_id:string;membership_type:number;bungie_name:string}>():null;
}
async function scanGlobalPgcr(env:Env){
 if(env.DISCORDINY_ENV!=="beta")return;
 const db=env.DB;await globalChecklistTables(db);
 const api=async(path:string,pgcr=false)=>{const res=await fetch((pgcr?"https://stats.bungie.net/Platform/":"https://www.bungie.net/Platform/")+path,{headers:{"X-API-Key":env.BUNGIE_API_KEY}});const data=await res.json() as any;if(!res.ok||data.ErrorCode!==1)throw Error("HTTP "+res.status+" / Bungie "+data.ErrorCode);return data.Response;};
 let state=await db.prepare("SELECT * FROM d2_global_scan WHERE id=1").first<{activated:string;cursor:string}>();
 if(!state){
 const owner=await env.ACCESS_DB?.prepare("SELECT discord_id FROM users WHERE id=1").first<{discord_id:string}>();
 const account=owner?await trackerAccount(env,owner):null;
 if(!account)throw Error("Owner Bungie link required to seed global scanner");
 const profile=await api("Destiny2/"+account.membership_type+"/Profile/"+account.membership_id+"/?components=200");
 let seed=0n;
 for(const character of Object.values(profile.characters?.data??{}) as any[]){
 const history=await api("Destiny2/"+account.membership_type+"/Account/"+account.membership_id+"/Character/"+character.characterId+"/Stats/Activities/?count=1&page=0&mode=0");
 for(const a of history.activities??[]){const id=String(a.activityDetails?.instanceId??"");if(/^\d+$/.test(id)&&BigInt(id)>seed)seed=BigInt(id);}
 }
 if(!seed)throw Error("No PGCR seed available");
 await db.prepare("INSERT OR IGNORE INTO d2_global_scan(id,activated,cursor) VALUES(1,?,?)").bind(new Date().toISOString(),String(seed)).run();
 state=await db.prepare("SELECT * FROM d2_global_scan WHERE id=1").first<{activated:string;cursor:string}>();
 }
 if(!state)return;
 let cursor=BigInt(state.cursor),processed=0,error="";
 const detections=new Map<string,GlobalDetection>();
 // Probe forward with a bounded adaptive stride, then sample near the frontier.
 let stride=1024n,probe=cursor;
 for(let i=0;i<30;i++){
 const id=probe+stride;
 try{
 const report=await api("Destiny2/Stats/PostGameCarnageReport/"+id+"/",true);
 const period=String(report.period??"");
 if(!Number.isFinite(Date.parse(period)))throw Error("Invalid report period");
 cursor=id;probe=id;
 if(Date.parse(period)>=Date.parse(state.activated)){
 const d=report.activityDetails??{};
 const reference_hash=String(d.referenceId??""),director_hash=String(d.directorActivityHash??""),mode=Number(d.mode??0);
 const tier=pgcrDifficulty(report.activityDifficultyTier);
 const key=JSON.stringify([reference_hash,director_hash,mode,tier]),existing=detections.get(key);
 if(existing){existing.count++;if(String(id)<existing.instance)existing.instance=String(id);}
 else detections.set(key,{instance:String(id),reference_hash,director_hash,mode,tier,count:1});
 processed++;
 stride=32n;
 }else stride=stride<1048576n?stride*2n:stride;
 }catch(e){
 error=String(e);
 if(/HTTP (401|403|429|5\d\d)|Bungie (36|Throttle)/i.test(error))break;
 // Missing IDs are not proof that the frontier has been reached.
 // Probe smaller offsets and alternate nearby IDs without advancing the verified cursor.
 if(stride>1n){stride=stride/2n;probe=cursor;}
 else {probe=id;stride=1n;}
 }
 }
 if(processed>0)error="";
 await commitGlobalScan(db,state.cursor,String(cursor),[...detections.values()],error||null);
}
// Grouped difficulty rules are configuration only; legacy hash mappings are
// preserved for review and are not activated as grouped rules automatically.
app.get("/api/dev/destiny-rules",async c=>{
  if(c.env.DISCORDINY_ENV!=="beta")return c.json({error:"Beta only"},404);
  if(!betaOwnerRequests.has(c.req.raw))return c.json({error:"Developer access required"},403);
  return c.json(await readGroupedRules(c.env.DB));
});
app.post("/api/dev/destiny-rules",async c=>{
  if(c.env.DISCORDINY_ENV!=="beta")return c.json({error:"Beta only"},404);
  if(!betaOwnerRequests.has(c.req.raw))return c.json({error:"Developer access required"},403);
  const body=await c.req.json<Record<string,unknown>>().catch(()=>null);
  if(!body||typeof body!=="object")return c.json({error:"Invalid request"},400);
  const db=c.env.DB;
  try{
    if(body.action==="save"){
      const rule=parseRule(body.rule);
      if(!rule)return c.json({error:"Invalid difficulty rule"},400);
      await saveGroupedRule(db,rule);
    }else if(body.action==="save-activity"){
      if(!Array.isArray(body.rules)||!body.rules.length||body.rules.length>15)return c.json({error:"Invalid activity group"},400);
      const rules=body.rules.map(parseRule);
      if(!rules.every((rule):rule is NonNullable<ReturnType<typeof parseRule>>=>rule!==null))return c.json({error:"Invalid difficulty rule"},400);
      if(rules.some(rule=>rule.name!==rules[0].name||rule.category!==rules[0].category||rule.activityId!==rules[0].activityId))return c.json({error:"All difficulties must share the same activity link"},400);
      await saveGroupedRules(db,rules);
    }else if(body.action==="remove"){
      if(!await removeGroupedRule(db,body.id))return c.json({error:"Invalid rule ID"},400);
    }else return c.json({error:"Unknown action"},400);
  }catch(e){
    const message=e instanceof Error?e.message:String(e);
    if(/unique constraint|SQLITE_CONSTRAINT/i.test(message))return c.json({error:"A selected signature is already linked to a different difficulty rule."},409);
    if(message.startsWith("Unverified difficulty signature")||message.startsWith("Duplicate or too many activity signatures")||message.startsWith("Invalid activity group size"))return c.json({error:message},409);
    throw e;
  }
  return c.json(await readGroupedRules(db));
});

// Beta configuration only: no inclusion in the reward or completion processing path.
app.get("/api/dev/destiny-links", async c => {
  if(c.env.DISCORDINY_ENV!=="beta") return c.json({error:"Beta only"},404);
  if(betaOwnerRequests.has(c.req.raw)!==true) return c.json({error:"Developer access required"},403);
  return c.json(await readDestinyLinks(c.env.DB));
});
app.post("/api/dev/destiny-links", async c => {
  if(c.env.DISCORDINY_ENV!=="beta") return c.json({error:"Beta only"},404);
  if(betaOwnerRequests.has(c.req.raw)!==true) return c.json({error:"Developer access required"},403);
  const body=await c.req.json<Record<string,unknown>>().catch(()=>null);
  if(!body || typeof body!=="object") return c.json({error:"Invalid request"},400);
  const db=c.env.DB;
  if(body.action==="remove") {
    if(!validHash(body.hash)||!validTier(body.tier)) return c.json({error:"Invalid activity hash or difficulty tier"},400);
    await removeDestinyMapping(db,body.hash,body.tier);
  } else if(body.action==="link") {
    const {hash,tier,name,bungieCategory,activityId}=body;
    const rewards={category:body.category,multiplier:body.multiplier,rolls:body.rolls,fresh:body.fresh};
    if(!validHash(hash)||!validTier(tier)||!validRewards(rewards)||!validTarget(rewards.category,activityId)||
      typeof name!=="string"||!name.trim()||name.length>300||
      typeof bungieCategory!=="string"||!bungieCategory.trim()||bungieCategory.length>100)
      return c.json({error:"Invalid activity mapping or reward settings"},400);
    await globalChecklistTables(db);
    if(!await findGlobalDetection(db,hash)){
      // Catalogue-only mappings can be prepared before their first detected PGCR.
      try {
        const response=await fetch("https://www.bungie.net/Platform/Destiny2/Manifest/DestinyActivityDefinition/"+hash+"/",{headers:{"X-API-Key":c.env.BUNGIE_API_KEY}});
        const definition=await response.json() as {ErrorCode?:number;Response?:{hash?:number;redacted?:boolean}};
        if(!response.ok||definition.ErrorCode!==1||String(definition.Response?.hash??"")!==hash||definition.Response?.redacted)
          return c.json({error:"Bungie could not verify this activity definition"},409);
      } catch {return c.json({error:"Bungie activity definition is currently unavailable"},502);}
    }
    await saveDestinyMapping(db,{hash,tier,name,bungieCategory,activityId,category:rewards.category,multiplier:rewards.multiplier,rolls:rewards.rolls,fresh:rewards.fresh});
  } else return c.json({error:"Unknown action"},400);
  return c.json(await readDestinyLinks(db));
});

app.get("/api/dev/bungie-checklist",async c=>{
 if(c.env.DISCORDINY_ENV!=="beta"||!c.env.ACCESS_DB)return c.json({error:"Beta only"},404);
 const user=await getTerminalUser(c);
 const owner=await c.env.ACCESS_DB.prepare("SELECT discord_id FROM users WHERE id=1").first<{discord_id:string}>();
 if(!user||!owner||user.discord_id!==owner.discord_id)return c.json({error:"Developer access required"},403);
 const db=c.env.DB;await globalChecklistTables(db);
 const state=await db.prepare("SELECT * FROM d2_global_scan WHERE id=1").first();
 const reports=await readGlobalDetections(db);
 const assignments=await db.prepare("SELECT hash,category,name,mode_ids FROM d2_global_categories").all();
 return c.json({reports,assignments:assignments.results,state,errors:state?.error?[state.error]:[]});
});

app.post("/api/dev/bungie-checklist/category",async c=>{
 if(c.env.DISCORDINY_ENV!=="beta"||!c.env.ACCESS_DB)return c.json({error:"Beta only"},404);
 const user=await getTerminalUser(c);
 const owner=await c.env.ACCESS_DB.prepare("SELECT discord_id FROM users WHERE id=1").first<{discord_id:string}>();
 if(!user||!owner||user.discord_id!==owner.discord_id)return c.json({error:"Developer access required"},403);
 const body=await c.req.json().catch(()=>null);
 const categories=["Solo Ops","Fireteam Ops","Arena Ops","Pinnacle Ops","Conquests","Crucible Ops","Trials of Osiris","Iron Banner","Gambit","Lawless Frontier","Dungeons","Raids","Lost Sectors","Patrol","Story Missions","Misc"];
 if(!body||typeof body.hash!=="string"||!/^\d{1,10}$/.test(body.hash)||Number(body.hash)<=0||Number(body.hash)>4294967295||!categories.includes(body.category)||typeof body.name!=="string"||!body.name.trim()||body.name.length>300)return c.json({error:"Invalid activity or category"},400);
 const db=c.env.DB;await globalChecklistTables(db);
 const report=await findGlobalDetection(db,body.hash);
 if(!report)return c.json({error:"No verified PGCR for this activity"},409);
 await db.prepare("INSERT INTO d2_global_categories VALUES(?,?,?,?,?) ON CONFLICT(hash) DO UPDATE SET category=excluded.category,name=excluded.name,mode_ids=excluded.mode_ids,assigned_at=excluded.assigned_at").bind(body.hash,body.category,body.name.trim(),String(report.mode),new Date().toISOString()).run();
 const assignments=await db.prepare("SELECT hash,category,name,mode_ids FROM d2_global_categories").all();
 return c.json({assignments:assignments.results});
});

app.get("/api/dev/bungie-catalogue", async c => {
 if(c.env.DISCORDINY_ENV!=="beta"||!c.env.ACCESS_DB)return c.json({error:"Beta only"},404);
 const user=await getTerminalUser(c);
 const owner=await c.env.ACCESS_DB.prepare("SELECT discord_id FROM users WHERE id=1").first<{discord_id:string}>();
 if(!user||!owner||user.discord_id!==owner.discord_id)return c.json({error:"Developer access required"},403);
 try{
 const res=await fetch("https://www.bungie.net/Platform/Destiny2/Manifest/",{headers:{"X-API-Key":c.env.BUNGIE_API_KEY}});
 const data=await res.json() as any;
 if(!res.ok||data.ErrorCode!==1)throw Error("Manifest HTTP "+res.status+" / Bungie "+data.ErrorCode);
 const paths=data.Response?.jsonWorldComponentContentPaths?.en;
 const names=["DestinyActivityDefinition","DestinyActivityTypeDefinition","DestinyActivityModeDefinition"];
 const urls=Object.fromEntries(names.map(name=>{
 const path=paths?.[name];if(typeof path!=="string"||!path.startsWith("/common/"))throw Error("Missing component "+name);
 return [name,"https://www.bungie.net"+path];
 }));
 const account=await trackerAccount(c.env,user);
 if(!account)return c.json({error:"Link your Destiny 2 account to inspect current Director activities."},409);
 const profileRes=await fetch("https://www.bungie.net/Platform/Destiny2/"+account.membership_type+"/Profile/"+account.membership_id+"/?components=204",{headers:{"X-API-Key":c.env.BUNGIE_API_KEY}});
 const profile=await profileRes.json() as any;
 if(!profileRes.ok||profile.ErrorCode!==1)throw Error("Director HTTP "+profileRes.status+" / Bungie "+profile.ErrorCode);
 const characters=profile.Response?.characterActivities?.data;
 if(!characters)throw Error("Director activity availability is unavailable for this account.");
 const activeHashes=new Set<string>();
 for(const character of Object.values(characters) as any[]){
 for(const activity of character.availableActivities??[]){if(activity.activityHash)activeHashes.add(String(activity.activityHash));}
 }
 if(!activeHashes.size)throw Error("Bungie returned no available Director activities.");
 await globalChecklistTables(c.env.DB);
 const assignments=await c.env.DB.prepare("SELECT hash,category,name,mode_ids FROM d2_global_categories").all();
 const reports=c.req.query("includeDetections")==="1"?await readGlobalDetections(c.env.DB):undefined;
 const variants=c.req.query("includeVariants")==="1"?await readGlobalVariants(c.env.DB):undefined;
 return c.json({version:data.Response.version,urls,activeHashes:[...activeHashes],assignments:assignments.results,reports,variants});
 }catch(e){return c.json({error:e instanceof Error?e.message:"Manifest unavailable"},502);}
});

app.get("/api/bungie/tracker",async c=>{
 const user=await getTerminalUser(c);if(!user)return c.json({error:"Not authenticated"},401);
 const account=await trackerAccount(c.env,user);if(!account)return c.json({linked:false});
 const db=c.env.DB;
 await db.prepare("CREATE TABLE IF NOT EXISTS d2_tracker_reports (membership TEXT, instance TEXT, character TEXT, mode INTEGER, period TEXT, completed INTEGER, PRIMARY KEY(membership,instance,character))").run();
 await db.prepare("CREATE TABLE IF NOT EXISTS d2_tracker_sync (membership TEXT PRIMARY KEY, attempted INTEGER NOT NULL DEFAULT 0, synced INTEGER, characters INTEGER DEFAULT 0, error TEXT)").run();
 await db.prepare("CREATE TABLE IF NOT EXISTS d2_tracker_match_details (membership TEXT, instance TEXT, character TEXT, mode INTEGER, outcome TEXT, PRIMARY KEY(membership,instance,character))").run();
 await db.prepare("CREATE TABLE IF NOT EXISTS d2_tracker_activity_names (hash TEXT PRIMARY KEY, name TEXT NOT NULL)").run();
 await db.prepare("CREATE TABLE IF NOT EXISTS d2_tracker_activity_refs (membership TEXT, instance TEXT, hash TEXT, PRIMARY KEY(membership,instance))").run();
 const membership=account.membership_type+":"+account.membership_id,now=Date.now();
 await db.prepare("INSERT OR IGNORE INTO d2_tracker_sync(membership) VALUES(?)").bind(membership).run();
 const lock=await db.prepare("UPDATE d2_tracker_sync SET attempted=? WHERE membership=? AND attempted<=?").bind(now,membership,now-60000).run();
 if(lock.meta.changes){let stage="profile";let discovered=0, unmatched=0, missingNames=0;let nameError="";try{
 const api=async(path:string)=>{const res=await fetch((path.includes("PostGameCarnageReport")?"https://stats.bungie.net/Platform/":"https://www.bungie.net/Platform/")+path,{headers:{"X-API-Key":c.env.BUNGIE_API_KEY}});const data=await res.json() as {ErrorCode:number;Response:any};if(!res.ok||data.ErrorCode!==1)throw Error("HTTP "+res.status+" / Bungie code "+data.ErrorCode);return data.Response;};
 const profile=await api("Destiny2/"+account.membership_type+"/Profile/"+account.membership_id+"/?components=200");
 if(!profile.characters?.data)throw Error("Character data unavailable");
 const characters=Object.values(profile.characters.data) as {characterId:string}[];
 await db.prepare("UPDATE d2_tracker_sync SET characters=? WHERE membership=?").bind(characters.length,membership).run();
 const candidates:{character:{characterId:string};activity:any}[]=[];
 for(const character of characters){
 stage="activity history";
 const history=await api("Destiny2/"+account.membership_type+"/Account/"+account.membership_id+"/Character/"+character.characterId+"/Stats/Activities/?count=20&page=0&mode=0");
 discovered+=(history.activities??[]).length;
 for(const activity of history.activities??[])candidates.push({character,activity});
 }
 const seen=new Set<string>();
 const newest=candidates.sort((a,b)=>Date.parse(b.activity.period)-Date.parse(a.activity.period)).filter(({activity})=>{const id=activity.activityDetails?.instanceId;if(typeof id!=="string"||seen.has(id))return false;seen.add(id);return true;}).slice(0,20);
 for(const {character,activity} of newest){
 stage="PGCR verification";
 const instance=activity.activityDetails?.instanceId;if(typeof instance!=="string")continue;
 const modesFromHistory:number[]=activity.activityDetails?.modes??[];
 const historyMode=Number(activity.activityDetails?.mode??0);
 const isMatch=modesFromHistory.includes(5)||modesFromHistory.includes(63)||modesFromHistory.includes(64)||[5,63,64].includes(historyMode);
 if(!isMatch){
 const hashes=[...new Set([activity.activityDetails?.referenceId,activity.activityDetails?.directorActivityHash].filter(h=>Number(h)>0).map(String))];
 let resolved=false;
 for(const hash of hashes){
 try{
 const cached=await db.prepare("SELECT name FROM d2_tracker_activity_names WHERE hash=?").bind(hash).first<{name:string}>();
 let name=cached?.name;
 if(!name){const definition=await api("Destiny2/Manifest/DestinyActivityDefinition/"+hash+"/");name=definition?.displayProperties?.name?.trim();}
 if(!name||/^(strike|raid|dungeon|story|activity|nightfall|patrol|all pve)$/i.test(name))continue;
 await db.batch([db.prepare("INSERT OR REPLACE INTO d2_tracker_activity_names VALUES(?,?)").bind(hash,name),db.prepare("INSERT OR REPLACE INTO d2_tracker_activity_refs VALUES(?,?,?)").bind(membership,instance,hash)]);
 resolved=true;break;
 }catch(error){nameError=error instanceof Error?error.message:String(error);}
 }
 if(!resolved){missingNames++;if(!nameError)nameError="No specific activity definition for "+hashes.join(", ");}
 }
 if(await db.prepare("SELECT 1 FROM d2_tracker_match_details WHERE membership=? AND instance=? AND character=?").bind(membership,instance,character.characterId).first())continue;
 const report=await api("Destiny2/Stats/PostGameCarnageReport/"+instance+"/");
 const entry=report.entries?.find((e:any)=>e.characterId===character.characterId&&e.player?.destinyUserInfo?.membershipId===account.membership_id);
 const completed=entry?.values?.completed?.basic?.value;if(completed!==0&&completed!==1){unmatched++;continue;}
 const modes:number[]=report.activityDetails?.modes??activity.activityDetails?.modes??[];
 const specific=[84,83,80,79,73,72,71,70,69,68,67,66,65,64,62,61,60,59,58,56,55,54,53,52,51,50,48,45,43,42,41,40,39,38,37,35,34,32,31,25,19,15,12,10];
 const base=Number(report.activityDetails?.mode??activity.activityDetails?.mode??0);
 const pvp=modes.includes(5)||modes.includes(63)||modes.includes(64)||base===5||base===63||base===64;
 const mode=pvp&&(base===5||base===0)?specific.find(m=>modes.includes(m))??base:base;
 const standing=entry?.standing??entry?.values?.standing?.basic?.value;
 const outcome=pvp&&completed===1?(standing===0?"Victory":standing===1?"Defeat":null):null;
 await db.prepare("INSERT OR IGNORE INTO d2_tracker_reports VALUES(?,?,?,?,?,?)").bind(membership,instance,character.characterId,mode,String(report.period??activity.period),completed).run();
 await db.prepare("INSERT OR REPLACE INTO d2_tracker_match_details VALUES(?,?,?,?,?)").bind(membership,instance,character.characterId,mode,outcome).run();
 }
 await db.prepare("UPDATE d2_tracker_sync SET synced=?,characters=?,error=? WHERE membership=?").bind(Date.now(),characters.length,discovered===0?"Bungie returned no activity history for this membership.":[unmatched?unmatched+" reports lacked matching completion data.":"",missingNames?missingNames+" activity names unresolved: "+nameError:""].filter(Boolean).join(" ")||null,membership).run();
 }catch(error){await db.prepare("UPDATE d2_tracker_sync SET error=? WHERE membership=?").bind(stage+": "+(error instanceof Error?error.message:"Unknown error")+" (history records found: "+discovered+")",membership).run();}}
 const state=await db.prepare("SELECT synced,characters,error FROM d2_tracker_sync WHERE membership=?").bind(membership).first();
 const count=await db.prepare("SELECT COUNT(DISTINCT instance) AS total FROM d2_tracker_reports WHERE membership=?").bind(membership).first<{total:number}>();
 const recent=await db.prepare("SELECT r.instance,COALESCE(d.mode,r.mode) AS mode,r.period,r.completed,d.outcome,n.name AS activity_name FROM d2_tracker_reports r LEFT JOIN d2_tracker_match_details d ON d.membership=r.membership AND d.instance=r.instance AND d.character=r.character LEFT JOIN d2_tracker_activity_refs ar ON ar.membership=r.membership AND ar.instance=r.instance LEFT JOIN d2_tracker_activity_names n ON n.hash=ar.hash WHERE r.membership=? GROUP BY r.instance ORDER BY r.period DESC LIMIT 20").bind(membership).all();
 return c.json({linked:true,state,total:count?.total??0,recent:recent.results});
});
app.get("/api/bungie/me", async (c) => {
 if(c.env.DISCORDINY_ENV==="beta"){const user=await getTerminalUser(c);if(!user)return c.json({linked:false},401);const account=await trackerAccount(c.env,user);return c.json({linked:!!account,account});}
  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host"
  );

  if (!sessionId) {
    return c.json(
      {
        linked: false,
      },
      401
    );
  }

  const session = await c.env.DB
    .prepare(
      `SELECT
        user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{
      user_id: number;
    }>();

  if (!session) {
    return c.json(
      {
        linked: false,
      },
      401
    );
  }

  const bungieAccount = await c.env.DB
    .prepare(
      `SELECT
        membership_id,
        membership_type,
        bungie_name
       FROM bungie_accounts
       WHERE user_id = ?
       LIMIT 1`
    )
    .bind(session.user_id)
    .first<{
      membership_id: string;
      membership_type: number;
      bungie_name: string;
    }>();

  if (!bungieAccount) {
    return c.json({
      linked: false,
    });
  }

  return c.json({
    linked: true,
    account: {
      membership_id:
        bungieAccount.membership_id,

      membership_type:
        bungieAccount.membership_type,

      bungie_name:
        bungieAccount.bungie_name,
    },
  });
});

/* =========================================================
   UNLINK BUNGIE ACCOUNT
========================================================= */

app.post("/api/bungie/unlink", async (c) => {
  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host"
  );

  if (!sessionId) {
    return c.json(
      {
        error: "Not authenticated",
      },
      401
    );
  }

  const session = await c.env.DB
    .prepare(
      `SELECT
        user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{
      user_id: number;
    }>();

  if (!session) {
    return c.json(
      {
        error: "Not authenticated",
      },
      401
    );
  }

  await c.env.DB
    .prepare(
      `DELETE FROM bungie_accounts
       WHERE user_id = ?`
    )
    .bind(session.user_id)
    .run();

  return c.json({
    success: true,
  });
});

/* =========================================================
   GAME - WEAPON VAULT
========================================================= */

const VAULT_MAX_MASTERWORK = 77;
const VAULT_ACHIEVEMENT_GROUPS: Record<string, string[]> = {
  Destinations: ["cosmodrome","edz","nessus","dreaming city","moon","europa","throne world","neomuna","pale heart","plaguelands"],
  Vanguard: ["strike","nf","gm"],
  Pinnacle: ["bgs","emph","nigh","seraph","elivagar","lucent","cos","sos","eow","coil","contest","nether"],
  Endgame: ["goa","wr","dual","st","poh","vh","sd","gotd","proph","sotw","eq","scourge","levi","lw","gos","dsc","vow","ron","se","vog","kf","ce","udp"],
  Fishing: ["fishing"],
};
const VAULT_LEGACY_NAMES: Record<string,string> = {"Savathûn's Spire":"Lucent Fireteam","Solo Ops":"Strikes","Fireteam Ops":"Nightfalls","Arena Ops":"Grandmasters"};
const VAULT_SOURCE_NAMES: Record<string, string> = {
  "cosmodrome": "Cosmodrome",
  "edz": "European Dead Zone",
  "nessus": "Nessus",
  "dreaming city": "Dreaming City",
  "moon": "Moon",
  "europa": "Europa",
  "throne world": "Throne World",
  "neomuna": "Neomuna",
  "pale heart": "The Pale Heart",
  "plaguelands": "Plaguelands",
  "cos": "Crown of Sorrow",
  "sos": "Spire of Stars",
  "eow": "Eater of Worlds",
  "sotw": "Spire of the Watcher",
  "eq": "Equilibrium",
  "vog": "Vault of Glass",
  "kf": "King's Fall",
  "ce": "Crota's End",
  "udp": "Ultimate DP",
  "strike": "Solo Ops",
  "nf": "Fireteam Ops",
  "gm": "Arena Ops",
  "bgs": "Battlegrounds",
  "emph": "Empire Hunt",
  "nigh": "Nightmare Hunt",
  "seraph": "Exo Challenge",
  "elivagar": "Great Hunt",
  "lucent": "Savathûn's Spire",
  "coil": "The Coil",
  "contest": "Kells Contest",
  "nether": "The Nether",
  "goa": "Grasp of Avarice",
  "wr": "Warlord's Ruin",
  "dual": "Duality",
  "st": "Shattered Throne",
  "poh": "Pit of Heresy",
  "vh": "Vesper's Host",
  "sd": "Sundered Doctrine",
  "gotd": "Ghosts of the Deep",
  "proph": "Prophecy",
  "scourge": "Scourge of the Past",
  "levi": "Leviathan",
  "lw": "Last Wish",
  "gos": "Garden of Salvation",
  "dsc": "Deepstone Crypt",
  "vow": "Vow of the Disciple",
  "ron": "Root of Nightmares",
  "se": "Salvation's Edge",
  "fishing": "Fishing",
};
async function resetVaultAchievementCycle(db: D1Database, userId: number, weaponName: string) {
  const row = await db.prepare("SELECT source FROM weapons WHERE lower(name) = lower(?) OR lower(name) = lower(?) LIMIT 1")
    .bind(weaponName, getVaultBaseWeaponName(weaponName)).first<{source:string|null}>();
  const source = row?.source?.trim().toLowerCase();
  if (!source) return;
  const names = [VAULT_SOURCE_NAMES[source] ?? source.toUpperCase()];
  for (const [category, sources] of Object.entries(VAULT_ACHIEVEMENT_GROUPS))
    if (sources.includes(source)) names.push(category);
  for (const name of names) {
    await db.prepare(`INSERT INTO global_activity_feed (user_id,activity_name,activity_type,result,weapon_name,weapon_adept)
      VALUES (?,?,'achievement_reset','RESET',NULL,0)`).bind(userId,name).run();
  }
}

async function publishVaultAchievements(db: D1Database, userId: number, weaponName: string, includeWeapon: boolean, sourceOverride?: string) {
  const catalog = await db.prepare("SELECT name, source FROM weapons WHERE source IS NOT NULL").all<{name:string;source:string}>();
  const owned = await db.prepare("SELECT weapon_name, masterwork FROM player_weapons WHERE user_id = ?").bind(userId).all<{weapon_name:string;masterwork:number}>();
  const levels = new Map((owned.results ?? []).map(row => [row.weapon_name.trim().toLowerCase(), Number(row.masterwork)]));
  // Use the exact same two-tier family model as the Vault overview.
  // Catalogs may contain only the base weapon row; the Vault still
  // displays its Adept counterpart, so both must count toward completion.
  const families = new Map<string, Map<string, "Adept" | "Timelost" | "Harrowed">>();
  for (const row of catalog.results ?? []) {
    const source = row.source.trim().toLowerCase();
    const base = getVaultBaseWeaponName(row.name).trim().toLowerCase();
    if (!families.has(source)) families.set(source, new Map());
    const variants = families.get(source)!;
    variants.set(base, getVaultVariantSuffix(row.name) ?? variants.get(base) ?? "Adept");
  }
  const complete = (source: string) => {
    const group = families.get(source);
    return !!group?.size && [...group].every(([base, suffix]) =>
      (levels.get(base) ?? -1) >= VAULT_MAX_MASTERWORK &&
      (levels.get(`${base} (${suffix.toLowerCase()})`) ?? -1) >= VAULT_MAX_MASTERWORK
    );
  };
  const announce = async (activityName: string, activityType: string, result: string, name: string | null) => {
    const legacyName = activityType === "legendary_achievement" ? (VAULT_LEGACY_NAMES[activityName] ?? activityName) : activityName;
    // Individual weapon achievements are repeatable on every new 77/77.
    // Source/category achievements are repeatable only after a reset.
    await db.prepare(`INSERT INTO global_activity_feed (user_id,activity_name,activity_type,result,weapon_name,weapon_adept)
      SELECT ?,?,?,?, ?,0 WHERE ? = 'masterwork' OR NOT EXISTS (
        SELECT 1 FROM global_activity_feed earned
        WHERE earned.user_id = ? AND earned.activity_type = ? AND earned.activity_name IN (?, ?)
          AND earned.id > COALESCE((
            SELECT MAX(reset.id) FROM global_activity_feed reset
            WHERE reset.user_id = ? AND reset.activity_type = 'achievement_reset'
              AND reset.activity_name IN (?, ?)
          ), 0)
      )`).bind(userId,activityName,activityType,result,name,activityType,userId,activityType,activityName,legacyName,userId,activityName,legacyName).run();
  };
  if (includeWeapon) {
    await announce(weaponName, "masterwork", "ACHIEVEMENT", weaponName);
  }
  const source = sourceOverride?.trim().toLowerCase() ?? (catalog.results ?? []).find(row => row.name.trim().toLowerCase() === weaponName.trim().toLowerCase())?.source?.trim().toLowerCase() ?? (catalog.results ?? []).find(row => getVaultBaseWeaponName(row.name).toLowerCase() === getVaultBaseWeaponName(weaponName).toLowerCase())?.source?.trim().toLowerCase();
  if (!source || !complete(source)) return;
  await announce(VAULT_SOURCE_NAMES[source] ?? source.toUpperCase(), "legendary_achievement", "LEGENDARY ACHIEVEMENT", null);
  for (const [category, sources] of Object.entries(VAULT_ACHIEVEMENT_GROUPS)) {
    if (sources.includes(source) && sources.length > 0 && sources.every(complete)) {
      await announce(category, "exotic_achievement", "EXOTIC ACHIEVEMENT", null);
    }
  }
}


const VAULT_SPECIAL_VARIANT_SUFFIX =
  /\s*\((Adept|Timelost|Harrowed)\)\s*$/i;

function getVaultBaseWeaponName(
  weaponName: string,
): string {
  return weaponName
    .replace(VAULT_SPECIAL_VARIANT_SUFFIX, "")
    .trim();
}

function getVaultVariantSuffix(
  weaponName: string,
): "Adept" | "Timelost" | "Harrowed" | null {
  const match =
    weaponName.match(VAULT_SPECIAL_VARIANT_SUFFIX);

  if (!match) return null;

  const suffix = match[1].toLowerCase();

  if (suffix === "timelost") return "Timelost";
  if (suffix === "harrowed") return "Harrowed";
  return "Adept";
}


function getVaultMasterworkCost(
  rarity: string | null,
  weaponName: string,
  currentLevel: number,
): Record<string, number> {
  const specialVariant =
    getVaultVariantSuffix(weaponName) !== null;

  const effectiveRarity = specialVariant
    ? "exotic"
    : String(rarity ?? "Legendary")
        .trim()
        .toLowerCase();

  const cost: Record<string, number> = {
    Glimmer: 2500 * (currentLevel + 1),
  };

  if (effectiveRarity === "exotic") {
    cost["Enhancement Core"] =
      (currentLevel * 2 + 4) * 2;
    cost["Enhancement Prism"] =
      (currentLevel * 2 + 3) * 2;
    cost["Ascendant Shard"] =
      (currentLevel + 1) * 2;

    if (currentLevel >= 3) {
      cost["Ascendant Alloy"] =
        currentLevel - 2;
    }
  } else {
    cost["Enhancement Core"] =
      (currentLevel * 2 + 3) * 3;
    cost["Enhancement Prism"] =
      (currentLevel + 1) * 3;
    cost["Ascendant Shard"] =
      (currentLevel + 1) * 2;

    if (currentLevel >= 3) {
      cost["Ascendant Alloy"] =
        currentLevel - 2;
    }
  }

  // Reduce the entire cost curve, including its rank-77 ceiling, by 33%.
  for (const material of Object.keys(cost)) {
    cost[material] = Math.max(1, Math.round(cost[material] * 0.67));
  }
  return cost;
}

app.get("/api/game/vault/index", async (c) => {
  const sessionId = getCookie(c, SESSION_COOKIE, "host");
  if (!sessionId) {
    return c.json({ authenticated: false }, 401);
  }

  const session = await c.env.DB
    .prepare(`SELECT user_id FROM sessions WHERE id = ? LIMIT 1`)
    .bind(sessionId)
    .first<{ user_id: number }>();

  if (!session) {
    return c.json({ authenticated: false }, 401);
  }

  const [catalog, owned] = await Promise.all([
    c.env.DB.prepare(
      `SELECT name, source FROM weapons ORDER BY source, name`,
    ).all<{ name: string; source: string | null }>(),
    c.env.DB.prepare(
      `SELECT weapon_name, masterwork FROM player_weapons WHERE user_id = ?`,
    ).bind(session.user_id).all<{ weapon_name: string; masterwork: number }>(),
  ]);

  const ownedMap = new Map(
    owned.results.map((row) => [
      row.weapon_name.trim().toLowerCase(),
      row.masterwork,
    ]),
  );

  const sources: Record<string, {
    normalOwned: number;
    normalTotal: number;
    adeptOwned: number;
    adeptTotal: number;
    owned: number;
    total: number;
    maxed: number;
  }> = {};

  let normalOwned = 0;
  let adeptOwned = 0;
  let maxed = 0;

  /*
   * The catalog may contain both "Weapon" and "Weapon (Adept)" rows.
   * Treat those as ONE logical weapon family. Otherwise the Vault index
   * double-counts the family and later code can manufacture
   * "Weapon (Adept) (Adept)".
   */
  const catalogFamilies = new Map<
    string,
    { name: string; source: string }
  >();

  for (const weapon of catalog.results) {
    const source = weapon.source ?? "unknown";
    const baseName = weapon.name
      .replace(VAULT_SPECIAL_VARIANT_SUFFIX, "")
      .trim();
    const familyKey =
      `${source.trim().toLowerCase()}::${baseName.toLowerCase()}`;

    if (!catalogFamilies.has(familyKey)) {
      catalogFamilies.set(familyKey, {
        name: baseName,
        source,
      });
    }
  }

  for (const weapon of catalogFamilies.values()) {
    const source = weapon.source;
    const normalKey = weapon.name.trim().toLowerCase();
    const specialKeys = [
      `${weapon.name} (Adept)`.trim().toLowerCase(),
      `${weapon.name} (Timelost)`.trim().toLowerCase(),
      `${weapon.name} (Harrowed)`.trim().toLowerCase(),
    ];
    const normalMw = ownedMap.get(normalKey);
    const adeptMw = specialKeys
      .map((key) => ownedMap.get(key))
      .find((value) => value !== undefined);

    const stats = sources[source] ?? {
      normalOwned: 0, normalTotal: 0, adeptOwned: 0, adeptTotal: 0,
      owned: 0, total: 0, maxed: 0,
    };

    stats.normalTotal += 1;
    stats.adeptTotal += 1;
    stats.total += 2;

    if (normalMw !== undefined) {
      normalOwned += 1;
      stats.normalOwned += 1;
      stats.owned += 1;
      if (normalMw >= VAULT_MAX_MASTERWORK) { maxed += 1; stats.maxed += 1; }
    }

    if (adeptMw !== undefined) {
      adeptOwned += 1;
      stats.adeptOwned += 1;
      stats.owned += 1;
      if (adeptMw >= VAULT_MAX_MASTERWORK) { maxed += 1; stats.maxed += 1; }
    }

    sources[source] = stats;
  }

  const normalTotal = catalogFamilies.size;
  const adeptTotal = catalogFamilies.size;
  const total = normalTotal + adeptTotal;
  const totalOwned = normalOwned + adeptOwned;

  return c.json({
    authenticated: true,
    maxMasterwork: VAULT_MAX_MASTERWORK,
    collection: {
      owned: totalOwned,
      total,
      percentage: total > 0 ? totalOwned / total * 100 : 0,
      maxed,
      normal: { owned: normalOwned, total: normalTotal },
      adept: { owned: adeptOwned, total: adeptTotal },
    },
    sources,
  });
});

// Private vault editing: only account ID 1 can grant or adjust a catalog weapon.
app.post("/api/game/vault/admin-weapon", async (c) => {
  const sessionId = getCookie(c, SESSION_COOKIE, "host");
  if (!sessionId) return c.json({ authenticated: false }, 401);
  const session = await c.env.DB.prepare("SELECT user_id FROM sessions WHERE id = ? AND expires_at > ? LIMIT 1")
    .bind(sessionId, new Date().toISOString()).first<{user_id:number}>();
  if (!session) return c.json({ authenticated: false }, 401);
  if (Number(session.user_id) !== 1) return c.json({ error: "Forbidden" }, 403);
  const body = await c.req.json().catch(() => null) as {weaponName?:unknown;masterwork?:unknown} | null;
  const weaponName = typeof body?.weaponName === "string" ? body.weaponName.trim() : "";
  const level = body?.masterwork;
  if (!weaponName || typeof level !== "number" || !Number.isInteger(level) || level < 0 || level > VAULT_MAX_MASTERWORK)
    return c.json({ error: "Invalid weapon or masterwork rank (0–77)." }, 400);
  const base = getVaultBaseWeaponName(weaponName);
  const variant = getVaultVariantSuffix(weaponName);
  const catalog = await c.env.DB.prepare("SELECT name FROM weapons WHERE lower(name) = lower(?) OR lower(name) = lower(?) LIMIT 1")
    .bind(weaponName, base).first<{name:string}>();
  if (!catalog) return c.json({ error: "Weapon not in catalog." }, 404);
  const prior = await c.env.DB.prepare("SELECT masterwork FROM player_weapons WHERE user_id = ? AND lower(weapon_name) = lower(?) LIMIT 1")
    .bind(session.user_id, weaponName).first<{masterwork:number}>();
  await c.env.DB.prepare(`INSERT INTO player_weapons (user_id,weapon_name,masterwork)
    VALUES (?,?,?) ON CONFLICT(user_id,weapon_name) DO UPDATE SET masterwork = excluded.masterwork`)
    .bind(session.user_id, variant ? base + " (" + variant + ")" : base, level).run();
  if ((prior?.masterwork ?? -1) >= VAULT_MAX_MASTERWORK && level < VAULT_MAX_MASTERWORK)
    await resetVaultAchievementCycle(c.env.DB, session.user_id, weaponName);
  if ((prior?.masterwork ?? -1) < VAULT_MAX_MASTERWORK && level === VAULT_MAX_MASTERWORK)
    await publishVaultAchievements(c.env.DB, session.user_id, weaponName, true);
  return c.json({ success: true, weaponName, masterwork: level });
});

app.get("/api/game/weapons/masterwork", async (c) => {
  const sessionId = getCookie(c, SESSION_COOKIE, "host");
  if (!sessionId) return c.json({ authenticated: false }, 401);

  const session = await c.env.DB
    .prepare(`SELECT user_id FROM sessions WHERE id = ? LIMIT 1`)
    .bind(sessionId)
    .first<{ user_id: number }>();
  if (!session) return c.json({ authenticated: false }, 401);

  const weaponName = c.req.query("weaponName")?.trim();
  if (!weaponName) return c.json({ error: "Missing weapon name" }, 400);

  const ownedWeapon = await c.env.DB
    .prepare(`SELECT masterwork FROM player_weapons WHERE user_id = ? AND lower(weapon_name) = lower(?) LIMIT 1`)
    .bind(session.user_id, weaponName)
    .first<{ masterwork: number }>();
  if (!ownedWeapon) return c.json({ error: "You do not own this weapon." }, 403);

  const currentMasterwork = Math.max(0, Number(ownedWeapon.masterwork) || 0);
  const baseName = getVaultBaseWeaponName(weaponName);
  const catalogWeapon = await c.env.DB
    .prepare(`SELECT rarity FROM weapons WHERE lower(name) = lower(?) LIMIT 1`)
    .bind(baseName)
    .first<{ rarity: string | null }>();
  if (!catalogWeapon) return c.json({ error: "Weapon is not in the Vault catalog." }, 404);

  return c.json({
    authenticated: true,
    weaponName,
    masterwork: currentMasterwork,
    maxMasterwork: VAULT_MAX_MASTERWORK,
    maxed: currentMasterwork >= VAULT_MAX_MASTERWORK,
    cost: currentMasterwork >= VAULT_MAX_MASTERWORK
      ? {}
      : getVaultMasterworkCost(catalogWeapon.rarity, weaponName, currentMasterwork),
  });
});

app.post("/api/game/weapons/masterwork", async (c) => {
  const sessionId = getCookie(c, SESSION_COOKIE, "host");
  if (!sessionId) {
    return c.json({ authenticated: false, error: "Not authenticated" }, 401);
  }

  const session = await c.env.DB
    .prepare(`SELECT user_id FROM sessions WHERE id = ? LIMIT 1`)
    .bind(sessionId)
    .first<{ user_id: number }>();

  if (!session) {
    return c.json({ authenticated: false, error: "Not authenticated" }, 401);
  }

  let body: {
    weaponName?: string;
    amount?: number | "max";
  };

  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const weaponName = body.weaponName?.trim();
  const amount = body.amount ?? 1;

  if (!weaponName) {
    return c.json({ error: "Invalid weapon name" }, 400);
  }

  if (amount !== "max" && (!Number.isInteger(amount) || amount < 1 || amount > VAULT_MAX_MASTERWORK)) {
    return c.json({ error: "Invalid Masterwork amount" }, 400);
  }

  const ownedWeapon = await c.env.DB
    .prepare(
      `SELECT masterwork
       FROM player_weapons
       WHERE user_id = ?
         AND lower(weapon_name) = lower(?)
       LIMIT 1`,
    )
    .bind(session.user_id, weaponName)
    .first<{ masterwork: number }>();

  if (!ownedWeapon) {
    return c.json({ error: "You do not own this weapon." }, 403);
  }

  const currentMasterwork = Math.min(
    VAULT_MAX_MASTERWORK,
    Math.max(0, Number(ownedWeapon.masterwork) || 0),
  );

  if (currentMasterwork >= VAULT_MAX_MASTERWORK) {
    return c.json(
      { error: "This weapon is already fully masterworked." },
      409,
    );
  }

  const baseName = getVaultBaseWeaponName(weaponName);

  const catalogWeapon = await c.env.DB
    .prepare(
      `SELECT rarity
       FROM weapons
       WHERE lower(name) = lower(?)
          OR lower(name) = lower(?)
          OR lower(name) = lower(?)
          OR lower(name) = lower(?)
       LIMIT 1`,
    )
    .bind(
      baseName,
      `${baseName} (Adept)`,
      `${baseName} (Timelost)`,
      `${baseName} (Harrowed)`,
    )
    .first<{ rarity: string | null }>();

  if (!catalogWeapon) {
    return c.json(
      { error: "Weapon is not in the Vault catalog." },
      404,
    );
  }

  const [currencyRows, materialRows] = await Promise.all([
    c.env.DB
      .prepare(
        `SELECT currency_name, amount
         FROM player_currencies
         WHERE user_id = ?`,
      )
      .bind(session.user_id)
      .all<{ currency_name: string; amount: number }>(),
    c.env.DB
      .prepare(
        `SELECT material_name, amount
         FROM player_upgrade_materials
         WHERE user_id = ?`,
      )
      .bind(session.user_id)
      .all<{ material_name: string; amount: number }>(),
  ]);

  const available = new Map<string, number>();

  for (const row of currencyRows.results) {
    available.set(row.currency_name, Number(row.amount) || 0);
  }

  for (const row of materialRows.results) {
    available.set(row.material_name, Number(row.amount) || 0);
  }

  const cumulativeCost: Record<string, number> = {};
  let targetMasterwork = currentMasterwork;

  const requestedTarget =
    amount === "max"
      ? VAULT_MAX_MASTERWORK
      : Math.min(
          VAULT_MAX_MASTERWORK,
          currentMasterwork + amount,
        );

  for (
    let level = currentMasterwork;
    level < requestedTarget;
    level += 1
  ) {
    const rankCost = getVaultMasterworkCost(
      catalogWeapon.rarity,
      weaponName,
      level,
    );

    const candidateCost = {
      ...cumulativeCost,
    };

    for (const [material, costAmount] of Object.entries(rankCost)) {
      candidateCost[material] =
        (candidateCost[material] ?? 0) + costAmount;
    }

    const affordable = Object.entries(candidateCost).every(
      ([material, costAmount]) =>
        (available.get(material) ?? 0) >= costAmount,
    );

    if (!affordable) {
      break;
    }

    Object.assign(cumulativeCost, candidateCost);
    targetMasterwork = level + 1;
  }

  const ranksGained =
    targetMasterwork - currentMasterwork;

  if (ranksGained <= 0) {
    return c.json(
      {
        error: "You do not have enough materials for another Masterwork rank.",
        masterwork: currentMasterwork,
        maxMasterwork: VAULT_MAX_MASTERWORK,
      },
      409,
    );
  }

  /*
   * Numeric rank increments are exact actions: spend nothing if the
   * complete requested upgrade is unaffordable. MAX may stop early.
   */
  if (
    amount !== "max" &&
    targetMasterwork !== requestedTarget
  ) {
    return c.json(
      {
        error:
          `You do not have enough materials to Masterwork +${amount}.`,
        masterwork: currentMasterwork,
        maxMasterwork: VAULT_MAX_MASTERWORK,
      },
      409,
    );
  }

  const statements = Object.entries(cumulativeCost).map(
    ([material, costAmount]) =>
      material === "Glimmer"
        ? c.env.DB
            .prepare(
              `UPDATE player_currencies
               SET amount = amount - ?
               WHERE user_id = ?
                 AND currency_name = ?
                 AND amount >= ?`,
            )
            .bind(
              costAmount,
              session.user_id,
              material,
              costAmount,
            )
        : c.env.DB
            .prepare(
              `UPDATE player_upgrade_materials
               SET amount = amount - ?
               WHERE user_id = ?
                 AND material_name = ?
                 AND amount >= ?`,
            )
            .bind(
              costAmount,
              session.user_id,
              material,
              costAmount,
            ),
  );

  statements.push(
    c.env.DB
      .prepare(
        `UPDATE player_weapons
         SET masterwork = ?
         WHERE user_id = ?
           AND lower(weapon_name) = lower(?)
           AND masterwork = ?
           AND masterwork < ?`,
      )
      .bind(
        targetMasterwork,
        session.user_id,
        weaponName,
        currentMasterwork,
        VAULT_MAX_MASTERWORK,
      ),
  );

  await c.env.DB.batch(statements);

  const updated = await c.env.DB
    .prepare(
      `SELECT masterwork
       FROM player_weapons
       WHERE user_id = ?
         AND lower(weapon_name) = lower(?)
       LIMIT 1`,
    )
    .bind(session.user_id, weaponName)
    .first<{ masterwork: number }>();

  if (!updated || updated.masterwork !== targetMasterwork) {
    return c.json(
      {
        error:
          "Masterwork state changed. Refresh and try again.",
      },
      409,
    );
  }

  if (currentMasterwork < VAULT_MAX_MASTERWORK && updated.masterwork === VAULT_MAX_MASTERWORK) {
    await publishVaultAchievements(c.env.DB, session.user_id, weaponName, true);
  }

  return c.json({
    success: true,
    weaponName,
    previousMasterwork: currentMasterwork,
    masterwork: updated.masterwork,
    ranksGained,
    maxMasterwork: VAULT_MAX_MASTERWORK,
    cost: cumulativeCost,
    maxed:
      updated.masterwork >= VAULT_MAX_MASTERWORK,
  });
});

// Vault collection overview. Requires migrations/2026-11-08-vault-overview.sql.
async function vaultUserId(c: any): Promise<number | null> {
  const sessionId = getCookie(c, SESSION_COOKIE, "host");
  if (!sessionId) return null;
  const row = await c.env.DB.prepare("SELECT user_id FROM sessions WHERE id = ? LIMIT 1")
    .bind(sessionId).first() as { user_id: number } | null;
  return row?.user_id ?? null;
}

app.get("/api/game/vault/overview", async (c) => {
  const userId = await vaultUserId(c);
  if (userId === null) return c.json({ authenticated: false }, 401);
  const [catalog, owned, recent, favorites] = await Promise.all([
    c.env.DB.prepare("SELECT name, source FROM weapons WHERE source IS NOT NULL").all<{ name: string; source: string }>(),
    c.env.DB.prepare("SELECT weapon_name, masterwork FROM player_weapons WHERE user_id = ?").bind(userId).all<{ weapon_name: string; masterwork: number }>(),
    c.env.DB.prepare(`SELECT weapon_name AS name, source, acquired_at AS acquiredAt
      FROM vault_weapon_drops WHERE user_id = ? ORDER BY id DESC LIMIT 15`).bind(userId).all<{ name: string; source: string; acquiredAt: string }>(),
    c.env.DB.prepare("SELECT weapon_name FROM vault_weapon_favorites WHERE user_id = ? ORDER BY created_at ASC")
      .bind(userId).all<{ weapon_name: string }>(),
  ]);
  const ownedMap = new Map(owned.results.map(row => [row.weapon_name.trim().toLowerCase(), row.masterwork]));
  const sources: Record<string, { normal: { owned: number; total: number; maxed: number }; adept: { owned: number; total: number; maxed: number } }> = {};
  const seen = new Set<string>();
  for (const weapon of catalog.results) {
    const source = weapon.source.trim().toLowerCase();
    const base = weapon.name.replace(/\s*\((Adept|Timelost|Harrowed)\)\s*$/i, '').trim();
    const key = `${source}:${base.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const suffix = catalog.results.find(row => row.source?.trim().toLowerCase() === source &&
      row.name.toLowerCase().startsWith(`${base.toLowerCase()} (`))?.name.match(/\((Adept|Timelost|Harrowed)\)$/i)?.[1] ?? 'Adept';
    const row = sources[source] ??= { normal: { owned: 0, total: 0, maxed: 0 }, adept: { owned: 0, total: 0, maxed: 0 } };
    for (const [tier, name] of [['normal', base], ['adept', `${base} (${suffix})`]] as const) {
      const stats = row[tier];
      stats.total++;
      const masterwork = ownedMap.get(name.toLowerCase());
      if (masterwork !== undefined) { stats.owned++; if (masterwork >= 77) stats.maxed++; }
    }
  }
  const favoriteNames = favorites.results.map(row => row.weapon_name);
  const favoriteWeapons = favoriteNames.map(name => ({ name, source: catalog.results.find(row => row.name.toLowerCase() === name.toLowerCase())?.source ?? '', masterwork: Number(ownedMap.get(name.toLowerCase()) ?? 0) }));
  return c.json({ authenticated: true, sources, recent: recent.results.map(row => ({ ...row, masterwork: Number(ownedMap.get(row.name.toLowerCase()) ?? 0) })), favorites: favoriteNames, favoriteWeapons });
});

app.post("/api/game/vault/favorites", async (c) => {
  const userId = await vaultUserId(c);
  if (userId === null) return c.json({ authenticated: false }, 401);
  const body = await c.req.json().catch(() => null) as { weaponName?: unknown; favorite?: unknown } | null;
  const name = typeof body?.weaponName === 'string' ? body.weaponName.trim() : '';
  if (!name || name.length > 200 || typeof body?.favorite !== 'boolean') return c.json({ error: 'Invalid favorite request' }, 400);
  const owned = await c.env.DB.prepare("SELECT weapon_name FROM player_weapons WHERE user_id = ? AND lower(weapon_name) = lower(?) LIMIT 1")
    .bind(userId, name).first<{ weapon_name: string }>();
  if (!owned) return c.json({ error: 'Only owned weapons can be favorited' }, 403);
  if (body.favorite) {
    // The unique index and limit check run inside one statement to avoid concurrent requests exceeding three.
    await c.env.DB.prepare(`INSERT OR IGNORE INTO vault_weapon_favorites (user_id, weapon_name)
      SELECT ?, ? WHERE (
        SELECT COUNT(*) FROM vault_weapon_favorites
        WHERE user_id = ?
          AND (lower(weapon_name) LIKE '% (adept)' OR lower(weapon_name) LIKE '% (timelost)' OR lower(weapon_name) LIKE '% (harrowed)')
            = (lower(?) LIKE '% (adept)' OR lower(?) LIKE '% (timelost)' OR lower(?) LIKE '% (harrowed)')
      ) < 4`)
      .bind(userId, owned.weapon_name, userId, owned.weapon_name, owned.weapon_name, owned.weapon_name).run();
  } else {
    await c.env.DB.prepare("DELETE FROM vault_weapon_favorites WHERE user_id = ? AND lower(weapon_name) = lower(?)")
      .bind(userId, name).run();
  }
  const favorites = await c.env.DB.prepare("SELECT weapon_name FROM vault_weapon_favorites WHERE user_id = ? ORDER BY created_at ASC")
    .bind(userId).all<{ weapon_name: string }>();
  const favoriteNames = favorites.results.map(row => row.weapon_name);
  const favoriteWeapons = await Promise.all(favoriteNames.map(async name => {
    const row = await c.env.DB.prepare("SELECT source FROM weapons WHERE lower(name) = lower(?) LIMIT 1")
      .bind(name).first<{ source: string }>();
    return { name, source: row?.source ?? '', masterwork: Number((await c.env.DB.prepare("SELECT masterwork FROM player_weapons WHERE user_id = ? AND lower(weapon_name) = lower(?) LIMIT 1").bind(userId, name).first<{ masterwork: number }>())?.masterwork ?? 0) };
  }));
  return c.json({ favorites: favoriteNames, favoriteWeapons });
});

app.get("/api/game/weapons", async (c) => {
  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host"
  );

  if (!sessionId) {
    return c.json(
      {
        authenticated: false,
        weapons: [],
      },
      401
    );
  }

  const session = await c.env.DB
    .prepare(
      `SELECT user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{
      user_id: number;
    }>();

  if (!session) {
    return c.json(
      {
        authenticated: false,
        weapons: [],
      },
      401
    );
  }

  const source = c.req.query("source");

  if (!source) {
    return c.json(
      {
        authenticated: true,
        error: "Missing weapon source",
        weapons: [],
      },
      400
    );
  }

  /*
   * Load every weapon belonging to this
   * activity/source from the master catalog.
   */
  const catalog = await c.env.DB
    .prepare(
      `SELECT
         name,
         emoji_id,
         rarity,
         source,
         activity_type
       FROM weapons
       WHERE source = ?
       ORDER BY name ASC`
    )
    .bind(source)
    .all<{
      name: string;
      emoji_id: string | null;
      rarity: string | null;
      source: string | null;
      activity_type: string | null;
    }>();

  /*
   * Load the current player's owned weapons.
   */
  const owned = await c.env.DB
    .prepare(
      `SELECT
         weapon_name,
         masterwork
       FROM player_weapons
       WHERE user_id = ?`
    )
    .bind(session.user_id)
    .all<{
      weapon_name: string;
      masterwork: number;
    }>();

  /*
   * Map owned weapon names for fast lookup.
   */
  const ownedMap = new Map<
    string,
    number
  >();

  for (const weapon of owned.results) {
    ownedMap.set(
      weapon.weapon_name.trim().toLowerCase(),
      weapon.masterwork
    );
  }

  /*
   * IMPORTANT:
   *
   * weapons is deliberately returned as an ARRAY.
   *
   * Even when no weapons exist for a source,
   * the response will be:
   *
   * weapons: []
   *
   * Never weapons: {}
   */
  /*
   * Canonicalize catalog rows into weapon families.
   *
   * Some catalog sources already contain explicit "(Adept)" rows.
   * Those rows belong to the same family as the normal weapon and must
   * not become a second card or receive another "(Adept)" suffix.
   */
  const catalogFamilies = new Map<
    string,
    {
      name: string;
      emoji_id: string | null;
      rarity: string | null;
      source: string | null;
      activity_type: string | null;
      variantSuffix: "Adept" | "Timelost" | "Harrowed";
    }
  >();

  for (const weapon of catalog.results) {
    const baseName =
      getVaultBaseWeaponName(weapon.name);
    const familyKey = baseName.toLowerCase();
    const existing = catalogFamilies.get(familyKey);
    const rowSuffix =
      getVaultVariantSuffix(weapon.name);

    if (!existing) {
      catalogFamilies.set(familyKey, {
        name: baseName,
        emoji_id: weapon.emoji_id,
        rarity: weapon.rarity,
        source: weapon.source,
        activity_type: weapon.activity_type,
        variantSuffix: rowSuffix ?? "Adept",
      });
      continue;
    }

    if (rowSuffix) {
      existing.variantSuffix = rowSuffix;
    }

    if (!rowSuffix) {
      existing.emoji_id = weapon.emoji_id;
      existing.rarity = weapon.rarity;
      existing.source = weapon.source;
      existing.activity_type = weapon.activity_type;
    }
  }

  const weapons = Array.from(catalogFamilies.values()).map(
    (weapon) => {
      const normalName = weapon.name;
      const specialName =
        `${weapon.name} (${weapon.variantSuffix})`;
      const normalKey =
        normalName.trim().toLowerCase();
      const specialKey =
        specialName.trim().toLowerCase();

      return {
        name: weapon.name,

        emojiId:
          weapon.emoji_id,

        rarity:
          weapon.rarity,

        source:
          weapon.source,

        activityType:
          weapon.activity_type,

        variantSuffix:
          weapon.variantSuffix,

        normal: {
          owned: ownedMap.has(normalKey),

          masterwork:
            ownedMap.get(normalKey) ?? 0,
        },

        adept: {
          owned: ownedMap.has(specialKey),

          masterwork:
            ownedMap.get(specialKey) ?? 0,
        },
      };
    }
  );

  // Compare against the displayed normal + special rows, not only
  // literal catalog entries (which may omit the special variant).
  const missingMasterworks = weapons.flatMap(weapon => [
    ...(weapon.normal.masterwork < VAULT_MAX_MASTERWORK ? [weapon.name] : []),
    ...(weapon.adept.masterwork < VAULT_MAX_MASTERWORK ? [`${weapon.name} (${weapon.variantSuffix})`] : []),
  ]);
  const sourceFullyMasterworked = weapons.length > 0 && missingMasterworks.length === 0;
  if (sourceFullyMasterworked) {
    await publishVaultAchievements(c.env.DB, session.user_id, weapons[0].name, false, source);
  }
  const legendaryName = VAULT_SOURCE_NAMES[source.trim().toLowerCase()] ?? source.trim().toUpperCase();
  const legendaryEvent = await c.env.DB.prepare(`SELECT id, created_at FROM global_activity_feed
    WHERE user_id = ? AND activity_type = 'legendary_achievement' AND activity_name IN (?, ?)
    ORDER BY id DESC LIMIT 1`).bind(session.user_id, legendaryName, VAULT_LEGACY_NAMES[legendaryName] ?? legendaryName).first<{id:number;created_at:string}>();


  return c.json({
    authenticated: true,
    canManageVault: Number(session.user_id) === 1,
    legendaryAchievement: { complete: sourceFullyMasterworked, missing: missingMasterworks, announced: Boolean(legendaryEvent), lastAnnouncedAt: legendaryEvent?.created_at ?? null },
    source,
    weapons,
  });
});


/* =========================================================
   GAME - PROFILE
========================================================= */


app.get("/api/game/profile", async (c) => {
  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host"
  );

  if (!sessionId) {
    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  const session = await c.env.DB
    .prepare(
      `SELECT user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{
      user_id: number;
    }>();

  if (!session) {
    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }


  // Backward-compatible full profile; frequent callers explicitly request only what they need.
  const view = c.req.query("view") ?? "full";
  if (!["full","overview","level","materials"].includes(view)) return c.json({error:"Invalid profile view"},400);
  const readMaterials = async () => {
  /* =======================================================
     CURRENCIES
  ======================================================= */

  const currencies =
    await c.env.DB
      .prepare(
        `SELECT
          currency_name,
          amount
         FROM player_currencies
         WHERE user_id = ?
         ORDER BY currency_name`
      )
      .bind(session.user_id)
      .all<{
        currency_name: string;
        amount: number;
      }>();

  const currencyMap: Record<
    string,
    number
  > = {};

  for (const row of currencies.results ?? []) {
    currencyMap[row.currency_name] =
      row.amount;
  }

  /* =======================================================
     UPGRADE MATERIALS
  ======================================================= */

  const upgradeMaterials =
    await c.env.DB
      .prepare(
        `SELECT
          material_name,
          amount
         FROM player_upgrade_materials
         WHERE user_id = ?
         ORDER BY material_name`
      )
      .bind(session.user_id)
      .all<{
        material_name: string;
        amount: number;
      }>();

  const upgradeMaterialMap: Record<
    string,
    number
  > = {};

  for (
    const row of
      upgradeMaterials.results ?? []
  ) {
    upgradeMaterialMap[
      row.material_name
    ] = row.amount;
  }


    return { currencyMap, upgradeMaterialMap };
  };
  if (view === "materials") {
    const { currencyMap, upgradeMaterialMap } = await readMaterials();
    return c.json({ authenticated: true, currencies: currencyMap, upgradeMaterials: upgradeMaterialMap });
  }

  /* =======================================================
     IMPORT GAME CALCULATIONS
  ======================================================= */

  const { getLevelProgress } =
    await import("./game/level");

  const {
    calculateArmorPower,
    calculateArtifactPower,
    calculateLevelPower,
  } = await import("./game/power");

  /* =======================================================
     PLAYER PROFILE
  ======================================================= */

  let profile =
    await c.env.DB
      .prepare(
        `SELECT
          level,
          exp,
          power,
          zone
         FROM player_profiles
         WHERE user_id = ?
         LIMIT 1`
      )
      .bind(session.user_id)
      .first<{
        level: number;
        exp: number;
        power: number;
        zone: string;
      }>();

  if (!profile) {
    await c.env.DB
      .prepare(
        `INSERT INTO player_profiles
          (
            user_id,
            level,
            exp,
            power,
            zone
          )
         VALUES (?, 0, 0, 0, 'Cosmodrome')`
      )
      .bind(session.user_id)
      .run();

    profile = {
      level: 0,
      exp: 0,
      power: 0,
      zone: "Cosmodrome",
    };
  }

  /* =======================================================
     LEVEL INFORMATION
  ======================================================= */

  const levelProgress =
    getLevelProgress(
      Number(profile.exp) || 0
    );

  const level = {
    current: levelProgress.level, max: null, powerBonusCap: 250,
    totalXp: levelProgress.totalXp, currentXp: levelProgress.currentXp,
    nextXp: levelProgress.nextXp, percentage: levelProgress.percentage,
  };
  if (view === "level") return c.json({ authenticated: true, level });

  /* =======================================================
     WEAPONS
  ======================================================= */

  // Phase 2: aggregate in SQLite instead of transferring every owned weapon
  // to the Worker. Mirrors calculateWeaponPower (normal 100, adept 200,
  // shared multiplier per nonnegative masterwork level) and preserves masterwork counts.
  const weaponSummary = await c.env.DB
    .prepare(
      `SELECT
         COUNT(*) AS owned,
         COALESCE(SUM(
           CASE WHEN LOWER(TRIM(COALESCE(weapons.rarity, 'normal'))) = 'adept'
             THEN 200 ELSE 100 END
           + MAX(0, COALESCE(player_weapons.masterwork, 0)) * ${MASTERWORK_POWER}
         ), 0) AS power,
         COALESCE(SUM(CASE WHEN player_weapons.masterwork >= ? THEN 1 ELSE 0 END), 0) AS masterworked
       FROM player_weapons
       LEFT JOIN weapons ON weapons.name = player_weapons.weapon_name
       WHERE player_weapons.user_id = ?`
    )
    .bind(VAULT_MAX_MASTERWORK, session.user_id)
    .first<{ owned: number; power: number; masterworked: number }>();

  const weaponPower = Number(weaponSummary?.power ?? 0);

  /* =======================================================
     ARMOR
  ======================================================= */

  const armor =
    await c.env.DB
      .prepare(
        `SELECT
          helmet,
          arms,
          chest,
          legs
         FROM player_armor
         WHERE user_id = ?
         LIMIT 1`
      )
      .bind(session.user_id)
      .first<ArmorRow>();

  const armorPower =
    calculateArmorPower(
      armor ?? null
    );

  /* =======================================================
     ARTIFACTS
  ======================================================= */

  const artifacts =
    await c.env.DB
      .prepare(
        `SELECT
          artifact_name,
          level
         FROM player_artifacts
         WHERE user_id = ?`
      )
      .bind(session.user_id)
      .all<ArtifactRow>();

  const artifactRows =
    artifacts.results ?? [];

  const artifactPower =
    calculateArtifactPower(
      artifactRows
    );

  /* =======================================================
     LEVEL POWER
  ======================================================= */

  const levelPower =
    calculateLevelPower(
      levelProgress.level
    );

  /* =======================================================
     POWER BREAKDOWN
  ======================================================= */

  const calculatedPower =
    weaponPower +
    armorPower +
    artifactPower +
    levelPower;

  if (view === "overview") return c.json({
    authenticated: true,
    profile: {level:levelProgress.level, exp:levelProgress.totalXp, power:calculatedPower, zone:profile.zone},
    level,
    weapons: {owned:Number(weaponSummary?.owned ?? 0), masterworked:Number(weaponSummary?.masterworked ?? 0)},
  });

  /* =======================================================
     DISCORD USER
  ======================================================= */

  const user =
    await c.env.DB
      .prepare(
        `SELECT
          id,
          discord_id,
          username,
          global_name,
          avatar
         FROM users
         WHERE id = ?
         LIMIT 1`
      )
      .bind(session.user_id)
      .first<{
        id: number;
        discord_id: string;
        username: string;
        global_name: string | null;
        avatar: string | null;
      }>();


  // Only public catalog metadata is cached; never cache player data in the shared edge cache.
  const countKey = new Request(new URL("/__discordiny_cache/weapon_count_v1", c.req.url).toString());
  const cachedCount = await caches.default.match(countKey).catch(() => undefined);
  let totalWeaponCount: number;
  if (cachedCount) {
    totalWeaponCount = Number(await cachedCount.json());
  } else {
    const total = await c.env.DB.prepare("SELECT COUNT(*) AS count FROM weapons").first<{count:number}>();
    totalWeaponCount = Number(total?.count ?? 0);
    c.executionCtx.waitUntil(caches.default.put(countKey, new Response(JSON.stringify(totalWeaponCount), {
      headers: {"Content-Type":"application/json","Cache-Control":"public, max-age=300"},
    })).catch(() => {}));
  }

  const { currencyMap, upgradeMaterialMap } = await readMaterials();

  /* =======================================================
     RESPONSE
  ======================================================= */

  // Migration 011 maintains daily aggregates of distinct run keys. Until the
  // migration is applied, keep the exact historical calculation on full profile only.
  let activityStats: {runs:number;activeDays:number;activitySeconds:number}|null;
  try {
    activityStats = await c.env.DB.prepare(`SELECT COALESCE(SUM(runs),0) AS runs,
      COUNT(CASE WHEN day <> '' AND runs > 0 THEN 1 END) AS activeDays,
      COALESCE(SUM(activity_seconds),0) AS activitySeconds
      FROM player_activity_daily_stats WHERE user_id = ?`).bind(session.user_id).first<{runs:number;activeDays:number;activitySeconds:number}>();
  } catch (error) {
    if (!String(error).includes("no such table: player_activity_daily_stats")) throw error;
    activityStats = await c.env.DB.prepare(`SELECT COUNT(*) AS runs, COUNT(DISTINCT date(created_at)) AS activeDays, COALESCE(SUM(CASE WHEN activity_type='raid' THEN 60 WHEN activity_type='dungeon' THEN 30 ELSE 0 END),0) AS activitySeconds FROM (SELECT DISTINCT activity_type,activity_name,result,created_at FROM global_activity_feed WHERE user_id=? AND activity_type IN ('raid','dungeon','strike','nightfall','gm','solo_ops','fireteam_ops','arena_ops','infiltration','showdown','crawl','pinnacle') AND UPPER(result) IN ('CLEAR','WIPE'))`).bind(session.user_id).first<{runs:number;activeDays:number;activitySeconds:number}>();
  }
  return c.json({
    authenticated: true,
    activityStats,

    user,

    profile: {
      level: levelProgress.level,
      exp: levelProgress.totalXp,
      power: calculatedPower,
      zone: profile.zone,
    },

    level,

    power: {
      total: calculatedPower,

      breakdown: {
        weapons: weaponPower,
        armor: armorPower,
        artifacts: artifactPower,
        level: levelPower,
      },
    },

    weapons: {
      owned: Number(weaponSummary?.owned ?? 0),
      masterworked: Number(weaponSummary?.masterworked ?? 0),
      total: totalWeaponCount,
    },

    armor: armor ?? {
      helmet: "placeholder",
      arms: "placeholder",
      chest: "placeholder",
      legs: "placeholder",
    },

    artifacts: artifactRows,

    currencies: currencyMap,

    upgradeMaterials:
      upgradeMaterialMap,
  });
});

app.post("/api/game/travel", async (c) => {
  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host",
  );

  if (!sessionId) {
    return c.json(
      { authenticated: false },
      401,
    );
  }

  const session = await c.env.DB
    .prepare(
      `SELECT user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`,
    )
    .bind(sessionId)
    .first<{ user_id: number }>();

  if (!session) {
    return c.json(
      { authenticated: false },
      401,
    );
  }

  let body: {
    destination?: string;
  };

  try {
    body = await c.req.json();
  } catch {
    return c.json(
      { error: "Invalid JSON body" },
      400,
    );
  }

  const destinations = [
    "Plaguelands",
    "Cosmodrome",
    "EDZ",
    "Nessus",
    "Dreaming City",
    "Moon",
    "Europa",
    "Throne World",
    "Neomuna",
    "Pale Heart",
  ];

  if (
    typeof body.destination !== "string" ||
    !destinations.includes(body.destination)
  ) {
    return c.json(
      { error: "Invalid destination" },
      400,
    );
  }

  await c.env.DB
    .prepare(
      `UPDATE player_profiles
       SET zone = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE user_id = ?`,
    )
    .bind(
      body.destination,
      session.user_id,
    )
    .run();

  return c.json({
    success: true,
    zone: body.destination,
  });
});

/* =========================================================
   GAME - EXPLORATION CLAIM

   Legacy cogs/zone.py behavior, with intentionally removed
   systems left out:
   - no fishing
   - no SIVA event
   - no Acclaim

   The old Acclaim-gated destination material remains as a
   normal exploration reward, using its base 25-50 roll.
========================================================= */

// Private testing convenience: only the account with numeric user ID 1
// can instantly cap its own exploration timer. Never accepts a user ID.
// Account ID 1 only: reset this account's daily activity charge counters.
// The user ID is always derived from the authenticated session.
app.post("/api/game/activities/reset-daily-charges", async (c) => {
  const sessionId = getCookie(c, SESSION_COOKIE, "host");
  if (!sessionId) return c.json({ authenticated: false }, 401);
  const session = await c.env.DB.prepare(
    "SELECT user_id FROM sessions WHERE id = ? LIMIT 1",
  ).bind(sessionId).first<{ user_id: number }>();
  if (!session) return c.json({ authenticated: false }, 401);
  if (Number(session.user_id) !== 1) return c.json({ error: "Forbidden" }, 403);

  const nowSeconds = Math.floor(Date.now() / 1000);
  const keys = [
    getDailyEndgameChargeKey("raid", nowSeconds),
    getDailyEndgameChargeKey("dungeon", nowSeconds),
    getDailyShowdownChargeKey(nowSeconds),
  ];
  await c.env.DB.prepare(
    "DELETE FROM player_cooldowns WHERE user_id = ? AND activity IN (?, ?, ?)",
  ).bind(session.user_id, ...keys).run();
  return c.json({ success: true });
});

// Account ID 1 only: set the elapsed exploration claim timer (0–24 hours).
app.post("/api/game/explore/set-max-timer", async (c) => {
  const sessionId = getCookie(c, SESSION_COOKIE, "host");
  if (!sessionId) return c.json({ authenticated: false }, 401);
  const session = await c.env.DB
    .prepare("SELECT user_id FROM sessions WHERE id = ? AND expires_at > ? LIMIT 1")
    .bind(sessionId, new Date().toISOString())
    .first<{ user_id: number }>();
  if (!session) return c.json({ authenticated: false }, 401);
  if (Number(session.user_id) !== 1) return c.json({ error: "Forbidden" }, 403);

  const body = await c.req.json().catch(() => null) as { elapsedSeconds?: unknown } | null;
  const elapsedSeconds = body?.elapsedSeconds;
  if (typeof elapsedSeconds !== "number" || !Number.isInteger(elapsedSeconds) ||
      elapsedSeconds < 0 || elapsedSeconds > EXPLORE_MAX_SECONDS) {
    return c.json({ error: "Timer must be between 0 and 24 hours." }, 400);
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  const timestamp = nowSeconds - elapsedSeconds;
  await c.env.DB.prepare(
    `INSERT INTO player_cooldowns (user_id, activity, timestamp)
     VALUES (?, 'explore', ?)
     ON CONFLICT(user_id, activity) DO UPDATE SET timestamp = excluded.timestamp`
  ).bind(session.user_id, timestamp).run();
  return c.json({ success: true, elapsedSeconds });
});

app.post("/api/game/explore/claim", async (c) => {
  const sessionId = getCookie(c, SESSION_COOKIE, "host");
  if (!sessionId) return c.json({ authenticated: false }, 401);

  const session = await c.env.DB
    .prepare(`SELECT user_id FROM sessions WHERE id = ? LIMIT 1`)
    .bind(sessionId)
    .first<{ user_id: number }>();

  if (!session) return c.json({ authenticated: false }, 401);

  const nowSeconds = Math.floor(Date.now() / 1000);
  const profile = await c.env.DB
    .prepare(`SELECT exp, zone FROM player_profiles WHERE user_id = ? LIMIT 1`)
    .bind(session.user_id)
    .first<{ exp: number; zone: string }>();

  if (!profile) return c.json({ error: "Player profile not found." }, 404);

  const cooldown = await c.env.DB
    .prepare(
      `SELECT timestamp FROM player_cooldowns
       WHERE user_id = ? AND activity = 'explore' LIMIT 1`,
    )
    .bind(session.user_id)
    .first<{ timestamp: number }>();

  if (!cooldown) {
    await c.env.DB.prepare(
      `INSERT INTO player_cooldowns (user_id, activity, timestamp)
       VALUES (?, 'explore', ?) ON CONFLICT(user_id, activity) DO NOTHING`,
    ).bind(session.user_id, nowSeconds).run();
    return c.json({ error: "No exploration rewards are ready yet." }, 409);
  }

  const lastClaim = Number(cooldown.timestamp);
  if (!Number.isFinite(lastClaim) || lastClaim < 0 || lastClaim > nowSeconds) {
    await c.env.DB.prepare(
      `UPDATE player_cooldowns SET timestamp = ?
       WHERE user_id = ? AND activity = 'explore'`,
    ).bind(nowSeconds, session.user_id).run();
    return c.json({ error: "Exploration timer was reset. Try again after exploring." }, 409);
  }

  const elapsedSeconds = Math.min(
    EXPLORE_MAX_SECONDS,
    Math.max(0, nowSeconds - lastClaim),
  );

  if (elapsedSeconds < 300) {
    return c.json({ error: "No exploration rewards are ready yet." }, 409);
  }

  const claim = await c.env.DB.prepare(
    `UPDATE player_cooldowns SET timestamp = ?
     WHERE user_id = ? AND activity = 'explore' AND timestamp = ?`,
  ).bind(nowSeconds, session.user_id, lastClaim).run();

  if (claim.meta.changes !== 1) {
    return c.json({ error: "Exploration rewards were already claimed." }, 409);
  }

  /*
   * Use the same XP-derived level that the profile and activities UI use.
   * player_profiles.level can be stale and must not gate Exploration rewards.
   */
  const { getLevelProgress } =
    await import("./game/level");

  const levelProgress =
    getLevelProgress(
      Number(profile.exp) || 0,
    );

  const level =
    levelProgress.level;

  const scaleReward = (maximum: number): number =>
    Math.min(maximum, Math.floor(maximum * elapsedSeconds / EXPLORE_MAX_SECONDS));

  const glimmer = scaleReward(250000);
  const enhancementCores = scaleReward(1000);
  const enhancementPrisms = level >= 15 ? scaleReward(750) : 0;
  const ascendantShards = level >= 25 ? scaleReward(500) : 0;
  const ascendantAlloys = level >= 35 ? scaleReward(500) : 0;
  const xp = scaleReward(150000);


  const rewards: Record<string, number> = {};
  if (glimmer > 0) rewards.Glimmer = glimmer;
  if (enhancementCores > 0) rewards["Enhancement Core"] = enhancementCores;
  if (enhancementPrisms > 0) rewards["Enhancement Prism"] = enhancementPrisms;
  if (ascendantShards > 0) rewards["Ascendant Shard"] = ascendantShards;
  if (ascendantAlloys > 0) rewards["Ascendant Alloy"] = ascendantAlloys;

  const statsRow = await c.env.DB.prepare(
    `SELECT stats FROM player_stats WHERE user_id = ? LIMIT 1`,
  ).bind(session.user_id).first<{ stats: string }>();

  let exoticChance = 0;
  let legendaryChance = 0;
  if (statsRow?.stats) {
    try {
      const parsed = JSON.parse(statsRow.stats) as {
        weapons?: { exotic_chance?: number; legendary_chance?: number };
      };
      exoticChance = Math.max(0, Number(parsed.weapons?.exotic_chance ?? 0) || 0);
      legendaryChance = Math.max(0, Number(parsed.weapons?.legendary_chance ?? 0) || 0);
    } catch {
      exoticChance = 0;
      legendaryChance = 0;
    }
  }

  // Each completed 8-hour interval guarantees one weapon; the remainder
  // uses a fourth-power chance for one more. Maximum: three weapons at 24 hours.
  const weaponIntervalSeconds = 8 * 60 * 60;
  const guaranteedWeapons = Math.floor(elapsedSeconds / weaponIntervalSeconds);
  const fractionalProgress = (elapsedSeconds % weaponIntervalSeconds) / weaponIntervalSeconds;
  const fractionalChance = Math.pow(fractionalProgress, 4);
  const requestedWeaponCount = Math.min(3, guaranteedWeapons + (Math.random() < fractionalChance ? 1 : 0));
  const adeptChance = 0.10; // Same successful-drop Adept chance as Showdown.

  // Destination sources in D1 are lowercase. Explicitly normalize the lookup.
  const destinationSource = profile.zone.trim().toLowerCase();
  const weaponCatalog = await c.env.DB.prepare(
    `SELECT name, rarity FROM weapons WHERE lower(trim(source)) = ? ORDER BY name`,
  ).bind(destinationSource).all<{ name: string; rarity: string | null }>();

  const ownedWeapons = await c.env.DB.prepare(
    `SELECT weapon_name FROM player_weapons WHERE user_id = ?`,
  ).bind(session.user_id).all<{ weapon_name: string }>();

  const ownedNames = new Set((ownedWeapons.results ?? []).map(w => w.weapon_name.trim().toLowerCase()));
  const baseName = (name: string) => name.replace(/\s*\(Adept\)\s*$/i, "").trim();
  const catalog = new Map<string, { name: string; rarity: string | null }>();
  for (const weapon of weaponCatalog.results ?? []) {
    const name = baseName(weapon.name);
    if (!name) continue;
    const key = name.toLowerCase();
    if (!catalog.has(key)) catalog.set(key, { name, rarity: weapon.rarity });
  }

  type ExplorationWeapon = { name: string; rarity: string | null; adept: boolean };
  const droppedWeapons: ExplorationWeapon[] = [];
  const usedBases = new Set<string>();
  for (let i = 0; i < requestedWeaponCount; i += 1) {
    const eligible = [...catalog.values()].filter(weapon => {
      const key = weapon.name.toLowerCase();
      return !usedBases.has(key) &&
        (!ownedNames.has(key) || !ownedNames.has(`${key} (adept)`));
    });
    if (!eligible.length) break;

    // Keep the existing Exotic/Legendary bonuses as selection weights,
    // without letting zero stats defeat a guaranteed weapon reward.
    const exotics = eligible.filter(w => w.rarity?.toLowerCase() === "exotic");
    const legendaries = eligible.filter(w => w.rarity?.toLowerCase() === "legendary");
    let pool = eligible;
    if (exotics.length && legendaries.length && exoticChance + legendaryChance > 0) {
      pool = Math.random() < exoticChance / (exoticChance + legendaryChance) ? exotics : legendaries;
    } else if (legendaries.length) {
      pool = legendaries;
    } else if (exotics.length) {
      pool = exotics;
    }

    const chosen = pool[Math.floor(Math.random() * pool.length)];
    const key = chosen.name.toLowerCase();
    const normalAvailable = !ownedNames.has(key);
    const adeptAvailable = !ownedNames.has(`${key} (adept)`);
    const adept = adeptAvailable && (Math.random() < adeptChance || !normalAvailable);
    const name = adept ? `${chosen.name} (Adept)` : chosen.name;
    droppedWeapons.push({ name, rarity: chosen.rarity, adept });
    ownedNames.add(name.toLowerCase());
    usedBases.add(key);
  }

  const writes: D1PreparedStatement[] = [];
  const addCurrency = (name: string, amount: number) => {
    if (amount <= 0) return;
    writes.push(c.env.DB.prepare(
      `INSERT INTO player_currencies (user_id, currency_name, amount) VALUES (?, ?, ?)
       ON CONFLICT(user_id, currency_name) DO UPDATE SET amount = player_currencies.amount + excluded.amount`,
    ).bind(session.user_id, name, amount));
  };
  const addUpgrade = (name: string, amount: number) => {
    if (amount <= 0) return;
    writes.push(c.env.DB.prepare(
      `INSERT INTO player_upgrade_materials (user_id, material_name, amount) VALUES (?, ?, ?)
       ON CONFLICT(user_id, material_name) DO UPDATE SET amount = player_upgrade_materials.amount + excluded.amount`,
    ).bind(session.user_id, name, amount));
  };

  addCurrency("Glimmer", glimmer);
  addUpgrade("Enhancement Core", enhancementCores);
  addUpgrade("Enhancement Prism", enhancementPrisms);
  addUpgrade("Ascendant Shard", ascendantShards);
  addUpgrade("Ascendant Alloy", ascendantAlloys);


  if (xp > 0) {
    writes.push(c.env.DB.prepare(
      `UPDATE player_profiles SET exp = exp + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?`,
    ).bind(xp, session.user_id));
  }

  for (const weapon of droppedWeapons) {
    writes.push(c.env.DB.prepare(
      `INSERT INTO player_weapons (user_id, weapon_name, masterwork) VALUES (?, ?, 0)
       ON CONFLICT(user_id, weapon_name) DO NOTHING`,
    ).bind(session.user_id, weapon.name));
  }

  for (const weapon of droppedWeapons) {
    writes.push(c.env.DB.prepare(
      `INSERT INTO global_activity_feed (user_id, activity_name, activity_type, result, weapon_name, weapon_adept)
       VALUES (?, ?, 'exploration', 'DROP', ?, ?)`,
    ).bind(session.user_id, `Exploration: ${profile.zone}`, weapon.name, weapon.adept ? 1 : 0));
  }

  if (writes.length > 0) await c.env.DB.batch(writes);

  return c.json({
    success: true,
    destination: profile.zone,
    elapsedSeconds,
    percentage: Math.min(100, elapsedSeconds / EXPLORE_MAX_SECONDS * 100),
    level,
    unlocks: {
      enhancementPrism: level >= 15,
      ascendantShard: level >= 25,
      ascendantAlloy: level >= 35,
    },
    xp,
    rewards,
    weapons: droppedWeapons,
    weapon: {
      dropped: droppedWeapons.length > 0,
      name: droppedWeapons[0]?.name ?? null,
      rarity: droppedWeapons[0]?.rarity ?? null,
      adept: droppedWeapons[0]?.adept ?? false,
    },
  });
});

app.get("/api/game/stats", async (c) => {
  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host"
  );

  if (!sessionId) {
    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  const session = await c.env.DB
    .prepare(
      `SELECT
        user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{
      user_id: number;
    }>();

  if (!session) {
    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  const stats = await c.env.DB
    .prepare(
      `SELECT
        stats
       FROM player_stats
       WHERE user_id = ?
       LIMIT 1`
    )
    .bind(session.user_id)
    .first<{
      stats: string;
    }>();

  if (!stats) {
    return c.json({
      authenticated: true,
      stats: {},
    });
  }

  let parsedStats: Record<string, unknown>;

  try {
    parsedStats = JSON.parse(stats.stats);
  } catch {
    parsedStats = {};
  }

  return c.json({
    authenticated: true,
    stats: parsedStats,
  });
});

app.post("/api/game/stats", async (c) => {
  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host"
  );

  if (!sessionId) {
    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  const session = await c.env.DB
    .prepare(
      `SELECT
        user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{
      user_id: number;
    }>();

  if (!session) {
    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  let body: {
    stats?: Record<string, unknown>;
  };

  try {
    body = await c.req.json();
  } catch {
    return c.json(
      {
        error: "Invalid JSON body",
      },
      400
    );
  }

  if (!body.stats || typeof body.stats !== "object") {
    return c.json(
      {
        error: "Invalid stats data",
      },
      400
    );
  }

  const statsJson = JSON.stringify(body.stats);

  await c.env.DB
    .prepare(
      `INSERT INTO player_stats
        (
          user_id,
          stats
        )
       VALUES (?, ?)
       ON CONFLICT(user_id)
       DO UPDATE SET
         stats = excluded.stats,
         updated_at = CURRENT_TIMESTAMP`
    )
    .bind(
      session.user_id,
      statsJson
    )
    .run();

  return c.json({
    success: true,
  });
});

app.get("/api/game/cooldowns", async (c) => {
  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host"
  );

  if (!sessionId) {
    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  const session = await c.env.DB
    .prepare(
      `SELECT
        user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{
      user_id: number;
    }>();

  if (!session) {
    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  const rows = await c.env.DB
    .prepare(
      `SELECT
        activity,
        timestamp
       FROM player_cooldowns
       WHERE user_id = ?`
    )
    .bind(session.user_id)
    .all<{
      activity: string;
      timestamp: number;
    }>();

  const cooldowns: Record<string, number> = {};

  for (const row of rows.results) {
    cooldowns[row.activity] = row.timestamp;
  }

  return c.json({
    authenticated: true,
    cooldowns,
  });
});

app.post("/api/game/cooldowns", async (c) => {
  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host"
  );

  if (!sessionId) {
    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  const session = await c.env.DB
    .prepare(
      `SELECT
        user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{
      user_id: number;
    }>();

  if (!session) {
    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  let body: {
    activity?: string;
    timestamp?: number;
  };

  try {
    body = await c.req.json();
  } catch {
    return c.json(
      {
        error: "Invalid JSON body",
      },
      400
    );
  }

  if (
    typeof body.activity !== "string" ||
    body.activity.trim() === ""
  ) {
    return c.json(
      {
        error: "Invalid activity",
      },
      400
    );
  }

  if (
    (
      body.activity.startsWith("__endgame_") ||
      body.activity.startsWith("__vanguard_") ||
      body.activity.startsWith("__infiltration") ||
      body.activity.startsWith("__showdown_") ||
      body.activity.startsWith("__crawl")
    )
  ) {
    return c.json(
      {
        error:
          "That cooldown is managed by the game server.",
      },
      403
    );
  }

  if (
    typeof body.timestamp !== "number" ||
    !Number.isFinite(body.timestamp)
  ) {
    return c.json(
      {
        error: "Invalid timestamp",
      },
      400
    );
  }

  await c.env.DB
    .prepare(
      `INSERT INTO player_cooldowns
        (
          user_id,
          activity,
          timestamp
        )
       VALUES (?, ?, ?)
       ON CONFLICT(user_id, activity)
       DO UPDATE SET
         timestamp = excluded.timestamp`
    )
    .bind(
      session.user_id,
      body.activity,
      body.timestamp
    )
    .run();

  return c.json({
    success: true,
  });
});

app.get("/api/game/currencies", async (c) => {
  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host"
  );

  if (!sessionId) {
    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  const session = await c.env.DB
    .prepare(
      `SELECT
        user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{
      user_id: number;
    }>();

  if (!session) {
    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  const rows = await c.env.DB
    .prepare(
      `SELECT
        currency_name,
        amount
       FROM player_currencies
       WHERE user_id = ?`
    )
    .bind(session.user_id)
    .all<{
      currency_name: string;
      amount: number;
    }>();

  const currencies: Record<string, number> = {};

  for (const row of rows.results) {
    currencies[row.currency_name] = row.amount;
  }

  return c.json({
    authenticated: true,
    currencies,
  });
});

app.post("/api/game/currencies", async (c) => {
  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host"
  );

  if (!sessionId) {
    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  const session = await c.env.DB
    .prepare(
      `SELECT
        user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{
      user_id: number;
    }>();

  if (!session) {
    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  let body: {
    currency_name?: string;
    amount?: number;
  };

  try {
    body = await c.req.json();
  } catch {
    return c.json(
      {
        error: "Invalid JSON body",
      },
      400
    );
  }

  if (
    typeof body.currency_name !== "string" ||
    body.currency_name.trim() === ""
  ) {
    return c.json(
      {
        error: "Invalid currency name",
      },
      400
    );
  }

  if (
    typeof body.amount !== "number" ||
    !Number.isInteger(body.amount)
  ) {
    return c.json(
      {
        error: "Invalid amount",
      },
      400
    );
  }

  await c.env.DB
    .prepare(
      `INSERT INTO player_currencies
        (
          user_id,
          currency_name,
          amount
        )
       VALUES (?, ?, ?)
       ON CONFLICT(user_id, currency_name)
       DO UPDATE SET
         amount = excluded.amount`
    )
    .bind(
      session.user_id,
      body.currency_name,
      body.amount
    )
    .run();

  return c.json({
    success: true,
  });
});

app.get("/api/game/upgrade-materials", async (c) => {
  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host"
  );

  if (!sessionId) {
    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  const session = await c.env.DB
    .prepare(
      `SELECT
        user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{
      user_id: number;
    }>();

  if (!session) {
    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  const rows = await c.env.DB
    .prepare(
      `SELECT
        material_name,
        amount
       FROM player_upgrade_materials
       WHERE user_id = ?`
    )
    .bind(session.user_id)
    .all<{
      material_name: string;
      amount: number;
    }>();

  const materials: Record<string, number> = {};

  for (const row of rows.results) {
    materials[row.material_name] = row.amount;
  }

  return c.json({
    authenticated: true,
    materials,
  });
});

app.post("/api/game/upgrade-materials", async (c) => {
  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host"
  );

  if (!sessionId) {
    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  const session = await c.env.DB
    .prepare(
      `SELECT
        user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{
      user_id: number;
    }>();

  if (!session) {
    return c.json(
      {
        authenticated: false,
      },
      401
    );
  }

  let body: {
    material_name?: string;
    amount?: number;
  };

  try {
    body = await c.req.json();
  } catch {
    return c.json(
      {
        error: "Invalid JSON body",
      },
      400
    );
  }

  if (
    typeof body.material_name !== "string" ||
    body.material_name.trim() === ""
  ) {
    return c.json(
      {
        error: "Invalid material name",
      },
      400
    );
  }

  if (
    typeof body.amount !== "number" ||
    !Number.isInteger(body.amount)
  ) {
    return c.json(
      {
        error: "Invalid amount",
      },
      400
    );
  }

  await c.env.DB
    .prepare(
      `INSERT INTO player_upgrade_materials
        (
          user_id,
          material_name,
          amount
        )
       VALUES (?, ?, ?)
       ON CONFLICT(user_id, material_name)
       DO UPDATE SET
         amount = excluded.amount`
    )
    .bind(
      session.user_id,
      body.material_name,
      body.amount
    )
    .run();

  return c.json({
    success: true,
  });
});

app.get("/api/game/fish", async (c) => {
  const sessionId = getCookie(c, SESSION_COOKIE, "host");

  if (!sessionId) {
    return c.json({ authenticated: false }, 401);
  }

  const session = await c.env.DB
    .prepare(
      `SELECT user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{ user_id: number }>();

  if (!session) {
    return c.json({ authenticated: false }, 401);
  }

  const rows = await c.env.DB
    .prepare(
      `SELECT fish_name, amount
       FROM player_fish
       WHERE user_id = ?`
    )
    .bind(session.user_id)
    .all<{
      fish_name: string;
      amount: number;
    }>();

  const fish: Record<string, number> = {};

  for (const row of rows.results) {
    fish[row.fish_name] = row.amount;
  }

  return c.json({
    authenticated: true,
    fish,
  });
});

app.post("/api/game/fish", async (c) => {
  const sessionId = getCookie(c, SESSION_COOKIE, "host");

  if (!sessionId) {
    return c.json({ authenticated: false }, 401);
  }

  const session = await c.env.DB
    .prepare(
      `SELECT user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{ user_id: number }>();

  if (!session) {
    return c.json({ authenticated: false }, 401);
  }

  let body: {
    fish_name?: string;
    amount?: number;
  };

  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  if (
    typeof body.fish_name !== "string" ||
    body.fish_name.trim() === ""
  ) {
    return c.json({ error: "Invalid fish name" }, 400);
  }

  if (
    typeof body.amount !== "number" ||
    !Number.isInteger(body.amount)
  ) {
    return c.json({ error: "Invalid amount" }, 400);
  }

  await c.env.DB
    .prepare(
      `INSERT INTO player_fish
        (
          user_id,
          fish_name,
          amount
        )
       VALUES (?, ?, ?)
       ON CONFLICT(user_id, fish_name)
       DO UPDATE SET
         amount = excluded.amount`
    )
    .bind(
      session.user_id,
      body.fish_name,
      body.amount
    )
    .run();

  return c.json({
    success: true,
  });
});

app.post("/api/game/fish", async (c) => {
  const sessionId = getCookie(c, SESSION_COOKIE, "host");

  if (!sessionId) {
    return c.json({ authenticated: false }, 401);
  }

  const session = await c.env.DB
    .prepare(
      `SELECT user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{ user_id: number }>();

  if (!session) {
    return c.json({ authenticated: false }, 401);
  }

  let body: {
    fish_name?: string;
    amount?: number;
  };

  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  if (
    typeof body.fish_name !== "string" ||
    body.fish_name.trim() === ""
  ) {
    return c.json({ error: "Invalid fish name" }, 400);
  }

  if (
    typeof body.amount !== "number" ||
    !Number.isInteger(body.amount)
  ) {
    return c.json({ error: "Invalid amount" }, 400);
  }

  await c.env.DB
    .prepare(
      `INSERT INTO player_fish
        (
          user_id,
          fish_name,
          amount
        )
       VALUES (?, ?, ?)
       ON CONFLICT(user_id, fish_name)
       DO UPDATE SET
         amount = excluded.amount`
    )
    .bind(
      session.user_id,
      body.fish_name,
      body.amount
    )
    .run();

  return c.json({
    success: true,
  });
});

app.get("/api/game/weapons", async (c) => {
  const sessionId = getCookie(c, SESSION_COOKIE, "host");

  if (!sessionId) {
    return c.json({ authenticated: false }, 401);
  }

  const session = await c.env.DB
    .prepare(
      `SELECT user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{ user_id: number }>();

  if (!session) {
    return c.json({ authenticated: false }, 401);
  }

  const rows = await c.env.DB
    .prepare(
      `SELECT weapon_name, masterwork
       FROM player_weapons
       WHERE user_id = ?`
    )
    .bind(session.user_id)
    .all<{
      weapon_name: string;
      masterwork: number;
    }>();

  const weapons: Record<string, { mw: number }> = {};

  for (const row of rows.results) {
    weapons[row.weapon_name] = {
      mw: row.masterwork,
    };
  }

  return c.json({
    authenticated: true,
    weapons,
  });
});

app.post("/api/game/weapons", async (c) => {
  const sessionId = getCookie(c, SESSION_COOKIE, "host");

  if (!sessionId) {
    return c.json({ authenticated: false }, 401);
  }

  const session = await c.env.DB
    .prepare(
      `SELECT user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{ user_id: number }>();

  if (!session) {
    return c.json({ authenticated: false }, 401);
  }

  let body: {
    weapon_name?: string;
    masterwork?: number;
  };

  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  if (
    typeof body.weapon_name !== "string" ||
    body.weapon_name.trim() === ""
  ) {
    return c.json({ error: "Invalid weapon name" }, 400);
  }

  if (
    typeof body.masterwork !== "number" ||
    !Number.isInteger(body.masterwork)
  ) {
    return c.json({ error: "Invalid masterwork value" }, 400);
  }

  await c.env.DB
    .prepare(
      `INSERT INTO player_weapons
        (
          user_id,
          weapon_name,
          masterwork
        )
       VALUES (?, ?, ?)
       ON CONFLICT(user_id, weapon_name)
       DO UPDATE SET
         masterwork = excluded.masterwork`
    )
    .bind(
      session.user_id,
      body.weapon_name,
      body.masterwork
    )
    .run();

  return c.json({
    success: true,
  });
});

app.get("/api/game/artifacts", async (c) => {
  const sessionId = getCookie(c, SESSION_COOKIE, "host");

  if (!sessionId) {
    return c.json({ authenticated: false }, 401);
  }

  const session = await c.env.DB
    .prepare(
      `SELECT user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{ user_id: number }>();

  if (!session) {
    return c.json({ authenticated: false }, 401);
  }

  const rows = await c.env.DB
    .prepare(
      `SELECT artifact_name, level
       FROM player_artifacts
       WHERE user_id = ?`
    )
    .bind(session.user_id)
    .all<{
      artifact_name: string;
      level: number;
    }>();

  const artifacts: Record<string, number> = {};

  for (const row of rows.results) {
    artifacts[row.artifact_name] = row.level;
  }

  return c.json({
    authenticated: true,
    artifacts,
  });
});

app.post("/api/game/artifacts", async (c) => {
  const sessionId = getCookie(c, SESSION_COOKIE, "host");

  if (!sessionId) {
    return c.json({ authenticated: false }, 401);
  }

  const session = await c.env.DB
    .prepare(
      `SELECT user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{ user_id: number }>();

  if (!session) {
    return c.json({ authenticated: false }, 401);
  }

  let body: {
    artifact_name?: string;
    level?: number;
  };

  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  if (
    typeof body.artifact_name !== "string" ||
    body.artifact_name.trim() === ""
  ) {
    return c.json({ error: "Invalid artifact name" }, 400);
  }

  if (
    typeof body.level !== "number" ||
    !Number.isInteger(body.level)
  ) {
    return c.json({ error: "Invalid artifact level" }, 400);
  }

  await c.env.DB
    .prepare(
      `INSERT INTO player_artifacts
        (
          user_id,
          artifact_name,
          level
        )
       VALUES (?, ?, ?)
       ON CONFLICT(user_id, artifact_name)
       DO UPDATE SET
         level = excluded.level`
    )
    .bind(
      session.user_id,
      body.artifact_name,
      body.level
    )
    .run();

  return c.json({
    success: true,
  });
});

app.get("/api/game/armor", async (c) => {
  const sessionId = getCookie(c, SESSION_COOKIE, "host");

  if (!sessionId) {
    return c.json({ authenticated: false }, 401);
  }

  const session = await c.env.DB
    .prepare(
      `SELECT user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{ user_id: number }>();

  if (!session) {
    return c.json({ authenticated: false }, 401);
  }

  const armor = await c.env.DB
    .prepare(
      `SELECT helmet, arms, chest, legs
       FROM player_armor
       WHERE user_id = ?
       LIMIT 1`
    )
    .bind(session.user_id)
    .first<{
      helmet: string;
      arms: string;
      chest: string;
      legs: string;
    }>();

  if (!armor) {
    return c.json({
      authenticated: true,
      armor: {
        helmet: "placeholder",
        arms: "placeholder",
        chest: "placeholder",
        legs: "placeholder",
      },
    });
  }

  return c.json({
    authenticated: true,
    armor,
  });
});

app.post("/api/game/armor", async (c) => {
  const sessionId = getCookie(c, SESSION_COOKIE, "host");

  if (!sessionId) {
    return c.json({ authenticated: false }, 401);
  }

  const session = await c.env.DB
    .prepare(
      `SELECT user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`
    )
    .bind(sessionId)
    .first<{ user_id: number }>();

  if (!session) {
    return c.json({ authenticated: false }, 401);
  }

  let body: {
    helmet?: string;
    arms?: string;
    chest?: string;
    legs?: string;
  };

  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  if (
    typeof body.helmet !== "string" ||
    typeof body.arms !== "string" ||
    typeof body.chest !== "string" ||
    typeof body.legs !== "string"
  ) {
    return c.json({ error: "Invalid armor data" }, 400);
  }

  await c.env.DB
    .prepare(
      `INSERT INTO player_armor
        (
          user_id,
          helmet,
          arms,
          chest,
          legs
        )
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id)
       DO UPDATE SET
         helmet = excluded.helmet,
         arms = excluded.arms,
         chest = excluded.chest,
         legs = excluded.legs,
         updated_at = CURRENT_TIMESTAMP`
    )
    .bind(
      session.user_id,
      body.helmet,
      body.arms,
      body.chest,
      body.legs
    )
    .run();

  return c.json({
    success: true,
  });
});

app.get("/api/game/weapons/catalog", async (c) => {
  const rows = await c.env.DB
    .prepare(
      `SELECT
         name,
         emoji_id,
         rarity,
         source,
         activity_type
       FROM weapons
       ORDER BY name`
    )
    .all<{
      name: string;
      emoji_id: string | null;
      rarity: string | null;
      source: string | null;
      activity_type: string | null;
    }>();

  return c.json({
    weapons: rows.results,
  });
});

/* =========================================================
   GAME - ACTIVITY ROTATIONS
========================================================= */

type ActivityEntry = {
  id: string;
  name: string;
  type: string;
  destination?: string;
  weapon_source?: string;
  reward_table?: string;
  unique_material?: string;
  encounters?: readonly string[];
};

type ActivityLike = {
  readonly name: string;
  readonly type: string;
  readonly destination?: string;
  readonly weapon_source?: string;
  readonly reward_table?: string;
  readonly unique_material?: string;
  readonly encounters?: readonly string[];
};

const EXPLORE_MAX_SECONDS = 60 * 60 * 24;
const VANGUARD_ROTATION_SECONDS = 60;
const DAILY_ROTATION_SECONDS = 60 * 60 * 24;
const SPECIAL_ACTIVITY_ROTATION_SECONDS = 60 * 5;

/*
 * Authoritative regular-activity cooldown policy.
 *
 * Keep these values here so both activity execution and
 * /api/game/activities expose the exact same cooldowns.
 */
const VANGUARD_COOLDOWNS = {
  solo_ops: 15,
  fireteam_ops: 25,
  arena_ops: 240,
} as const;

const INFILTRATION_COOLDOWN_SECONDS = 20;
const SHOWDOWN_COOLDOWN_SECONDS = 30;
const CRAWL_COOLDOWN_SECONDS = 90;

const ENDGAME_DUNGEON_COOLDOWN_SECONDS = 45;
const ENDGAME_RAID_COOLDOWN_SECONDS = 90;
const ENDGAME_DAILY_MAX_CHARGES = 3;
const DAILY_CHARGE_REGEN_SECONDS = 60;
// Beta encodes recharge anchor (seconds) * 10 + used charges in the existing
// timestamp column; counter-only legacy rows (0..3) remain compatible.
function dailyChargeState(raw: number, now: number, max: number, beta: boolean) {
  const stored = Math.max(0, Math.trunc(Number(raw) || 0));
  if (!beta) {
    const used = Math.min(max, stored);
    return { used, remaining: max - used, nextChargeAt: 0, encoded: used };
  }
  const encoded = stored >= 10000000000;
  const count = Math.min(max, encoded ? stored % 10 : stored);
  const anchor = encoded ? Math.floor(stored / 10) : now;
  const restored = Math.min(count, Math.max(0, Math.floor((now - anchor) / DAILY_CHARGE_REGEN_SECONDS)));
  const used = count - restored;
  const nextAnchor = used ? anchor + restored * DAILY_CHARGE_REGEN_SECONDS : now;
  return { used, remaining: max - used, nextChargeAt: used ? nextAnchor + DAILY_CHARGE_REGEN_SECONDS : 0, encoded: used ? nextAnchor * 10 + used : 0 };
}
function spendDailyCharge(raw: number, now: number, max: number, beta: boolean) {
  if (!beta) return Math.min(max, Math.max(0, Math.trunc(raw || 0)) + 1);
  const state = dailyChargeState(raw, now, max, true);
  const anchor = state.used ? Math.floor(state.encoded / 10) : now;
  return anchor * 10 + Math.min(max, state.used + 1);
}

const ENDGAME_DUNGEON_COOLDOWN_KEY =
  "__endgame_dungeon";
const ENDGAME_RAID_COOLDOWN_KEY =
  "__endgame_raid";

const VANGUARD_STRIKE_COOLDOWN_KEY = "__vanguard_strike";
const VANGUARD_NIGHTFALL_COOLDOWN_KEY = "__vanguard_nightfall";
const VANGUARD_GM_COOLDOWN_KEY = "__vanguard_gm";

const INFILTRATION_COOLDOWN_KEY = "__infiltration";

const SHOWDOWN_COOLDOWN_KEY = "__showdown_regular";

const CRAWL_COOLDOWN_KEY = "__crawl";

function getDailyEndgameChargeKey(
  type: "raid" | "dungeon",
  nowSeconds: number,
): string {
  const rotationNumber = Math.floor(
    nowSeconds / DAILY_ROTATION_SECONDS,
  );

  return `__endgame_daily_${type}_${rotationNumber}`;
}

function getDailyShowdownChargeKey(
  nowSeconds: number,
): string {
  const rotationNumber = Math.floor(
    nowSeconds / DAILY_ROTATION_SECONDS,
  );

  return `__showdown_daily_${rotationNumber}`;
}

function getDiscordAvatarUrl(
  discordId: string,
  avatar: string | null,
): string {
  if (avatar) {
    return `https://cdn.discordapp.com/avatars/${discordId}/${avatar}.webp?size=64`;
  }

  try {
    const defaultIndex = Number(
      (BigInt(discordId) >> 22n) % 6n,
    );

    return `https://cdn.discordapp.com/embed/avatars/${defaultIndex}.png`;
  } catch {
    return "https://cdn.discordapp.com/embed/avatars/0.png";
  }
}

function makeActivityEntry(
  id: string,
  activity: ActivityLike,
): ActivityEntry {
  return {
    id,
    name: activity.name,
    type: activity.type,
    ...(activity.destination
      ? { destination: activity.destination }
      : {}),
    ...(activity.weapon_source
      ? { weapon_source: activity.weapon_source }
      : {}),
    ...(activity.reward_table
      ? { reward_table: activity.reward_table }
      : {}),
    ...(activity.unique_material
      ? { unique_material: activity.unique_material }
      : {}),
    ...(activity.encounters
      ? { encounters: activity.encounters }
      : {}),
  };
}

function getRotatingActivity(
  pool: Readonly<Record<string, ActivityLike>>,
  intervalSeconds: number,
  nowSeconds: number,
): ActivityEntry | null {
  const entries = Object.entries(pool);

  if (entries.length === 0) {
    return null;
  }

  const rotationNumber = Math.floor(
    nowSeconds / intervalSeconds,
  );

  const index =
    rotationNumber % entries.length;

  const [id, activity] = entries[index];

  return makeActivityEntry(
    id,
    activity,
  );
}

async function ensurePinnacleTables(db: D1Database) {
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS pinnacle_clears_reset1 (user_id INTEGER NOT NULL, day INTEGER NOT NULL, kind TEXT NOT NULL, activity_id TEXT NOT NULL, PRIMARY KEY(user_id,day,kind,activity_id))"),
    db.prepare("CREATE TABLE IF NOT EXISTS pinnacle_claims_reset1 (user_id INTEGER NOT NULL, day INTEGER NOT NULL, kind TEXT NOT NULL, token TEXT NOT NULL, PRIMARY KEY(user_id,day,kind))")
  ]);
}
async function getPinnacleProgress(db: D1Database, userId: number, day: number) {
  await ensurePinnacleTables(db);
  const rows = await db.prepare("SELECT p.day,p.kind,p.activity_id, CASE WHEN c.token IS NULL THEN 0 ELSE 1 END AS claimed FROM pinnacle_clears_reset1 p LEFT JOIN pinnacle_claims_reset1 c ON c.user_id=p.user_id AND c.day=p.day AND c.kind=p.kind WHERE p.user_id=? AND (p.day=? OR c.token IS NULL) ORDER BY p.day DESC,p.activity_id").bind(userId,day).all<{day:number;kind:string;activity_id:string;claimed:number}>();
  const groups = new Map<string,{day:number;kind:string;completed:string[];claimed:boolean}>();
  for (const row of rows.results ?? []) {
    const key = row.day + ":" + row.kind;
    if (!groups.has(key)) groups.set(key,{day:row.day,kind:row.kind,completed:[],claimed:!!row.claimed});
    groups.get(key)!.completed.push(row.activity_id);
  }
  for (const kind of ["raid","dungeon"]) if (!groups.has(day+":"+kind)) groups.set(day+":"+kind,{day,kind,completed:[],claimed:false});
  return [...groups.values()].filter(g=>g.day===day || (g.completed.length>=3 && !g.claimed));
}

function getFeaturedEndgame(pool: Readonly<Record<string, ActivityLike>>, nowSeconds: number): ActivityEntry[] {
  const raidOrder = ["lastwish","garden","deepstone","vog","vowdisciple","kf","root","ce","sedge","udp"];
  const dungeonOrder = ["shathrone","ptoh","proph","grasp","duality","sotw","gotd","warlord","vespers","sundered","eq"];
  const order = ("lastwish" in pool ? raidOrder : dungeonOrder).filter(id => id in pool);
  if (!order.length) return [];
  // First rotation day: 2026-12-13 UTC. Each slot advances independently by one daily position.
  const day = Math.floor(nowSeconds / 86400) - Math.floor(Date.UTC(2026, 11, 13) / 86400000);
  return [0,5].map(offset => {
    const id = order[((day + offset) % order.length + order.length) % order.length];
    return makeActivityEntry(id, pool[id]);
  });
}

function getRotationRemaining(
  intervalSeconds: number,
  nowSeconds: number,
): number {
  const elapsed =
    nowSeconds % intervalSeconds;

  return elapsed === 0
    ? intervalSeconds
    : intervalSeconds - elapsed;
}

function getDestinationActivity(
  pool: Readonly<Record<string, ActivityLike>>,
  destination: string,
  excludedIds: readonly string[] = [],
): ActivityEntry | null {
  for (const [id, activity] of Object.entries(pool)) {
    if (excludedIds.includes(id)) {
      continue;
    }

    if (activity.destination === destination) {
      return makeActivityEntry(
        id,
        activity,
      );
    }
  }

  return null;
}


/* =========================================================
   GAME - ACTIVITIES
========================================================= */

app.get("/api/game/activities", async (c) => {
  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host",
  );

  if (!sessionId) {
    return c.json(
      { authenticated: false },
      401,
    );
  }

  const session = await c.env.DB
    .prepare(
      `SELECT user_id
       FROM sessions
       WHERE id = ?
       LIMIT 1`,
    )
    .bind(sessionId)
    .first<{ user_id: number }>();

  if (!session) {
    return c.json(
      { authenticated: false },
      401,
    );
  }

  const nowSeconds =
    Math.floor(Date.now() / 1000);

  /* =======================================================
     PLAYER DESTINATION
  ======================================================= */

  let profile = await c.env.DB
    .prepare(
      `SELECT zone
       FROM player_profiles
       WHERE user_id = ?
       LIMIT 1`,
    )
    .bind(session.user_id)
    .first<{ zone: string }>();

  if (!profile) {
    await c.env.DB
      .prepare(
        `INSERT INTO player_profiles
          (
            user_id,
            level,
            exp,
            power,
            zone
          )
         VALUES (?, 0, 0, 0, 'Cosmodrome')`,
      )
      .bind(session.user_id)
      .run();

    profile = {
      zone: "Cosmodrome",
    };
  }

  const destination =
    profile.zone;

  /* =======================================================
     EXPLORE / CLAIM TIMER

     The first time this endpoint is loaded, create the
     Explore timestamp once. After that, elapsed time keeps
     accumulating until the future Explore claim endpoint
     resets it.

     Accumulation is capped at 24 hours.
  ======================================================= */

  let exploreCooldown = await c.env.DB
    .prepare(
      `SELECT timestamp
       FROM player_cooldowns
       WHERE user_id = ?
         AND activity = 'explore'
       LIMIT 1`,
    )
    .bind(session.user_id)
    .first<{ timestamp: number }>();

  if (!exploreCooldown) {
    await c.env.DB
      .prepare(
        `INSERT INTO player_cooldowns
          (
            user_id,
            activity,
            timestamp
          )
         VALUES (?, 'explore', ?)
         ON CONFLICT(user_id, activity)
         DO NOTHING`,
      )
      .bind(
        session.user_id,
        nowSeconds,
      )
      .run();

    exploreCooldown = {
      timestamp: nowSeconds,
    };
  }

  let exploreLastClaim =
    Number(exploreCooldown.timestamp);

  if (
    !Number.isFinite(exploreLastClaim) ||
    exploreLastClaim < 0 ||
    exploreLastClaim > nowSeconds
  ) {
    exploreLastClaim =
      nowSeconds;

    await c.env.DB
      .prepare(
        `UPDATE player_cooldowns
         SET timestamp = ?
         WHERE user_id = ?
           AND activity = 'explore'`,
      )
      .bind(
        nowSeconds,
        session.user_id,
      )
      .run();
  }

  const rawExploreElapsed =
    Math.max(
      0,
      nowSeconds - exploreLastClaim,
    );

  const exploreElapsed =
    Math.min(
      rawExploreElapsed,
      EXPLORE_MAX_SECONDS,
    );

  const explorePercentage =
    Math.min(
      100,
      Math.max(
        0,
        (exploreElapsed /
          EXPLORE_MAX_SECONDS) *
          100,
      ),
    );

  /* =======================================================
     SERVER ROTATIONS
  ======================================================= */

  const soloOps = getRotatingActivity(ACTIVITIES.solo_ops, VANGUARD_ROTATION_SECONDS, nowSeconds);
  const fireteamOps = getRotatingActivity(ACTIVITIES.fireteam_ops, VANGUARD_ROTATION_SECONDS, nowSeconds);
  const arenaOps = getRotatingActivity(ACTIVITIES.arena_ops, VANGUARD_ROTATION_SECONDS, nowSeconds);

  const dailyShowdown =
    getRotatingActivity(
      ACTIVITIES.daily.showdowns,
      DAILY_ROTATION_SECONDS,
      nowSeconds,
    );

  const dailyDungeon =
    getRotatingActivity(
      ACTIVITIES.daily.dungeons,
      DAILY_ROTATION_SECONDS,
      nowSeconds,
    );

  const dailyRaid =
    getRotatingActivity(
      ACTIVITIES.daily.raids,
      DAILY_ROTATION_SECONDS,
      nowSeconds,
    );

  const infiltration =
    getRotatingActivity(
      ACTIVITIES.infiltrations,
      SPECIAL_ACTIVITY_ROTATION_SECONDS,
      nowSeconds,
    );

  const showdown =
    getRotatingActivity(
      ACTIVITIES.showdowns,
      SPECIAL_ACTIVITY_ROTATION_SECONDS,
      nowSeconds,
    );

  const crawl =
    getRotatingActivity(
      ACTIVITIES.crawls,
      SPECIAL_ACTIVITY_ROTATION_SECONDS,
      nowSeconds,
    );

  /* =======================================================
     CURRENT DESTINATION DUNGEON / RAID

     Plaguelands naturally returns null for both because no
     regular Dungeon or Raid is assigned to it.
  ======================================================= */

  const destinationDungeon =
    getDestinationActivity(
      ACTIVITIES.dungeons,
      destination,
    );

  const destinationRaid =
    getDestinationActivity(
      ACTIVITIES.raids,
      destination,
    );

  /* =======================================================
     ENDGAME COOLDOWNS / DAILY CHARGES

     Regular Dungeon:
       45 second cooldown

     Regular Raid:
       90 second cooldown

     Daily Dungeon:
       3 charges per daily rotation

     Daily Raid:
       3 charges per daily rotation
  ======================================================= */

  const dailyDungeonChargeKey =
    getDailyEndgameChargeKey(
      "dungeon",
      nowSeconds,
    );

  const dailyRaidChargeKey =
    getDailyEndgameChargeKey(
      "raid",
      nowSeconds,
    );

  const dailyShowdownChargeKey =
    getDailyShowdownChargeKey(
      nowSeconds,
    );

  const endgameCooldownRows =
    await c.env.DB
      .prepare(
        `SELECT
           activity,
           timestamp
         FROM player_cooldowns
         WHERE user_id = ?
           AND activity IN (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        session.user_id,
        ENDGAME_DUNGEON_COOLDOWN_KEY,
        ENDGAME_RAID_COOLDOWN_KEY,
        dailyDungeonChargeKey,
        dailyRaidChargeKey,
        VANGUARD_STRIKE_COOLDOWN_KEY,
        VANGUARD_NIGHTFALL_COOLDOWN_KEY,
        VANGUARD_GM_COOLDOWN_KEY,
        INFILTRATION_COOLDOWN_KEY,
        SHOWDOWN_COOLDOWN_KEY,
        CRAWL_COOLDOWN_KEY,
        dailyShowdownChargeKey,
      )
      .all<{
        activity: string;
        timestamp: number;
      }>();

  const endgameCooldownMap =
    new Map<string, number>();

  for (
    const row of
    endgameCooldownRows.results ?? []
  ) {
    endgameCooldownMap.set(
      row.activity,
      Number(row.timestamp) || 0,
    );
  }

  const dungeonReadyAt =
    endgameCooldownMap.get(
      ENDGAME_DUNGEON_COOLDOWN_KEY,
    ) ?? 0;

  const raidReadyAt =
    endgameCooldownMap.get(
      ENDGAME_RAID_COOLDOWN_KEY,
    ) ?? 0;

  const dailyDungeonChargeState = dailyChargeState(endgameCooldownMap.get(dailyDungeonChargeKey) ?? 0, nowSeconds, ENDGAME_DAILY_MAX_CHARGES, c.env.DISCORDINY_ENV === "beta");
  const dailyRaidChargeState = dailyChargeState(endgameCooldownMap.get(dailyRaidChargeKey) ?? 0, nowSeconds, ENDGAME_DAILY_MAX_CHARGES, c.env.DISCORDINY_ENV === "beta");
  const dailyDungeonUsed = dailyDungeonChargeState.used;
  const dailyRaidUsed = dailyRaidChargeState.used;

  const vanguardStrikeReadyAt = endgameCooldownMap.get(VANGUARD_STRIKE_COOLDOWN_KEY) ?? 0;
  const vanguardNightfallReadyAt = endgameCooldownMap.get(VANGUARD_NIGHTFALL_COOLDOWN_KEY) ?? 0;
  const vanguardGmReadyAt = endgameCooldownMap.get(VANGUARD_GM_COOLDOWN_KEY) ?? 0;
  const infiltrationReadyAt = endgameCooldownMap.get(INFILTRATION_COOLDOWN_KEY) ?? 0;

  const showdownReadyAt =
    endgameCooldownMap.get(
      SHOWDOWN_COOLDOWN_KEY,
    ) ?? 0;

  const crawlReadyAt =
    endgameCooldownMap.get(
      CRAWL_COOLDOWN_KEY,
    ) ?? 0;
  
  const dailyShowdownChargeState = dailyChargeState(endgameCooldownMap.get(dailyShowdownChargeKey) ?? 0, nowSeconds, DAILY_SHOWDOWN_MAX_CHARGES, c.env.DISCORDINY_ENV === "beta");
  const dailyShowdownUsed = dailyShowdownChargeState.used;

  // Persist regenerated charges, rather than only reporting a calculated
  // balance. Also migrate legacy counter-only rows onto a recharge clock.
  // The compare-and-swap predicate prevents overwriting a concurrent spend.
  if (c.env.DISCORDINY_ENV === "beta") {
    const rechargeUpdates: D1PreparedStatement[] = [];
    for (const [key, max] of [
      [dailyDungeonChargeKey, ENDGAME_DAILY_MAX_CHARGES],
      [dailyRaidChargeKey, ENDGAME_DAILY_MAX_CHARGES],
      [dailyShowdownChargeKey, DAILY_SHOWDOWN_MAX_CHARGES],
    ] as const) {
      const raw = endgameCooldownMap.get(key);
      if (raw === undefined) continue;
      const state = dailyChargeState(raw, nowSeconds, max, true);
      // A legacy row had no timestamp; begin its first minute now.
      const next = raw < 10000000000 && state.used > 0
        ? nowSeconds * 10 + state.used
        : state.encoded;
      if (next !== raw) {
        rechargeUpdates.push(
          c.env.DB.prepare(
            "UPDATE player_cooldowns SET timestamp = ? WHERE user_id = ? AND activity = ? AND timestamp = ?"
          ).bind(next, session.user_id, key, raw)
        );
      }
    }
    if (rechargeUpdates.length) await c.env.DB.batch(rechargeUpdates);
  }


  /* =======================================================
     RESPONSE
  ======================================================= */

  return c.json({
    authenticated: true,
    canSetExplorationTimer: Number(session.user_id) === 1,
    canManageDestinyLinks: c.env.DISCORDINY_ENV === "beta" && betaOwnerRequests.has(c.req.raw) === true,

    serverTime: nowSeconds,

    activities: ACTIVITIES,
    pinnacleCaches: c.env.DISCORDINY_ENV === "beta" ? await getPinnacleProgress(c.env.DB, session.user_id, Math.floor(nowSeconds/86400)) : undefined,
    activeEndgame: c.env.DISCORDINY_ENV === "beta" ? await c.env.DB.prepare("SELECT substr(activity,22) AS id,timestamp AS startedAt FROM player_cooldowns WHERE user_id=? AND activity GLOB '__endgame_v4_*' AND timestamp>=? ORDER BY timestamp LIMIT 1").bind(session.user_id,nowSeconds-86460).first<{id:string;startedAt:number}>() : undefined,
    featuredEndgame: c.env.DISCORDINY_ENV === "beta" ? {
      raids: getFeaturedEndgame({...ACTIVITIES.raids, ...ACTIVITIES.daily.raids}, nowSeconds),
      dungeons: getFeaturedEndgame({...ACTIVITIES.dungeons, ...ACTIVITIES.daily.dungeons}, nowSeconds),
      remainingSeconds: getRotationRemaining(86400, nowSeconds),
    } : undefined,
    endgameDirectory: c.env.DISCORDINY_ENV === "beta" ? {
      raids: Object.entries({...ACTIVITIES.raids, ...ACTIVITIES.daily.raids}).map(([id, entry]) => makeActivityEntry(id, entry)),
      dungeons: Object.entries({...ACTIVITIES.dungeons, ...ACTIVITIES.daily.dungeons}).map(([id, entry]) => makeActivityEntry(id, entry)),
    } : undefined,

    player: {
      destination,

      explore: {
        lastClaim:
          exploreLastClaim,

        elapsedSeconds:
          exploreElapsed,

        maxSeconds:
          EXPLORE_MAX_SECONDS,

        percentage:
          explorePercentage,

        capped:
          exploreElapsed >=
          EXPLORE_MAX_SECONDS,
      },

      vanguard: {
        solo_ops: {
          cooldownSeconds: (c.env.DISCORDINY_ENV === "beta" ? 0 : VANGUARD_COOLDOWNS.solo_ops),
          remainingSeconds: Math.max(0, vanguardStrikeReadyAt - nowSeconds),
          readyAt: vanguardStrikeReadyAt,
        },
        fireteam_ops: {
          cooldownSeconds: (c.env.DISCORDINY_ENV === "beta" ? 0 : VANGUARD_COOLDOWNS.fireteam_ops),
          remainingSeconds: Math.max(0, vanguardNightfallReadyAt - nowSeconds),
          readyAt: vanguardNightfallReadyAt,
        },
        arena_ops: {
          cooldownSeconds: VANGUARD_COOLDOWNS.arena_ops,
          remainingSeconds: Math.max(0, vanguardGmReadyAt - nowSeconds),
          readyAt: vanguardGmReadyAt,
          minLevel: GM_MIN_LEVEL,
        },
      },

      infiltration: {
        cooldownSeconds:
          (c.env.DISCORDINY_ENV === "beta" ? 0 : INFILTRATION_COOLDOWN_SECONDS),
      
        remainingSeconds:
          Math.max(
            0,
            infiltrationReadyAt - nowSeconds,
          ),
      
        readyAt:
          infiltrationReadyAt,
      },

      showdown: {
        cooldownSeconds:
          (c.env.DISCORDINY_ENV === "beta" ? 0 : SHOWDOWN_COOLDOWN_SECONDS),

        remainingSeconds:
          Math.max(
            0,
            showdownReadyAt - nowSeconds,
          ),

        readyAt:
          showdownReadyAt,

        daily: {
          maxCharges:
            DAILY_SHOWDOWN_MAX_CHARGES,

          usedCharges:
            dailyShowdownUsed,

          remainingCharges:
            DAILY_SHOWDOWN_MAX_CHARGES -
            dailyShowdownUsed,
          nextChargeAt: dailyShowdownChargeState.nextChargeAt,
        },
      },

      crawl: {
        cooldownSeconds:
          (c.env.DISCORDINY_ENV === "beta" ? 0 : CRAWL_COOLDOWN_SECONDS),

        remainingSeconds:
          Math.max(
            0,
            crawlReadyAt - nowSeconds,
          ),

        readyAt:
          crawlReadyAt,
      },

      endgame: {
        dungeon: {
          cooldownSeconds:
            (c.env.DISCORDINY_ENV === "beta" ? 0 : ENDGAME_DUNGEON_COOLDOWN_SECONDS),

          remainingSeconds:
            Math.max(
              0,
              dungeonReadyAt - nowSeconds,
            ),

          readyAt:
            dungeonReadyAt,
        },

        raid: {
          cooldownSeconds:
            (c.env.DISCORDINY_ENV === "beta" ? 0 : ENDGAME_RAID_COOLDOWN_SECONDS),

          remainingSeconds:
            Math.max(
              0,
              raidReadyAt - nowSeconds,
            ),

          readyAt:
            raidReadyAt,
        },

        dailyDungeon: {
          maxCharges:
            ENDGAME_DAILY_MAX_CHARGES,

          usedCharges:
            dailyDungeonUsed,

          remainingCharges:
            ENDGAME_DAILY_MAX_CHARGES -
            dailyDungeonUsed,
          nextChargeAt: dailyDungeonChargeState.nextChargeAt,
        },

        dailyRaid: {
          maxCharges:
            ENDGAME_DAILY_MAX_CHARGES,

          usedCharges:
            dailyRaidUsed,

          remainingCharges:
            ENDGAME_DAILY_MAX_CHARGES -
            dailyRaidUsed,
          nextChargeAt: dailyRaidChargeState.nextChargeAt,
        },
      },
    },

    rotation: {
      dailyShowdown: {
        activity:
          dailyShowdown,

        intervalSeconds:
          DAILY_ROTATION_SECONDS,

        remainingSeconds:
          getRotationRemaining(
            DAILY_ROTATION_SECONDS,
            nowSeconds,
          ),
      },

      dailyDungeon: {
        activity:
          dailyDungeon,

        intervalSeconds:
          DAILY_ROTATION_SECONDS,

        remainingSeconds:
          getRotationRemaining(
            DAILY_ROTATION_SECONDS,
            nowSeconds,
          ),
      },

      dailyRaid: {
        activity:
          dailyRaid,

        intervalSeconds:
          DAILY_ROTATION_SECONDS,

        remainingSeconds:
          getRotationRemaining(
            DAILY_ROTATION_SECONDS,
            nowSeconds,
          ),
      },

      solo_ops: {
        activity: soloOps,
        intervalSeconds: VANGUARD_ROTATION_SECONDS,
        remainingSeconds: getRotationRemaining(VANGUARD_ROTATION_SECONDS, nowSeconds),
      },
      fireteam_ops: {
        activity: fireteamOps,
        intervalSeconds: VANGUARD_ROTATION_SECONDS,
        remainingSeconds: getRotationRemaining(VANGUARD_ROTATION_SECONDS, nowSeconds),
      },
      arena_ops: {
        activity: arenaOps,
        intervalSeconds: VANGUARD_ROTATION_SECONDS,
        remainingSeconds: getRotationRemaining(VANGUARD_ROTATION_SECONDS, nowSeconds),
      },

      infiltration: {
        activity:
          infiltration,

        intervalSeconds:
          SPECIAL_ACTIVITY_ROTATION_SECONDS,

        remainingSeconds:
          getRotationRemaining(
            SPECIAL_ACTIVITY_ROTATION_SECONDS,
            nowSeconds,
          ),
      },

      showdown: {
        activity:
          showdown,

        intervalSeconds:
          SPECIAL_ACTIVITY_ROTATION_SECONDS,

        remainingSeconds:
          getRotationRemaining(
            SPECIAL_ACTIVITY_ROTATION_SECONDS,
            nowSeconds,
          ),
      },

      crawl: {
        activity:
          crawl,

        intervalSeconds:
          SPECIAL_ACTIVITY_ROTATION_SECONDS,

        remainingSeconds:
          getRotationRemaining(
            SPECIAL_ACTIVITY_ROTATION_SECONDS,
            nowSeconds,
          ),
      },
    },

    current: {

      dungeon:
        destinationDungeon,

      raid:
        destinationRaid,
    },
  });
});

app.get("/api/game/weapons", async (c) => {
  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host",
  );

  if (!sessionId) {
    return c.json(
      { authenticated: false },
      401,
    );
  }

  const session = await c.env.DB
    .prepare(
      `
        SELECT user_id
        FROM sessions
        WHERE id = ?
        LIMIT 1
      `,
    )
    .bind(sessionId)
    .first<{ user_id: number }>();

  if (!session) {
    return c.json(
      { authenticated: false },
      401,
    );
  }

  const source = c.req.query("source");

  if (!source) {
    return c.json(
      { error: "Missing weapon source" },
      400,
    );
  }

  const catalog = await c.env.DB
    .prepare(
      `
        SELECT
          name,
          emoji_id,
          rarity,
          source,
          activity_type
        FROM weapons
        WHERE source = ?
        ORDER BY name ASC
      `,
    )
    .bind(source)
    .all<{
      name: string;
      emoji_id: string | null;
      rarity: string | null;
      source: string | null;
      activity_type: string | null;
    }>();

  const owned = await c.env.DB
    .prepare(
      `
        SELECT
          weapon_name,
          masterwork
        FROM player_weapons
        WHERE user_id = ?
      `,
    )
    .bind(session.user_id)
    .all<{
      weapon_name: string;
      masterwork: number;
    }>();

  return c.json({
    authenticated: true,
    source,

    weapons: catalog.results.map(
      (weapon) => {
        const playerWeapon =
          owned.results.find(
            (ownedWeapon) =>
              ownedWeapon.weapon_name ===
              weapon.name,
          );

        return {
          name: weapon.name,
          rarity: weapon.rarity,
          source: weapon.source,
          activityType:
            weapon.activity_type,

          owned: Boolean(playerWeapon),

          masterwork:
            playerWeapon?.masterwork ?? 0,
        };
      },
    ),
  });
});


/* =========================================================
   CRAWL - FINAL RESULT PERSISTENCE
========================================================= */

function buildCrawlFinalWrites(
  db: D1Database,
  userId: number,
  result: CrawlRunResult,
): D1PreparedStatement[] {
  const writes: D1PreparedStatement[] = [];

  const crawlCurrencies =
    new Set([
      "Glimmer",
      "Lumia Leaves",
      "Pinnacle Cipher",
      "Armor Plating",
    ]);

  const crawlUpgradeMaterials =
    new Set([
      "Ascendant Shard",
      "Ascendant Alloy",
    ]);

  for (
    const [
      rewardName,
      rawAmount,
    ]
    of Object.entries(
      result.rewards,
    )
  ) {
    const amount =
      Math.trunc(
        rawAmount,
      );

    if (
      !Number.isFinite(amount) ||
      amount <= 0
    ) {
      continue;
    }

    if (
      crawlCurrencies.has(
        rewardName,
      )
    ) {
      writes.push(
        db
          .prepare(
            `INSERT INTO player_currencies
              (
                user_id,
                currency_name,
                amount
              )
             VALUES (?, ?, ?)
             ON CONFLICT(
               user_id,
               currency_name
             )
             DO UPDATE SET
               amount =
                 player_currencies.amount
                 + excluded.amount`,
          )
          .bind(
            userId,
            rewardName,
            amount,
          ),
      );

      continue;
    }

    if (
      crawlUpgradeMaterials.has(
        rewardName,
      )
    ) {
      writes.push(
        db
          .prepare(
            `INSERT INTO player_upgrade_materials
              (
                user_id,
                material_name,
                amount
              )
             VALUES (?, ?, ?)
             ON CONFLICT(
               user_id,
               material_name
             )
             DO UPDATE SET
               amount =
                 player_upgrade_materials.amount
                 + excluded.amount`,
          )
          .bind(
            userId,
            rewardName,
            amount,
          ),
      );
    }
  }

  if (result.xp > 0) {
    writes.push(
      db
        .prepare(
          `UPDATE player_profiles
           SET
             exp = exp + ?,
             updated_at = CURRENT_TIMESTAMP
           WHERE user_id = ?`,
        )
        .bind(
          result.xp,
          userId,
        ),
    );
  }

  for (
    const weapon of
    result.weapons
  ) {
    if (
      !weapon.dropped ||
      !weapon.name
    ) {
      continue;
    }

    writes.push(
      db
        .prepare(
          `INSERT INTO player_weapons
            (
              user_id,
              weapon_name,
              masterwork
            )
           VALUES (?, ?, 0)
           ON CONFLICT(
             user_id,
             weapon_name
           )
           DO NOTHING`,
        )
        .bind(
          userId,
          weapon.name,
        ),
    );
  }

  const feedWeapon =
    result.weapons[0] ?? null;

  writes.push(
    db
      .prepare(
        `INSERT INTO global_activity_feed
          (
            user_id,
            activity_name,
            activity_type,
            result,
            weapon_name,
            weapon_adept
          )
         VALUES (
           ?,
           ?,
           'crawl',
           'CLEAR',
           ?,
           ?
         )`,
      )
      .bind(
        userId,
        result.activityName,
        feedWeapon?.name ?? null,
        feedWeapon?.adept
          ? 1
          : 0,
      ),
  );

  return writes;
}


/* =========================================================
   GAME - RUN ENDGAME ACTIVITY
========================================================= */


/* =========================================================
   GAME - RESOLVE CRAWL SECRET
========================================================= */

app.post(
  "/api/game/activity/crawl/resolve",
  async (c) => {
    const sessionId = getCookie(
      c,
      SESSION_COOKIE,
      "host",
    );

    if (!sessionId) {
      return c.json(
        {
          authenticated: false,
          error: "Not authenticated",
        },
        401,
      );
    }

    const session =
      await c.env.DB
        .prepare(
          `SELECT
             sessions.user_id,
             users.username,
             users.global_name
           FROM sessions
           INNER JOIN users
             ON users.id = sessions.user_id
           WHERE sessions.id = ?
             AND sessions.expires_at > ?
           LIMIT 1`,
        )
        .bind(
          sessionId,
          new Date().toISOString(),
        )
        .first<{
          user_id: number;
          username: string;
          global_name: string | null;
        }>();

    if (!session) {
      return c.json(
        {
          authenticated: false,
          error: "Not authenticated",
        },
        401,
      );
    }

    let body: {
      runId?: string;
      submission?:
        string
        | number[];
    };

    try {
      body = await c.req.json();
    } catch {
      return c.json(
        {
          error: "Invalid JSON body",
        },
        400,
      );
    }

    const runId =
      body.runId?.trim();

    if (!runId) {
      return c.json(
        {
          error: "Missing runId",
        },
        400,
      );
    }

    if (
      typeof body.submission !== "string" &&
      !Array.isArray(
        body.submission,
      )
    ) {
      return c.json(
        {
          error: "Invalid Crawl submission",
        },
        400,
      );
    }

    if (
      Array.isArray(
        body.submission,
      ) &&
      body.submission.some(
        (value) =>
          !Number.isInteger(
            value,
          ),
      )
    ) {
      return c.json(
        {
          error: "Invalid Crawl submission",
        },
        400,
      );
    }

    const pending =
      await c.env.DB
        .prepare(
          `SELECT
             run_id,
             user_id,
             activity_id,
             activity_name,
             weapon_source,
             run_data,
             created_at,
             expires_at,
             resolved
           FROM pending_crawl_runs
           WHERE run_id = ?
             AND user_id = ?
           LIMIT 1`,
        )
        .bind(
          runId,
          session.user_id,
        )
        .first<{
          run_id: string;
          user_id: number;
          activity_id: string;
          activity_name: string;
          weapon_source: string;
          run_data: string;
          created_at: number;
          expires_at: number;
          resolved: number;
        }>();

    if (!pending) {
      return c.json(
        {
          error:
            "Crawl run was not found.",
        },
        404,
      );
    }

    if (pending.resolved !== 0) {
      return c.json(
        {
          error:
            "Crawl run has already been resolved.",
        },
        409,
      );
    }

    let pendingRun:
      CrawlRunResult;

    try {
      pendingRun =
        JSON.parse(
          pending.run_data,
        ) as CrawlRunResult;
    } catch {
      return c.json(
        {
          error:
            "Stored Crawl run is invalid.",
        },
        500,
      );
    }

    if (
      !pendingRun.secret.triggered ||
      !pendingRun.secret.challenge ||
      pendingRun.secret.status !==
        "pending"
    ) {
      return c.json(
        {
          error:
            "Crawl run has no pending secret.",
        },
        409,
      );
    }

    const nowSeconds =
      Math.floor(
        Date.now() / 1000,
      );

    const expired =
      nowSeconds >
      pending.expires_at;

    const secretSuccess =
      !expired &&
      validateCrawlSecret(
        pendingRun.secret.challenge,
        body.submission,
      );

    /*
     * Claim the run before any rewards are written.
     *
     * The conditional UPDATE prevents two resolve
     * requests from paying the same Crawl twice.
     */
    const claim =
      await c.env.DB
        .prepare(
          `UPDATE pending_crawl_runs
           SET resolved = 1
           WHERE run_id = ?
             AND user_id = ?
             AND resolved = 0`,
        )
        .bind(
          runId,
          session.user_id,
        )
        .run();

    if (
      !claim.meta.changes ||
      claim.meta.changes !== 1
    ) {
      return c.json(
        {
          error:
            "Crawl run has already been resolved.",
        },
        409,
      );
    }

    const catalog =
      await c.env.DB
        .prepare(
          `SELECT
             name,
             emoji_id,
             rarity
           FROM weapons
           WHERE source = ?
           ORDER BY name`,
        )
        .bind(
          pending.weapon_source,
        )
        .all<CrawlWeaponCatalogEntry>();

    const owned =
      await c.env.DB
        .prepare(
          `SELECT weapon_name
           FROM player_weapons
           WHERE user_id = ?`,
        )
        .bind(
          session.user_id,
        )
        .all<{
          weapon_name: string;
        }>();

    const ownedWeaponNames =
      (owned.results ?? [])
        .map(
          (row) =>
            row.weapon_name,
        );

    const finalResult =
      secretSuccess
        ? finalizeSuccessfulCrawlSecret(
            pendingRun,
            catalog.results ?? [],
            ownedWeaponNames,
          )
        : finalizeFailedCrawlSecret(
            pendingRun,
            catalog.results ?? [],
            ownedWeaponNames,
            expired,
          );

    if(c.env.DISCORDINY_ENV==="beta") delete finalResult.rewards["Lumia Leaves"];
    const writes =
      buildCrawlFinalWrites(
        c.env.DB,
        session.user_id,
        finalResult,
      );

    writes.push(
      c.env.DB
        .prepare(
          `DELETE FROM pending_crawl_runs
           WHERE run_id = ?
             AND user_id = ?`,
        )
        .bind(
          runId,
          session.user_id,
        ),
    );

    await c.env.DB.batch(
      writes,
    );

    return c.json({
      authenticated: true,
      success: true,

      player: {
        name:
          session.global_name ||
          session.username,
      },

      secret: {
        success:
          secretSuccess,

        expired,
      },

      result:
        getPublicCrawlRun(
          finalResult,
        ),
    });
  },
);


app.post("/api/game/activity/run", async (c) => {
  /* =======================================================
     AUTHENTICATION
  ======================================================= */

  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host",
  );

  if (!sessionId) {
    return c.json(
      {
        authenticated: false,
        error: "Not authenticated",
      },
      401,
    );
  }

  const session = await c.env.DB
    .prepare(
      `SELECT
         sessions.user_id,
         users.username,
         users.global_name
       FROM sessions
       INNER JOIN users
         ON users.id = sessions.user_id
       WHERE sessions.id = ?
         AND sessions.expires_at > ?
       LIMIT 1`,
    )
    .bind(
      sessionId,
      new Date().toISOString(),
    )
    .first<{
      user_id: number;
      username: string;
      global_name: string | null;
    }>();

  if (!session) {
    return c.json(
      {
        authenticated: false,
        error: "Not authenticated",
      },
      401,
    );
  }

  /* =======================================================
     REQUEST
  ======================================================= */

  let body: {
    activityId?: string;
    phase?: "start" | "finish";
  };

  try {
    body = await c.req.json();
  } catch {
    return c.json(
      {
        error: "Invalid JSON body",
      },
      400,
    );
  }

  const activityId =
    body.activityId?.trim();

  if (!activityId) {
    return c.json(
      {
        error: "Missing activityId",
      },
      400,
    );
  }

  /* =======================================================
     PLAYER PROFILE
  ======================================================= */

  let profile =
    await c.env.DB
      .prepare(
        `SELECT
           level,
           exp,
           zone
         FROM player_profiles
         WHERE user_id = ?
         LIMIT 1`,
      )
      .bind(session.user_id)
      .first<{
        level: number;
        exp: number;
        zone: string;
      }>();

  if (!profile) {
    await c.env.DB
      .prepare(
        `INSERT INTO player_profiles
          (
            user_id,
            level,
            exp,
            power,
            zone
          )
         VALUES (?, 0, 0, 0, 'Cosmodrome')`,
      )
      .bind(session.user_id)
      .run();

    profile = {
      level: 0,
      exp: 0,
      zone: "Cosmodrome",
    };
  }

  /* =======================================================
     RESOLVE AUTHORITATIVE ACTIVITY

     The browser only sends an ID.

     Regular raids/dungeons must belong to the player's
     current destination.

     Daily raids/dungeons must be the activity currently
     selected by the server rotation.
  ======================================================= */

  const nowSeconds =
    Math.floor(Date.now() / 1000);
  /* =======================================================
     INFILTRATION EXECUTION
  ======================================================= */

  const currentInfiltration =
    getRotatingActivity(
      ACTIVITIES.infiltrations,
      SPECIAL_ACTIVITY_ROTATION_SECONDS,
      nowSeconds,
    );

  if (
    currentInfiltration?.id ===
    activityId
  ) {
    /* =====================================================
       COOLDOWN
    ===================================================== */

    const cooldownRow =
      await c.env.DB
        .prepare(
          `SELECT timestamp
           FROM player_cooldowns
           WHERE user_id = ?
             AND activity = ?
           LIMIT 1`,
        )
        .bind(
          session.user_id,
          INFILTRATION_COOLDOWN_KEY,
        )
        .first<{
          timestamp: number;
        }>();

    const readyAt =
      Math.max(
        0,
        Number(
          cooldownRow?.timestamp ?? 0,
        ) || 0,
      );

    const remainingSeconds =
      Math.max(
        0,
        readyAt - nowSeconds,
      );

    if (c.env.DISCORDINY_ENV !== "beta" && remainingSeconds > 0) {
      return c.json(
        {
          authenticated: true,
          success: false,

          error:
            "Infiltration is on cooldown.",

          limit: {
            kind:
              "cooldown" as const,

            cooldownSeconds:
              (c.env.DISCORDINY_ENV === "beta" ? 0 : INFILTRATION_COOLDOWN_SECONDS),

            remainingSeconds,

            readyAt,
          },
        },
        429,
      );
    }


        /* =====================================================
       CURRENT INFILTRATION WEAPON SOURCE

       The current 5-minute rotation selects ONE activity:

       Battlegrounds -> bgs
       Empire Hunt   -> emph
       Nightmare Hunt -> nigh

       All three encounters in this run use that same source.
    ===================================================== */

    const infiltrationWeaponSource =
      currentInfiltration.weapon_source;

    if (
      infiltrationWeaponSource !== "bgs" &&
      infiltrationWeaponSource !== "emph" &&
      infiltrationWeaponSource !== "nigh"
    ) {
      return c.json(
        {
          authenticated: true,
          success: false,
          error:
            "Invalid Infiltration weapon source.",
        },
        500,
      );
    }


    /* =====================================================
       CURRENT INFILTRATION ENCOUNTERS

       The selected activity must contain its own three
       encounters.

       Examples:

       Battlegrounds:
         Delve
         Conduit
         Core

       Empire Hunt:
         Warrior
         Priest
         Technocrat

       Nightmare Hunt:
         Skolas
         Fikrul
         Dominus Ghaul
    ===================================================== */

    const infiltrationEncounters =
      currentInfiltration.encounters ?? [];

    if (
      infiltrationEncounters.length !== 3
    ) {
      return c.json(
        {
          authenticated: true,
          success: false,
          error:
            "Invalid Infiltration encounter configuration.",
        },
        500,
      );
    }


    /* =====================================================
       CURRENT ACTIVITY WEAPON POOL

       Only load weapons belonging to the ONE currently
       rotated Infiltration.

       We no longer load bgs + emph + nigh together.
    ===================================================== */

    const infiltrationCatalog =
      await c.env.DB
        .prepare(
          `SELECT
             name,
             emoji_id,
             rarity,
             source
           FROM weapons
           WHERE source = ?
           ORDER BY name`,
        )
        .bind(
          infiltrationWeaponSource,
        )
        .all<{
          name: string;
          emoji_id: string | null;
          rarity: string | null;
          source: string;
        }>();


    /* =====================================================
       OWNED WEAPONS
    ===================================================== */

    const ownedWeapons =
      await c.env.DB
        .prepare(
          `SELECT weapon_name
           FROM player_weapons
           WHERE user_id = ?`,
        )
        .bind(
          session.user_id,
        )
        .all<{
          weapon_name: string;
        }>();


    const ownedWeaponNames =
      (ownedWeapons.results ?? [])
        .map(
          (weapon) =>
            weapon.weapon_name,
        );


    /* =====================================================
       BUILD CURRENT INFILTRATION ACTIVITY

       This is the ONE activity selected by the server's
       global 5-minute rotation.

       Its three encounters are passed directly into the
       Infiltration engine.
    ===================================================== */

    const infiltrationActivity = {
      id:
        currentInfiltration.id,
    
      name:
        currentInfiltration.name,
    
      weaponSource:
        infiltrationWeaponSource as
          "bgs" | "emph" | "nigh",
    
      encounters:
        infiltrationEncounters,
    };


    /* =====================================================
       RUN INFILTRATION

       All RNG happens exactly once here.

       The engine will:

         - run all 3 encounters
         - use the SAME weapon pool for all 3
         - roll 25% weapon chance per encounter
         - roll 10% Adept on successful weapon drops
         - stop weapon rolls after 2 successful drops
    ===================================================== */

    const result =
      runInfiltration(
        infiltrationActivity,

        infiltrationCatalog.results ?? [],

        ownedWeaponNames,
      );
    if(c.env.DISCORDINY_ENV==="beta") delete result.rewards["Lumia Leaves"];


    /* =====================================================
       DATABASE WRITES
    ===================================================== */

    const writes:
      D1PreparedStatement[] = [];


    /* =====================================================
       START 10 SECOND COOLDOWN
    ===================================================== */

    const nextReadyAt =
      nowSeconds +
      (c.env.DISCORDINY_ENV === "beta" ? 0 : INFILTRATION_COOLDOWN_SECONDS);

    writes.push(
      c.env.DB
        .prepare(
          `INSERT INTO player_cooldowns
            (
              user_id,
              activity,
              timestamp
            )
           VALUES (?, ?, ?)
           ON CONFLICT(
             user_id,
             activity
           )
           DO UPDATE SET
             timestamp =
               excluded.timestamp`,
        )
        .bind(
          session.user_id,
          INFILTRATION_COOLDOWN_KEY,
          nextReadyAt,
        ),
    );


    /* =====================================================
       REWARDS
    ===================================================== */

    const infiltrationCurrencies =
      new Set([
        "Glimmer",
        "Lumia Leaves",
        "Pinnacle Cipher",
      ]);

    const infiltrationUpgradeMaterials =
      new Set([
        "Ascendant Alloy",
      ]);

    for (
      const [
        rewardName,
        rawAmount,
      ]
      of Object.entries(
        result.rewards,
      )
    ) {
      const amount =
        Math.trunc(
          rawAmount,
        );

      if (
        !Number.isFinite(amount) ||
        amount <= 0
      ) {
        continue;
      }


      /* -------------------------------
         CURRENCIES
      -------------------------------- */

      if (
        infiltrationCurrencies.has(
          rewardName,
        )
      ) {
        writes.push(
          c.env.DB
            .prepare(
              `INSERT INTO player_currencies
                (
                  user_id,
                  currency_name,
                  amount
                )
               VALUES (?, ?, ?)
               ON CONFLICT(
                 user_id,
                 currency_name
               )
               DO UPDATE SET
                 amount =
                   player_currencies.amount
                   + excluded.amount`,
            )
            .bind(
              session.user_id,
              rewardName,
              amount,
            ),
        );

        continue;
      }


      /* -------------------------------
         UPGRADE MATERIALS
      -------------------------------- */

      if (
        infiltrationUpgradeMaterials.has(
          rewardName,
        )
      ) {
        writes.push(
          c.env.DB
            .prepare(
              `INSERT INTO player_upgrade_materials
                (
                  user_id,
                  material_name,
                  amount
                )
               VALUES (?, ?, ?)
               ON CONFLICT(
                 user_id,
                 material_name
               )
               DO UPDATE SET
                 amount =
                   player_upgrade_materials.amount
                   + excluded.amount`,
            )
            .bind(
              session.user_id,
              rewardName,
              amount,
            ),
        );
      }
    }


    /* =====================================================
       XP
    ===================================================== */

    if (result.xp > 0) {
      writes.push(
        c.env.DB
          .prepare(
            `UPDATE player_profiles
             SET
               exp = exp + ?,
               updated_at =
                 CURRENT_TIMESTAMP
             WHERE user_id = ?`,
          )
          .bind(
            result.xp,
            session.user_id,
          ),
      );
    }


    /* =====================================================
       WEAPONS

       result.weapons contains actual drops only.
       infiltration.ts hard-caps this at 2.
    ===================================================== */

    for (
      const weapon of
      result.weapons
    ) {
      if (
        !weapon.dropped ||
        !weapon.name
      ) {
        continue;
      }

      writes.push(
        c.env.DB
          .prepare(
            `INSERT INTO player_weapons
              (
                user_id,
                weapon_name,
                masterwork
              )
             VALUES (?, ?, 0)
             ON CONFLICT(
               user_id,
               weapon_name
             )
             DO NOTHING`,
          )
          .bind(
            session.user_id,
            weapon.name,
          ),
      );
    }


    /* =====================================================
       GLOBAL ACTIVITY FEED

       The existing feed schema supports one optional
       weapon. The complete private result still contains
       both drops when two weapons drop.
    ===================================================== */

    const feedWeapon =
      result.weapons[0] ?? null;

    writes.push(
      c.env.DB
        .prepare(
          `INSERT INTO global_activity_feed
            (
              user_id,
              activity_name,
              activity_type,
              result,
              weapon_name,
              weapon_adept
            )
           VALUES (
             ?,
             ?,
             ?,
             'CLEAR',
             ?,
             ?
           )`,
        )
        .bind(
          session.user_id,
          currentInfiltration.name,
          "infiltration",

          feedWeapon?.name ??
            null,

          feedWeapon?.adept
            ? 1
            : 0,
        ),
    );


    /* =====================================================
       COMMIT
    ===================================================== */

    await c.env.DB.batch(
      writes,
    );


    /* =====================================================
       RESPONSE
    ===================================================== */

    return c.json({
      authenticated: true,
      success: true,

      player: {
        name:
          session.global_name ||
          session.username,

        level:
          profile.level,
      },

      limit: {
        kind:
          "cooldown" as const,

        cooldownSeconds:
          (c.env.DISCORDINY_ENV === "beta" ? 0 : INFILTRATION_COOLDOWN_SECONDS),

        remainingSeconds:
          (c.env.DISCORDINY_ENV === "beta" ? 0 : INFILTRATION_COOLDOWN_SECONDS),

        readyAt:
          nextReadyAt,
      },

      result: {
        ...result,

        activityId:
          currentInfiltration.id,

        activityName:
          currentInfiltration.name,
      },
    });
  }

  /* =======================================================
     VANGUARD EXECUTION
  ======================================================= */

  let vanguardActivity: VanguardActivity | null = null;

  // Only the current activity in each global 1-minute rotation can run.
  for (const type of ["solo_ops", "fireteam_ops", "arena_ops"] as const) {
    const current = getRotatingActivity(ACTIVITIES[type], VANGUARD_ROTATION_SECONDS, nowSeconds);
    if (current?.id !== activityId) continue;
    const definition = (ACTIVITIES[type] as Readonly<Record<string, {name:string;weapon_source:string;reward_table:string}>>)[activityId];
    if (!definition) continue;
    vanguardActivity = { id: activityId, name: definition.name, type, weapon_source: definition.weapon_source, reward_table: definition.reward_table };
    break;
  }

  if (vanguardActivity) {
    const { getLevelProgress } = await import("./game/level");
    const levelProgress = getLevelProgress(Number(profile.exp) || 0);

    if (vanguardActivity.type === "arena_ops" && levelProgress.level < GM_MIN_LEVEL) {
      return c.json({ error: `Arena Ops require Level ${GM_MIN_LEVEL}.` }, 403);
    }

    const cooldownKey = vanguardActivity.type === "solo_ops"
      ? VANGUARD_STRIKE_COOLDOWN_KEY
      : vanguardActivity.type === "fireteam_ops"
        ? VANGUARD_NIGHTFALL_COOLDOWN_KEY
        : VANGUARD_GM_COOLDOWN_KEY;
    const cooldownSeconds = c.env.DISCORDINY_ENV === "beta" && vanguardActivity.type !== "arena_ops" ? 0 : VANGUARD_COOLDOWNS[vanguardActivity.type];

    const cooldownRow = await c.env.DB.prepare(
      `SELECT timestamp FROM player_cooldowns WHERE user_id = ? AND activity = ? LIMIT 1`,
    ).bind(session.user_id, cooldownKey).first<{ timestamp: number }>();
    const readyAt = Math.max(0, Number(cooldownRow?.timestamp ?? 0));

    if (cooldownSeconds > 0 && nowSeconds < readyAt) {
      return c.json({
        error: "Activity cooldown is still active.",
        limit: { kind: "cooldown", cooldownSeconds, remainingSeconds: readyAt - nowSeconds, readyAt },
      }, 429);
    }

    const statsRow = await c.env.DB.prepare(
      `SELECT stats FROM player_stats WHERE user_id = ? LIMIT 1`,
    ).bind(session.user_id).first<{ stats: string }>();
    let weaponStats: { exotic_chance?: number; legendary_chance?: number } = {};
    if (statsRow?.stats) {
      try {
        const parsed = JSON.parse(statsRow.stats) as { weapons?: typeof weaponStats };
        if (parsed.weapons && typeof parsed.weapons === "object") weaponStats = parsed.weapons;
      } catch { weaponStats = {}; }
    }

    const weaponCatalog = await c.env.DB.prepare(
      `SELECT name, rarity FROM weapons WHERE source = ? ORDER BY name`,
    ).bind(vanguardActivity.weapon_source).all<{ name: string; rarity: string | null }>();
    const ownedWeapons = await c.env.DB.prepare(
      `SELECT weapon_name FROM player_weapons WHERE user_id = ?`,
    ).bind(session.user_id).all<{ weapon_name: string }>();
    const ownedWeaponNames =
      (ownedWeapons.results ?? [])
        .map(
          (ownedWeapon) =>
            ownedWeapon.weapon_name,
        );

    const rewardRoll = rollVanguardRewards(vanguardActivity.type);
    if(c.env.DISCORDINY_ENV==="beta"){
      delete rewardRoll.rewards["Lumia Leaves"];
      if(vanguardActivity.type==="solo_ops"){
        rewardRoll.rewards["Enhancement Core"]*=2;
        delete rewardRoll.rewards["Enhancement Prism"];
      }else if(vanguardActivity.type==="fireteam_ops"){
        rewardRoll.rewards["Enhancement Prism"]*=4;
        delete rewardRoll.rewards["Ascendant Alloy"];
      }else{
        delete rewardRoll.rewards["Synthweave"];
        delete rewardRoll.rewards["Spoils of Conquest"];
        rewardRoll.rewards["Enhancement Prism"]=50;
      }
    }
    const weapon = rollVanguardWeapon(
      weaponCatalog.results ?? [],
      ownedWeaponNames,
    );
    const result = makeVanguardResult(vanguardActivity, rewardRoll.rewards, rewardRoll.xp, weapon);
    const writes: D1PreparedStatement[] = [];

    writes.push(c.env.DB.prepare(
      `INSERT INTO player_cooldowns (user_id, activity, timestamp) VALUES (?, ?, ?)
       ON CONFLICT(user_id, activity) DO UPDATE SET timestamp = excluded.timestamp`,
    ).bind(session.user_id, cooldownKey, nowSeconds + cooldownSeconds));

    const currencies = new Set(["Glimmer", "Lumia Leaves", "Armor Plating", "Synthweave", "Spoils of Conquest"]);
    const upgrades = new Set(["Enhancement Core", "Enhancement Prism", "Ascendant Alloy", "Ascendant Shard"]);

    for (const [name, rawAmount] of Object.entries(result.rewards)) {
      const amount = Math.trunc(rawAmount);
      if (!Number.isFinite(amount) || amount <= 0) continue;
      if (currencies.has(name)) {
        writes.push(c.env.DB.prepare(
          `INSERT INTO player_currencies (user_id, currency_name, amount) VALUES (?, ?, ?)
           ON CONFLICT(user_id, currency_name) DO UPDATE SET amount = player_currencies.amount + excluded.amount`,
        ).bind(session.user_id, name, amount));
      } else if (upgrades.has(name)) {
        writes.push(c.env.DB.prepare(
          `INSERT INTO player_upgrade_materials (user_id, material_name, amount) VALUES (?, ?, ?)
           ON CONFLICT(user_id, material_name) DO UPDATE SET amount = player_upgrade_materials.amount + excluded.amount`,
        ).bind(session.user_id, name, amount));

      }
    }

    writes.push(c.env.DB.prepare(
      `UPDATE player_profiles SET exp = exp + ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?`,
    ).bind(result.xp, session.user_id));

    if (result.weapon.dropped && result.weapon.name) {
      writes.push(c.env.DB.prepare(
        `INSERT INTO player_weapons (user_id, weapon_name, masterwork) VALUES (?, ?, 0)
         ON CONFLICT(user_id, weapon_name) DO NOTHING`,
      ).bind(session.user_id, result.weapon.name));
    }

    writes.push(c.env.DB.prepare(
      `INSERT INTO global_activity_feed
       (user_id, activity_name, activity_type, result, weapon_name, weapon_adept)
       VALUES (?, ?, ?, 'CLEAR', ?, 0)`,
    ).bind(
      session.user_id,
      vanguardActivity.name,
      vanguardActivity.type,
      result.weapon.dropped ? result.weapon.name : null,
    ));

    await c.env.DB.batch(writes);

    return c.json({
      authenticated: true,
      success: true,
      player: { name: session.global_name || session.username, power: 0, level: levelProgress.level },
      limit: { kind: "cooldown" as const, cooldownSeconds, remainingSeconds: cooldownSeconds, readyAt: nowSeconds + cooldownSeconds },
      result,
    });
  }

  /* =======================================================
     SHOWDOWN EXECUTION

     Only the server-selected regular 5-minute Showdown or
     current Daily Showdown may run. The browser only sends
     the activity ID.
  ======================================================= */

  const currentShowdown =
    getRotatingActivity(
      ACTIVITIES.showdowns,
      SPECIAL_ACTIVITY_ROTATION_SECONDS,
      nowSeconds,
    );

  const currentDailyShowdown =
    getRotatingActivity(
      ACTIVITIES.daily.showdowns,
      DAILY_ROTATION_SECONDS,
      nowSeconds,
    );

  const selectedShowdown =
    currentDailyShowdown?.id === activityId
      ? currentDailyShowdown
      : currentShowdown?.id === activityId
        ? currentShowdown
        : null;

  const isDailyShowdown =
    currentDailyShowdown?.id === activityId;

  if (selectedShowdown) {
    const requestedWeaponSource =
      selectedShowdown.weapon_source;

    const validSource =
      isDailyShowdown
        ? DAILY_SHOWDOWN_SOURCES.has(
            requestedWeaponSource as ShowdownWeaponSource,
          )
        : REGULAR_SHOWDOWN_SOURCES.has(
            requestedWeaponSource as ShowdownWeaponSource,
          );

    if (!validSource) {
      return c.json(
        {
          authenticated: true,
          success: false,
          error:
            "Invalid Showdown weapon source.",
        },
        500,
      );
    }

    const encounters =
      selectedShowdown.encounters ?? [];

    if (encounters.length !== 3) {
      return c.json(
        {
          authenticated: true,
          success: false,
          error:
            "Invalid Showdown encounter configuration.",
        },
        500,
      );
    }

    const showdownActivity:
      ShowdownActivity = {
        id:
          selectedShowdown.id,

        name:
          selectedShowdown.name,

        type:
          isDailyShowdown
            ? "showdown"
            : "pinnacle",

        weapon_source:
          requestedWeaponSource as ShowdownWeaponSource,

        reward_table:
          isDailyShowdown
            ? "showdown"
            : "pinnacle",

        encounters,
      };


    /* =====================================================
       ENFORCE COOLDOWN / DAILY CHARGES
    ===================================================== */

    if (isDailyShowdown) {
      const chargeKey =
        getDailyShowdownChargeKey(
          nowSeconds,
        );

      const chargeRow =
        await c.env.DB
          .prepare(
            `SELECT timestamp
             FROM player_cooldowns
             WHERE user_id = ?
               AND activity = ?
             LIMIT 1`,
          )
          .bind(
            session.user_id,
            chargeKey,
          )
          .first<{
            timestamp: number;
          }>();

      const usedCharges = dailyChargeState(Number(chargeRow?.timestamp ?? 0), nowSeconds, DAILY_SHOWDOWN_MAX_CHARGES, c.env.DISCORDINY_ENV === "beta").used;

      if (
        usedCharges >=
        DAILY_SHOWDOWN_MAX_CHARGES
      ) {
        return c.json(
          {
            authenticated: true,
            success: false,

            error:
              "No Daily Showdown charges remain.",

            limit: {
              kind:
                "charges" as const,

              maxCharges:
                DAILY_SHOWDOWN_MAX_CHARGES,

              usedCharges,

              remainingCharges: 0,
            },
          },
          429,
        );
      }
    } else {
      const cooldownRow =
        await c.env.DB
          .prepare(
            `SELECT timestamp
             FROM player_cooldowns
             WHERE user_id = ?
               AND activity = ?
             LIMIT 1`,
          )
          .bind(
            session.user_id,
            SHOWDOWN_COOLDOWN_KEY,
          )
          .first<{
            timestamp: number;
          }>();

      const readyAt =
        Math.max(
          0,
          Number(
            cooldownRow?.timestamp ?? 0,
          ) || 0,
        );

      if (c.env.DISCORDINY_ENV !== "beta" && readyAt > nowSeconds) {
        return c.json(
          {
            authenticated: true,
            success: false,

            error:
              "Showdown is still on cooldown.",

            limit: {
              kind:
                "cooldown" as const,

              cooldownSeconds:
                (c.env.DISCORDINY_ENV === "beta" ? 0 : SHOWDOWN_COOLDOWN_SECONDS),

              remainingSeconds:
                readyAt - nowSeconds,

              readyAt,
            },
          },
          429,
        );
      }
    }


    /* =====================================================
       CURRENT LEVEL + POWER
    ===================================================== */

    const {
      calculateWeaponPower,
      calculateArmorPower,
      calculateArtifactPower,
      calculateLevelPower,
    } = await import(
      "./game/power"
    );

    const {
      getLevelProgress,
    } = await import(
      "./game/level"
    );

    const showdownWeapons =
      await c.env.DB
        .prepare(
          `SELECT
             player_weapons.weapon_name,
             player_weapons.masterwork,
             weapons.rarity
           FROM player_weapons
           LEFT JOIN weapons
             ON weapons.name =
                player_weapons.weapon_name
           WHERE player_weapons.user_id = ?`,
        )
        .bind(
          session.user_id,
        )
        .all<WeaponRow>();

    const showdownWeaponRows =
      showdownWeapons.results ?? [];

    const showdownArmor =
      await c.env.DB
        .prepare(
          `SELECT
             helmet,
             arms,
             chest,
             legs
           FROM player_armor
           WHERE user_id = ?
           LIMIT 1`,
        )
        .bind(
          session.user_id,
        )
        .first<ArmorRow>();

    const showdownArtifacts =
      await c.env.DB
        .prepare(
          `SELECT
             artifact_name,
             level
           FROM player_artifacts
           WHERE user_id = ?`,
        )
        .bind(
          session.user_id,
        )
        .all<ArtifactRow>();

    const showdownArtifactRows =
      showdownArtifacts.results ?? [];

    const showdownLevelProgress =
      getLevelProgress(
        Number(profile.exp) || 0,
      );

    const showdownPower =
      calculateWeaponPower(
        showdownWeaponRows,
      ) +
      calculateArmorPower(
        showdownArmor ?? null,
      ) +
      calculateArtifactPower(
        showdownArtifactRows,
      ) +
      calculateLevelPower(
        showdownLevelProgress.level,
      );


    /* =====================================================
       WEAPON POOL
    ===================================================== */

    const showdownWeaponCatalog =
      await c.env.DB
        .prepare(
          `SELECT
             name,
             rarity
           FROM weapons
           WHERE source = ?
           ORDER BY name`,
        )
        .bind(
          showdownActivity.weapon_source,
        )
        .all<{
          name: string;
          rarity: string | null;
        }>();

    const showdownOwnedWeaponNames =
      showdownWeaponRows.map(
        (weapon) =>
          weapon.weapon_name,
      );


    /* =====================================================
       RUN SHOWDOWN

       showdown.ts takes exactly:
         activity
         player
         weaponPool
    ===================================================== */

    const showdownResult =
      runShowdownActivity(
        showdownActivity,

        {
          level:
            showdownLevelProgress.level,

          power:
            showdownPower,

          ownedWeapons:
            showdownOwnedWeaponNames,
        },

        showdownWeaponCatalog.results ?? [],
      );
    if(c.env.DISCORDINY_ENV==="beta") delete showdownResult.rewards["Lumia Leaves"];


    /* =====================================================
       DATABASE WRITES
    ===================================================== */

    const showdownWrites:
      D1PreparedStatement[] = [];


    /* =====================================================
       CONSUME LIMIT
    ===================================================== */

    if (isDailyShowdown) {
      const chargeKey =
        getDailyShowdownChargeKey(
          nowSeconds,
        );

      showdownWrites.push(
        c.env.DB
          .prepare(
            `INSERT INTO player_cooldowns
              (
                user_id,
                activity,
                timestamp
              )
             VALUES (?, ?, ?)
             ON CONFLICT(user_id, activity)
             DO UPDATE SET timestamp = excluded.timestamp`,
          )
          .bind(
            session.user_id,
            chargeKey,
            spendDailyCharge(Number((await c.env.DB.prepare("SELECT timestamp FROM player_cooldowns WHERE user_id = ? AND activity = ?").bind(session.user_id, chargeKey).first<{ timestamp: number }>())?.timestamp ?? 0), nowSeconds, DAILY_SHOWDOWN_MAX_CHARGES, c.env.DISCORDINY_ENV === "beta"),
          ),
      );
    } else {
      showdownWrites.push(
        c.env.DB
          .prepare(
            `INSERT INTO player_cooldowns
              (
                user_id,
                activity,
                timestamp
              )
             VALUES (?, ?, ?)
             ON CONFLICT(user_id, activity)
             DO UPDATE SET
               timestamp =
                 excluded.timestamp`,
          )
          .bind(
            session.user_id,
            SHOWDOWN_COOLDOWN_KEY,

            nowSeconds +
              (c.env.DISCORDINY_ENV === "beta" ? 0 : SHOWDOWN_COOLDOWN_SECONDS),
          ),
      );
    }


    /* =====================================================
       REWARDS
    ===================================================== */

    const showdownCurrencies =
      new Set([
        "Glimmer",
        "Lumia Leaves",
        "Pinnacle Cipher",
      ]);

    const showdownUpgradeMaterials =
      new Set([
        "Enhancement Prism",
        "Ascendant Shard",
      ]);

    for (
      const [
        rewardName,
        rawAmount,
      ] of Object.entries(
        showdownResult.rewards,
      )
    ) {
      const amount =
        Math.trunc(
          rawAmount,
        );

      if (
        !Number.isFinite(amount) ||
        amount <= 0
      ) {
        continue;
      }

      if (
        showdownCurrencies.has(
          rewardName,
        )
      ) {
        showdownWrites.push(
          c.env.DB
            .prepare(
              `INSERT INTO player_currencies
                (
                  user_id,
                  currency_name,
                  amount
                )
               VALUES (?, ?, ?)
               ON CONFLICT(
                 user_id,
                 currency_name
               )
               DO UPDATE SET
                 amount =
                   player_currencies.amount +
                   excluded.amount`,
            )
            .bind(
              session.user_id,
              rewardName,
              amount,
            ),
        );

        continue;
      }

      if (
        showdownUpgradeMaterials.has(
          rewardName,
        )
      ) {
        showdownWrites.push(
          c.env.DB
            .prepare(
              `INSERT INTO player_upgrade_materials
                (
                  user_id,
                  material_name,
                  amount
                )
               VALUES (?, ?, ?)
               ON CONFLICT(
                 user_id,
                 material_name
               )
               DO UPDATE SET
                 amount =
                   player_upgrade_materials.amount +
                   excluded.amount`,
            )
            .bind(
              session.user_id,
              rewardName,
              amount,
            ),
        );
      }
    }


    /* =====================================================
       XP
    ===================================================== */

    if (
      showdownResult.xp > 0
    ) {
      showdownWrites.push(
        c.env.DB
          .prepare(
            `UPDATE player_profiles
             SET
               exp = exp + ?,
               updated_at =
                 CURRENT_TIMESTAMP
             WHERE user_id = ?`,
          )
          .bind(
            showdownResult.xp,
            session.user_id,
          ),
      );
    }


    /* =====================================================
       WEAPON
    ===================================================== */

    if (
      showdownResult.weapon.dropped &&
      showdownResult.weapon.name
    ) {
      showdownWrites.push(
        c.env.DB
          .prepare(
            `INSERT INTO player_weapons
              (
                user_id,
                weapon_name,
                masterwork
              )
             VALUES (?, ?, 0)
             ON CONFLICT(
               user_id,
               weapon_name
             )
             DO NOTHING`,
          )
          .bind(
            session.user_id,
            showdownResult.weapon.name,
          ),
      );
    }


    /* =====================================================
       GLOBAL ACTIVITY FEED
    ===================================================== */

    showdownWrites.push(
      c.env.DB
        .prepare(
          `INSERT INTO global_activity_feed
            (
              user_id,
              activity_name,
              activity_type,
              result,
              weapon_name,
              weapon_adept
            )
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          session.user_id,

          showdownActivity.name,

          isDailyShowdown
            ? "daily_showdown"
            : "showdown",

          showdownResult.fullClear
            ? "CLEAR"
            : "WIPE",

          showdownResult.weapon.dropped
            ? showdownResult.weapon.name
            : null,

          showdownResult.weapon.dropped &&
          showdownResult.weapon.adept
            ? 1
            : 0,
        ),
    );


    /* =====================================================
       COMMIT
    ===================================================== */

    await c.env.DB.batch(
      showdownWrites,
    );


    /* =====================================================
       RESPONSE LIMIT
    ===================================================== */

    let showdownLimit:
      | {
          kind: "charges";
          maxCharges: number;
          usedCharges: number;
          remainingCharges: number;
        }
      | {
          kind: "cooldown";
          cooldownSeconds: number;
          remainingSeconds: number;
          readyAt: number;
        };

    if (isDailyShowdown) {
      const chargeKey =
        getDailyShowdownChargeKey(
          nowSeconds,
        );

      const chargeRow =
        await c.env.DB
          .prepare(
            `SELECT timestamp
             FROM player_cooldowns
             WHERE user_id = ?
               AND activity = ?
             LIMIT 1`,
          )
          .bind(
            session.user_id,
            chargeKey,
          )
          .first<{
            timestamp: number;
          }>();

      const usedCharges = dailyChargeState(Number(chargeRow?.timestamp ?? 0), nowSeconds, DAILY_SHOWDOWN_MAX_CHARGES, c.env.DISCORDINY_ENV === "beta").used;

      showdownLimit = {
        kind: "charges",

        maxCharges:
          DAILY_SHOWDOWN_MAX_CHARGES,

        usedCharges,

        remainingCharges:
          Math.max(
            0,

            DAILY_SHOWDOWN_MAX_CHARGES -
              usedCharges,
          ),
      };
    } else {
      const readyAt =
        nowSeconds +
        (c.env.DISCORDINY_ENV === "beta" ? 0 : SHOWDOWN_COOLDOWN_SECONDS);

      showdownLimit = {
        kind: "cooldown",

        cooldownSeconds:
          (c.env.DISCORDINY_ENV === "beta" ? 0 : SHOWDOWN_COOLDOWN_SECONDS),

        remainingSeconds:
          (c.env.DISCORDINY_ENV === "beta" ? 0 : SHOWDOWN_COOLDOWN_SECONDS),

        readyAt,
      };
    }


    /* =====================================================
       RETURN
    ===================================================== */

    return c.json({
      authenticated: true,
      success: true,

      player: {
        name:
          session.global_name ||
          session.username,

        level:
          showdownLevelProgress.level,

        power:
          showdownPower,
      },

      limit:
        showdownLimit,

      result:
        showdownResult,
    });
  }



  /* =======================================================
     CRAWL EXECUTION
  ======================================================= */

  const currentCrawl =
    getRotatingActivity(
      ACTIVITIES.crawls,
      SPECIAL_ACTIVITY_ROTATION_SECONDS,
      nowSeconds,
    );

  if (
    currentCrawl?.id ===
    activityId
  ) {
    if (
      !currentCrawl.weapon_source ||
      !currentCrawl.encounters ||
      currentCrawl.encounters.length === 0
    ) {
      return c.json(
        {
          error:
            "Crawl configuration is incomplete.",
        },
        500,
      );
    }

    const crawlSource =
      currentCrawl.weapon_source as
        CrawlWeaponSource;

    if (
      crawlSource !== "coil" &&
      crawlSource !== "contest" &&
      crawlSource !== "nether"
    ) {
      return c.json(
        {
          error:
            "Crawl weapon source is invalid.",
        },
        500,
      );
    }

    /*
     * A player may not start another Crawl while an
     * unresolved secret from a previous run is still
     * active.
     */
    const activePending =
      await c.env.DB
        .prepare(
          `SELECT
             run_id,
             expires_at
           FROM pending_crawl_runs
           WHERE user_id = ?
             AND resolved = 0
             AND expires_at >= ?
           ORDER BY created_at DESC
           LIMIT 1`,
        )
        .bind(
          session.user_id,
          nowSeconds,
        )
        .first<{
          run_id: string;
          expires_at: number;
        }>();

    if (activePending) {
      return c.json(
        {
          error:
            "A Crawl secret is already waiting to be resolved.",

          pendingRunId:
            activePending.run_id,

          expiresAt:
            activePending.expires_at,
        },
        409,
      );
    }

    /*
     * Old resolved/expired rows are transient state
     * and can be discarded before a new run.
     */
    await c.env.DB
      .prepare(
        `DELETE FROM pending_crawl_runs
         WHERE user_id = ?
           AND (
             resolved <> 0
             OR expires_at < ?
           )`,
      )
      .bind(
        session.user_id,
        nowSeconds,
      )
      .run();

    const cooldown =
      await c.env.DB
        .prepare(
          `SELECT timestamp
           FROM player_cooldowns
           WHERE user_id = ?
             AND activity = ?
           LIMIT 1`,
        )
        .bind(
          session.user_id,
          CRAWL_COOLDOWN_KEY,
        )
        .first<{
          timestamp: number;
        }>();

    const readyAt =
      Number(
        cooldown?.timestamp ?? 0,
      );

    if (
      Number.isFinite(readyAt) &&
      readyAt > nowSeconds &&
      c.env.DISCORDINY_ENV !== "beta"
    ) {
      return c.json(
        {
          error:
            "Crawl is on cooldown.",

          limit: {
            kind:
              "cooldown" as const,

            cooldownSeconds:
              (c.env.DISCORDINY_ENV === "beta" ? 0 : CRAWL_COOLDOWN_SECONDS),

            remainingSeconds:
              Math.max(
                0,
                readyAt - nowSeconds,
              ),

            readyAt,
          },
        },
        429,
      );
    }

    const crawlActivity:
      CrawlActivity = {
        id:
          currentCrawl.id,

        name:
          currentCrawl.name,

        weaponSource:
          crawlSource,

        encounters:
          currentCrawl.encounters,
      };

    /*
     * All encounter reward RNG and secret RNG happen
     * once, on the Worker.
     */
    const initialRun =
      runCrawl(
        crawlActivity,
      );

    const nextReadyAt =
      nowSeconds +
      (c.env.DISCORDINY_ENV === "beta" ? 0 : CRAWL_COOLDOWN_SECONDS);

    const cooldownWrite =
      c.env.DB
        .prepare(
          `INSERT INTO player_cooldowns
            (
              user_id,
              activity,
              timestamp
            )
           VALUES (?, ?, ?)
           ON CONFLICT(
             user_id,
             activity
           )
           DO UPDATE SET
             timestamp =
               excluded.timestamp`,
        )
        .bind(
          session.user_id,
          CRAWL_COOLDOWN_KEY,
          nextReadyAt,
        );

    /*
     * SECRET PROC
     *
     * Do not persist rewards yet. Store the private
     * run in D1 and return only the sanitized public
     * challenge.
     */
    if (
      initialRun.secret.triggered &&
      initialRun.secret.challenge
    ) {
      const runId =
        crypto.randomUUID();

      const expiresAt =
        nowSeconds +
        initialRun.secret.timeoutSeconds +
        (crawlSource === "coil" || crawlSource === "contest" ? 12 : 0);

      await c.env.DB.batch([
        cooldownWrite,

        c.env.DB
          .prepare(
            `INSERT INTO pending_crawl_runs
              (
                run_id,
                user_id,
                activity_id,
                activity_name,
                weapon_source,
                run_data,
                created_at,
                expires_at,
                resolved
              )
             VALUES (
               ?,
               ?,
               ?,
               ?,
               ?,
               ?,
               ?,
               ?,
               0
             )`,
          )
          .bind(
            runId,
            session.user_id,
            currentCrawl.id,
            currentCrawl.name,
            crawlSource,
            JSON.stringify(
              initialRun,
            ),
            nowSeconds,
            expiresAt,
          ),
      ]);

      return c.json({
        authenticated: true,
        success: true,

        player: {
          name:
            session.global_name ||
            session.username,

          level:
            profile.level,
        },

        limit: {
          kind:
            "cooldown" as const,

          cooldownSeconds:
            (c.env.DISCORDINY_ENV === "beta" ? 0 : CRAWL_COOLDOWN_SECONDS),

          remainingSeconds:
            (c.env.DISCORDINY_ENV === "beta" ? 0 : CRAWL_COOLDOWN_SECONDS),

          readyAt:
            nextReadyAt,
        },

        pendingSecret: true,

        runId,

        expiresAt,

        result:
          getPublicCrawlRun(
            initialRun,
          ),
      });
    }

    /*
     * NO SECRET
     *
     * The run can be finalized immediately.
     */
    const catalog =
      await c.env.DB
        .prepare(
          `SELECT
             name,
             emoji_id,
             rarity
           FROM weapons
           WHERE source = ?
           ORDER BY name`,
        )
        .bind(
          crawlSource,
        )
        .all<CrawlWeaponCatalogEntry>();

    const owned =
      await c.env.DB
        .prepare(
          `SELECT weapon_name
           FROM player_weapons
           WHERE user_id = ?`,
        )
        .bind(
          session.user_id,
        )
        .all<{
          weapon_name: string;
        }>();

    const ownedWeaponNames =
      (owned.results ?? [])
        .map(
          (row) =>
            row.weapon_name,
        );

    const finalResult =
      finalizeCrawlWithoutSecret(
        initialRun,
        catalog.results ?? [],
        ownedWeaponNames,
      );

    if(c.env.DISCORDINY_ENV==="beta") delete finalResult.rewards["Lumia Leaves"];
    const writes =
      buildCrawlFinalWrites(
        c.env.DB,
        session.user_id,
        finalResult,
      );

    writes.unshift(
      cooldownWrite,
    );

    await c.env.DB.batch(
      writes,
    );

    return c.json({
      authenticated: true,
      success: true,

      player: {
        name:
          session.global_name ||
          session.username,

        level:
          profile.level,
      },

      limit: {
        kind:
          "cooldown" as const,

        cooldownSeconds:
          (c.env.DISCORDINY_ENV === "beta" ? 0 : CRAWL_COOLDOWN_SECONDS),

        remainingSeconds:
          (c.env.DISCORDINY_ENV === "beta" ? 0 : CRAWL_COOLDOWN_SECONDS),

        readyAt:
          nextReadyAt,
      },

      pendingSecret: false,

      result:
        getPublicCrawlRun(
          finalResult,
        ),
    });
  }


  let activity:
    ActivityEntry | null = null;

  let activityScope:
    "regular" | "daily" | null = null;

  const regularRaid =
    ACTIVITIES.raids[
      activityId as keyof typeof ACTIVITIES.raids
    ];

  if (
    regularRaid &&
    (c.env.DISCORDINY_ENV === "beta" || regularRaid.destination === profile.zone)
  ) {
    activity =
      makeActivityEntry(
        activityId,
        regularRaid,
      );

    activityScope = "regular";
  }

  if (!activity) {
    const regularDungeon =
      ACTIVITIES.dungeons[
        activityId as keyof typeof ACTIVITIES.dungeons
      ];

    if (
      regularDungeon &&
      (c.env.DISCORDINY_ENV === "beta" || regularDungeon.destination === profile.zone)
    ) {
      activity =
        makeActivityEntry(
          activityId,
          regularDungeon,
        );

      activityScope = "regular";
    }
  }

  if (!activity && c.env.DISCORDINY_ENV === "beta") {
    const entry = ACTIVITIES.daily.raids[activityId as keyof typeof ACTIVITIES.daily.raids] ??
      ACTIVITIES.daily.dungeons[activityId as keyof typeof ACTIVITIES.daily.dungeons];
    if (entry) {
      activity = makeActivityEntry(activityId, entry);
      activityScope = "regular";
    }
  }

  if (!activity) {
    const dailyRaid =
      getRotatingActivity(
        ACTIVITIES.daily.raids,
        DAILY_ROTATION_SECONDS,
        nowSeconds,
      );

    if (
      dailyRaid?.id === activityId
    ) {
      activity = dailyRaid;
      activityScope = "daily";
    }
  }

  if (!activity) {
    const dailyDungeon =
      getRotatingActivity(
        ACTIVITIES.daily.dungeons,
        DAILY_ROTATION_SECONDS,
        nowSeconds,
      );

    if (
      dailyDungeon?.id === activityId
    ) {
      activity = dailyDungeon;
      activityScope = "daily";
    }
  }

  if (!activity) {
    return c.json(
      {
        error:
          "That raid or dungeon is not currently available.",
      },
      400,
    );
  }

  if (
    activity.type !== "raid" &&
    activity.type !== "dungeon"
  ) {
    return c.json(
      {
        error:
          "Activity is not a raid or dungeon.",
      },
      400,
    );
  }

  if (
    !activity.weapon_source ||
    !activity.reward_table ||
    !activity.encounters ||
    activity.encounters.length === 0
  ) {
    return c.json(
      {
        error:
          "Activity configuration is incomplete.",
      },
      500,
    );
  }

  if (!activityScope) {
    return c.json(
      {
        error:
          "Activity scope could not be resolved.",
      },
      500,
    );
  }

  // Raid/dungeon timers are checked on the Worker, not just in React.
  // A pending run is tied to the authenticated player and activity.
  const runDurationSeconds = c.env.DISCORDINY_ENV === "beta" ? 0 : (activity.type === "raid" ? 60 : 30);
  const betaSlots=c.env.DISCORDINY_ENV === "beta";
  const pendingPrefix = betaSlots ? `__endgame_v4_${activity.type}_` : "__endgame_pending_";
  const pendingRunKey = `${pendingPrefix}${activity.id}`;
  if (body.phase === "start") {
    // Atomically reserve a single raid/dungeon run across all destinations and scopes.
    await c.env.DB.prepare(
      "DELETE FROM player_cooldowns WHERE user_id = ? AND activity GLOB ? AND timestamp < ?"
    ).bind(session.user_id, pendingPrefix+"*", nowSeconds - 86460).run();
    await c.env.DB.prepare(
      "INSERT INTO player_cooldowns (user_id, activity, timestamp) SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM player_cooldowns WHERE user_id = ? AND activity GLOB ?) < ? ON CONFLICT(user_id, activity) DO NOTHING"
    ).bind(session.user_id, pendingRunKey, nowSeconds, session.user_id, pendingPrefix+"*",betaSlots?2:1).run();
    const existing = await c.env.DB.prepare(
      "SELECT activity, timestamp FROM player_cooldowns WHERE user_id = ? AND activity = ? LIMIT 1"
    ).bind(session.user_id,pendingRunKey).first<{ activity: string; timestamp: number }>();
    if (!existing || existing.activity !== pendingRunKey) {
      return c.json({ success: false, error: "All slots for this activity type are occupied." }, 409);
    }
    const startedAt = Number(existing.timestamp);
    return c.json({
      success: true, startedAt,
      durationSeconds: runDurationSeconds,
      remainingSeconds: Math.max(0, runDurationSeconds - (nowSeconds - startedAt)),
    });
  }
  const pendingRun = await c.env.DB.prepare(
    `SELECT timestamp FROM player_cooldowns WHERE user_id = ? AND activity = ? LIMIT 1`,
  ).bind(session.user_id, pendingRunKey).first<{ timestamp: number }>();
  const startedAt = Number(pendingRun?.timestamp ?? 0);
  if (!startedAt || nowSeconds - startedAt < runDurationSeconds) {
    return c.json({ success: false, error: "Activity is still in progress.",
      remainingSeconds: Math.max(0, runDurationSeconds - (nowSeconds - startedAt)) }, 409);
  }

  /* =======================================================
     ENDGAME LIMIT ENFORCEMENT

     This happens before RNG, rewards, XP, weapon rolls, or
     feed writes. React cannot bypass these limits by calling
     the run endpoint directly.
  ======================================================= */

  let endgameStateWrite:
    D1PreparedStatement | null = null;

  if (activityScope === "daily") {
    const chargeKey =
      getDailyEndgameChargeKey(
        activity.type as
          | "raid"
          | "dungeon",
        nowSeconds,
      );

    const chargeRow =
      await c.env.DB
        .prepare(
          `SELECT timestamp
           FROM player_cooldowns
           WHERE user_id = ?
             AND activity = ?
           LIMIT 1`,
        )
        .bind(
          session.user_id,
          chargeKey,
        )
        .first<{
          timestamp: number;
        }>();

    const usedCharges = dailyChargeState(Number(chargeRow?.timestamp ?? 0), nowSeconds, ENDGAME_DAILY_MAX_CHARGES, c.env.DISCORDINY_ENV === "beta").used;

    if (
      usedCharges >=
      ENDGAME_DAILY_MAX_CHARGES
    ) {
      return c.json(
        {
          authenticated: true,
          success: false,

          error:
            `No Daily ${activity.type === "raid" ? "Raid" : "Dungeon"} charges remain.`,

          limit: {
            kind: "charges",
            maxCharges:
              ENDGAME_DAILY_MAX_CHARGES,
            remainingCharges: 0,
          },
        },
        429,
      );
    }

    endgameStateWrite =
      c.env.DB
        .prepare(
          `INSERT INTO player_cooldowns
            (
              user_id,
              activity,
              timestamp
            )
           VALUES (?, ?, ?)
           ON CONFLICT(user_id, activity)
           DO UPDATE SET timestamp = excluded.timestamp`,
        )
        .bind(
          session.user_id,
          chargeKey,
          spendDailyCharge(Number(chargeRow?.timestamp ?? 0), nowSeconds, ENDGAME_DAILY_MAX_CHARGES, c.env.DISCORDINY_ENV === "beta"),
        );
  } else {
    const cooldownSeconds =
      activity.type === "raid"
        ? (c.env.DISCORDINY_ENV === "beta" ? 0 : ENDGAME_RAID_COOLDOWN_SECONDS)
        : (c.env.DISCORDINY_ENV === "beta" ? 0 : ENDGAME_DUNGEON_COOLDOWN_SECONDS);

    const cooldownKey =
      activity.type === "raid"
        ? ENDGAME_RAID_COOLDOWN_KEY
        : ENDGAME_DUNGEON_COOLDOWN_KEY;

    const cooldownRow =
      await c.env.DB
        .prepare(
          `SELECT timestamp
           FROM player_cooldowns
           WHERE user_id = ?
             AND activity = ?
           LIMIT 1`,
        )
        .bind(
          session.user_id,
          cooldownKey,
        )
        .first<{
          timestamp: number;
        }>();

    const readyAt =
      Number(
        cooldownRow?.timestamp ?? 0,
      ) || 0;

    const remainingSeconds =
      Math.max(
        0,
        readyAt - nowSeconds,
      );

    if (remainingSeconds > 0) {
      return c.json(
        {
          authenticated: true,
          success: false,

          error:
            `${activity.type === "raid" ? "Raid" : "Dungeon"} is on cooldown.`,

          limit: {
            kind: "cooldown",
            cooldownSeconds,
            remainingSeconds,
            readyAt,
          },
        },
        429,
      );
    }

    const nextReadyAt =
      nowSeconds + cooldownSeconds;

    endgameStateWrite =
      c.env.DB
        .prepare(
          `INSERT INTO player_cooldowns
            (
              user_id,
              activity,
              timestamp
            )
           VALUES (?, ?, ?)
           ON CONFLICT(user_id, activity)
           DO UPDATE SET
             timestamp = excluded.timestamp`,
        )
        .bind(
          session.user_id,
          cooldownKey,
          nextReadyAt,
        );
  }

  /* =======================================================
     CALCULATE CURRENT POWER

     Never trust Power sent by React.
  ======================================================= */

  const {
    calculateWeaponPower,
    calculateArmorPower,
    calculateArtifactPower,
    calculateLevelPower,
  } = await import("./game/power");

  const {
    getLevelProgress,
  } = await import("./game/level");

  const playerWeapons =
    await c.env.DB
      .prepare(
        `SELECT
           player_weapons.weapon_name,
           player_weapons.masterwork,
           weapons.rarity
         FROM player_weapons
         LEFT JOIN weapons
           ON weapons.name =
              player_weapons.weapon_name
         WHERE player_weapons.user_id = ?`,
      )
      .bind(session.user_id)
      .all<WeaponRow>();

  const weaponRows =
    playerWeapons.results ?? [];

  const armor =
    await c.env.DB
      .prepare(
        `SELECT
           helmet,
           arms,
           chest,
           legs
         FROM player_armor
         WHERE user_id = ?
         LIMIT 1`,
      )
      .bind(session.user_id)
      .first<ArmorRow>();

  const artifacts =
    await c.env.DB
      .prepare(
        `SELECT
           artifact_name,
           level
         FROM player_artifacts
         WHERE user_id = ?`,
      )
      .bind(session.user_id)
      .all<ArtifactRow>();

  const artifactRows =
    artifacts.results ?? [];

  const levelProgress =
    getLevelProgress(
      Number(profile.exp) || 0,
    );

  const calculatedPower =
    calculateWeaponPower(
      weaponRows,
    ) +
    calculateArmorPower(
      armor ?? null,
    ) +
    calculateArtifactPower(
      artifactRows,
    ) +
    calculateLevelPower(
      levelProgress.level,
    );

  /* =======================================================
     PLAYER WEAPON STATS
  ======================================================= */

  const statsRow =
    await c.env.DB
      .prepare(
        `SELECT stats
         FROM player_stats
         WHERE user_id = ?
         LIMIT 1`,
      )
      .bind(session.user_id)
      .first<{
        stats: string;
      }>();

  let weaponStats:
    WeaponStats = {};

  if (statsRow?.stats) {
    try {
      const parsed =
        JSON.parse(
          statsRow.stats,
        ) as {
          weapons?: WeaponStats;
        };

      if (
        parsed.weapons &&
        typeof parsed.weapons === "object"
      ) {
        weaponStats =
          parsed.weapons;
      }
    } catch {
      weaponStats = {};
    }
  }

  /* =======================================================
     WEAPON POOL
  ======================================================= */

  const weaponCatalog =
    await c.env.DB
      .prepare(
        `SELECT
           name,
           emoji_id,
           rarity
         FROM weapons
         WHERE source = ?
         ORDER BY name`,
      )
      .bind(
        activity.weapon_source,
      )
      .all<{
        name: string;
        emoji_id: string | null;
        rarity: string | null;
      }>();

  const ownedWeaponNames =
    weaponRows.map(
      (weapon) =>
        weapon.weapon_name,
    );

  /* =======================================================
     RUN ACTIVITY

     All RNG happens here, on the Worker.
  ======================================================= */

  const result =
    runEndgameActivity(
      {
        id: activity.id,
        name: activity.name,

        type:
          activity.type as
            | "raid"
            | "dungeon",

        destination:
          activity.destination,

        weapon_source:
          activity.weapon_source,

        reward_table:
          activity.reward_table as
            | "raid"
            | "dungeon",

        unique_material:
          activity.unique_material,

        encounters:
          activity.encounters,
      } satisfies EndgameActivity,

      {
        level:
          levelProgress.level,

        power:
          calculatedPower,

        weaponStats,

        ownedWeapons:
          ownedWeaponNames,
      },

      weaponCatalog.results ?? [],
      c.env.DISCORDINY_ENV === "beta",
    );

  // Beta economy: 60% distributed across encounters, 40% for full completion.
  if (c.env.DISCORDINY_ENV === "beta") {
    const budget: Record<string,number> = activity.type === "raid"
      ? {"Glimmer":25000,"Synthweave":1000,"Spoils of Conquest":10000,"Enhancement Core":75,"Enhancement Prism":50}
      : {"Glimmer":40000,"Armor Plating":6000,"Synthweave":8000,"Enhancement Core":50,"Enhancement Prism":25};
    for (const key of Object.keys(result.rewards)) delete result.rewards[key];
    for (const encounter of result.encounters) {
      for (const key of Object.keys(encounter.rewards)) delete encounter.rewards[key];
      for (const [key,total] of Object.entries(budget)) {
        const n=Math.max(1,result.totalEncounters);
        const portion=Math.floor(total*.6*(encounter.index+1)/n)-Math.floor(total*.6*encounter.index/n);
        const amount=(encounter.cleared?portion:0)+(result.fullClear && encounter.index===n-1 ? total-Math.floor(total*.6):0);
        if(amount>0){encounter.rewards[key]=amount;result.rewards[key]=(result.rewards[key]??0)+amount;}
      }
    }
    result.xp=result.fullClear?(activity.type==="raid"?75000:30000):0;
  }

  // Determine featured status at the server-recorded start, including runs crossing reset.
  if (c.env.DISCORDINY_ENV === "beta") {
    const pool = activity.type === "raid" ? {...ACTIVITIES.raids, ...ACTIVITIES.daily.raids} : {...ACTIVITIES.dungeons, ...ACTIVITIES.daily.dungeons};
    if (getFeaturedEndgame(pool, startedAt).some(entry => entry.id === activity.id)) {
      for (const name of Object.keys(result.rewards)) result.rewards[name] *= 2;
      for (const encounter of result.encounters) {
        for (const name of Object.keys(encounter.rewards)) encounter.rewards[name] *= 2;
      }
    }
  }

  /* =======================================================
     BUILD DATABASE WRITES
  ======================================================= */

  const writes:
    D1PreparedStatement[] = [];

  if (c.env.DISCORDINY_ENV === "beta" && result.fullClear) {
    await ensurePinnacleTables(c.env.DB);
    writes.push(c.env.DB.prepare("INSERT OR IGNORE INTO pinnacle_clears_reset1(user_id,day,kind,activity_id) VALUES(?,?,?,?)").bind(session.user_id,Math.floor(Date.now()/86400000),activity.type,activity.id));
  }

  if (endgameStateWrite) {
    writes.push(
      endgameStateWrite,
    );
  }
  writes.push(c.env.DB.prepare(
    `DELETE FROM player_cooldowns WHERE user_id = ? AND activity = ? AND timestamp = ?`,
  ).bind(session.user_id, pendingRunKey, startedAt));

  const currencyNames =
    new Set([
      "Glimmer",
      "Lumia Leaves",
      "Spoils of Conquest",
      "Synthweave",
      "Armor Plating",
    ]);

  const upgradeMaterialNames =
    new Set([
      "Enhancement Core",
      "Enhancement Prism",
      "Ascendant Shard",
    ]);

  for (
    const [rewardName, amount]
    of Object.entries(
      result.rewards,
    )
  ) {
    if (
      !Number.isFinite(amount) ||
      amount <= 0
    ) {
      continue;
    }

    if (
      currencyNames.has(
        rewardName,
      )
    ) {
      writes.push(
        c.env.DB
          .prepare(
            `INSERT INTO player_currencies
              (
                user_id,
                currency_name,
                amount
              )
             VALUES (?, ?, ?)
             ON CONFLICT(
               user_id,
               currency_name
             )
             DO UPDATE SET
               amount =
                 player_currencies.amount
                 + excluded.amount`,
          )
          .bind(
            session.user_id,
            rewardName,
            Math.trunc(amount),
          ),
      );

      continue;
    }

    if (
      upgradeMaterialNames.has(
        rewardName,
      )
    ) {
      writes.push(
        c.env.DB
          .prepare(
            `INSERT INTO player_upgrade_materials
              (
                user_id,
                material_name,
                amount
              )
             VALUES (?, ?, ?)
             ON CONFLICT(
               user_id,
               material_name
             )
             DO UPDATE SET
               amount =
                 player_upgrade_materials.amount
                 + excluded.amount`,
          )
          .bind(
            session.user_id,
            rewardName,
            Math.trunc(amount),
          ),
      );

      continue;
    }


  }

  /* =======================================================
     XP
  ======================================================= */

  if (result.xp > 0) {
    writes.push(
      c.env.DB
        .prepare(
          `UPDATE player_profiles
           SET
             exp = exp + ?,
             updated_at =
               CURRENT_TIMESTAMP
           WHERE user_id = ?`,
        )
        .bind(
          result.xp,
          session.user_id,
        ),
    );
  }

  /* =======================================================
     WEAPON DROP
  ======================================================= */

  if (
    result.weapon.dropped &&
    result.weapon.name
  ) {
    writes.push(
      c.env.DB
        .prepare(
          `INSERT INTO player_weapons
            (
              user_id,
              weapon_name,
              masterwork
            )
           VALUES (?, ?, 0)
           ON CONFLICT(
             user_id,
             weapon_name
           )
           DO NOTHING`,
        )
        .bind(
          session.user_id,
          result.weapon.name,
        ),
    );
  }

  /* =======================================================
     GLOBAL ACTIVITY FEED

     PUBLIC DATA:
       player
       activity
       CLEAR / WIPE
       optional weapon

     NO XP / currencies / materials.
  ======================================================= */

  writes.push(
    c.env.DB
      .prepare(
        `INSERT INTO global_activity_feed
          (
            user_id,
            activity_name,
            activity_type,
            result,
            weapon_name,
            weapon_adept
          )
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        session.user_id,
        activity.name,
        activity.type,
        result.fullClear
          ? "CLEAR"
          : "WIPE",
        result.weapon.dropped
          ? result.weapon.name
          : null,
        result.weapon.adept
          ? 1
          : 0,
      ),
  );

  /* =======================================================
     COMMIT

     D1 batch executes the activity's writes together.
  ======================================================= */

  if (writes.length > 0) {
    await c.env.DB.batch(
      writes,
    );
  }

  /* =======================================================
     RESPONSE

     This complete result is private to the player and is
     what our animated activity popup will play through.
  ======================================================= */

  return c.json({
    authenticated: true,
    success: true,

    player: {
      name:
        session.global_name ||
        session.username,

      power:
        calculatedPower,

      level:
        levelProgress.level,
    },

    limit:
      activityScope === "daily"
        ? {
            kind: "charges" as const,
            maxCharges:
              ENDGAME_DAILY_MAX_CHARGES,
          }
        : {
            kind: "cooldown" as const,
            cooldownSeconds:
              activity.type === "raid"
                ? (c.env.DISCORDINY_ENV === "beta" ? 0 : ENDGAME_RAID_COOLDOWN_SECONDS)
                : (c.env.DISCORDINY_ENV === "beta" ? 0 : ENDGAME_DUNGEON_COOLDOWN_SECONDS),
          },

    result,
  });
});


/* =========================================================
   GAME - GLOBAL ACTIVITY FEED
========================================================= */

app.post("/api/game/pinnacle/claim", async (c) => {
  if (c.env.DISCORDINY_ENV !== "beta") return c.json({error:"Unavailable"},404);
  const sessionId = getCookie(c, SESSION_COOKIE, "host");
  if (!sessionId) return c.json({error:"Not authenticated"},401);
  const session = await c.env.DB.prepare("SELECT user_id FROM sessions WHERE id=? AND expires_at>?").bind(sessionId,new Date().toISOString()).first<{user_id:number}>();
  if (!session) return c.json({error:"Not authenticated"},401);
  const body = await c.req.json<{day:number;kind:string}>().catch(()=>null);
  if (!body || !Number.isInteger(body.day) || body.day > Math.floor(Date.now()/86400000) || !["raid","dungeon"].includes(body.kind)) return c.json({error:"Invalid cache"},400);
  const db=c.env.DB, user=session.user_id, day=body.day, kind=body.kind;
  await ensurePinnacleTables(db);
  const pool = kind==="raid" ? {...ACTIVITIES.raids,...ACTIVITIES.daily.raids} : {...ACTIVITIES.dungeons,...ACTIVITIES.daily.dungeons};
  const sources = [...new Set(Object.values(pool).map(a=>a.weapon_source))];
  const featured = new Set(getFeaturedEndgame(pool,day*86400).map(a=>a.weapon_source));
  const candidates = await db.prepare("SELECT name,source FROM weapons WHERE source IN ("+sources.map(()=>"?").join(",")+") AND LOWER(TRIM(COALESCE(rarity,'')))='legendary' AND LOWER(name) NOT LIKE '%(adept)' AND NOT EXISTS (SELECT 1 FROM player_weapons p WHERE p.user_id=? AND p.weapon_name=weapons.name)").bind(...sources,user).all<{name:string;source:string}>();
  const all=candidates.results??[], preferred=all.filter(w=>featured.has(w.source)), eligible=preferred.length?preferred:all;
  const weapon=eligible.length?eligible[Math.floor(Math.random()*eligible.length)]:null;
  const leaves=(kind==="raid"?500:250)*(weapon?1:2);
  const token=crypto.randomUUID();
  const guard="EXISTS(SELECT 1 FROM pinnacle_claims_reset1 WHERE user_id=? AND day=? AND kind=? AND token=?)";
  const args=[user,day,kind,token] as const;
  const writes=[db.prepare("INSERT OR IGNORE INTO pinnacle_claims_reset1(user_id,day,kind,token) SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM pinnacle_clears_reset1 WHERE user_id=? AND day=? AND kind=?)>=3").bind(...args,user,day,kind),
    db.prepare("INSERT INTO player_currencies(user_id,currency_name,amount) SELECT ?,'Lumia Leaves',? WHERE "+guard+" ON CONFLICT(user_id,currency_name) DO UPDATE SET amount=amount+excluded.amount").bind(user,leaves,...args)];
  const roll = (min:number,max:number) => min+Math.floor(Math.random()*(max-min+1));
  const bonus: Record<string,number> = kind==="raid"?{"Spoils of Conquest":roll(20000,30000),"Glimmer":roll(40000,60000)}:{"Armor Plating":roll(12000,18000),"Synthweave":roll(16000,24000),"Glimmer":roll(80000,120000)};
  const xp=kind==="raid"?roll(120000,180000):0;
  for(const [name,amount] of Object.entries(bonus)) writes.push(db.prepare("INSERT INTO player_currencies(user_id,currency_name,amount) SELECT ?,?,? WHERE "+guard+" ON CONFLICT(user_id,currency_name) DO UPDATE SET amount=amount+excluded.amount").bind(user,name,amount,...args));
  if(kind==="raid") writes.push(db.prepare("UPDATE player_profiles SET exp=exp+? WHERE user_id=? AND "+guard).bind(xp,user,...args));
  if (weapon) writes.push(db.prepare("INSERT OR IGNORE INTO player_weapons(user_id,weapon_name,masterwork) SELECT ?,?,0 WHERE "+guard).bind(user,weapon.name,...args));
  if(weapon) writes.push(db.prepare("INSERT INTO global_activity_feed(user_id,activity_name,activity_type,result,weapon_name,weapon_adept) SELECT ?,?,?,'DROP',?,0 WHERE "+guard).bind(user,kind==="raid"?"Raid Cache":"Dungeon Cache",kind==="raid"?"raid_cache":"dungeon_cache",weapon.name,...args));
  const results=await db.batch(writes);
  if (!results[0].meta.changes) return c.json({error:"Cache already claimed or incomplete"},409);
  return c.json({success:true,leaves,weapon:weapon?.name??null,materials:bonus,xp});
});

app.get("/api/game/activity/feed", async (c) => {
  const sessionId = getCookie(
    c,
    SESSION_COOKIE,
    "host",
  );

  if (!sessionId) {
    return c.json(
      {
        authenticated: false,
        events: [],
      },
      401,
    );
  }

  const session =
    await c.env.DB
      .prepare(
        `SELECT user_id
         FROM sessions
         WHERE id = ?
           AND expires_at > ?
         LIMIT 1`,
      )
      .bind(
        sessionId,
        new Date().toISOString(),
      )
      .first<{
        user_id: number;
      }>();

  if (!session) {
    return c.json(
      {
        authenticated: false,
        events: [],
      },
      401,
    );
  }

  // Cache only the public, identical-for-all-players feed AFTER session validation.
  // Workers Cache API is per data center; it prevents repeated D1 reads within
  // a colo without sharing private profile/session information.
  const feedCache = caches.default;
  const feedCacheKey = new Request(new URL("/__discordiny_cache/global_weapon_feed_v6", c.req.url).toString());
  const cachedFeed = await feedCache.match(feedCacheKey);
  if (cachedFeed) {
    return c.json(await cachedFeed.json());
  }

  const events =
    await c.env.DB
      .prepare(
        `SELECT
           global_activity_feed.id,
           global_activity_feed.user_id,
           global_activity_feed.activity_name,
           global_activity_feed.activity_type,
           global_activity_feed.result,
           global_activity_feed.weapon_name,
           global_activity_feed.weapon_adept,
           global_activity_feed.created_at,

           users.username,
           users.global_name,
           users.discord_id,
           users.avatar

         FROM global_activity_feed

         INNER JOIN users
           ON users.id =
              global_activity_feed.user_id

         WHERE (global_activity_feed.activity_type IN ('legendary_achievement','exotic_achievement')
           OR (global_activity_feed.weapon_name IS NOT NULL AND TRIM(global_activity_feed.weapon_name) <> ''))
           AND global_activity_feed.created_at >= date('now')
           AND global_activity_feed.created_at < date('now', '+1 day')

         ORDER BY
           global_activity_feed.created_at DESC,
           global_activity_feed.id DESC

         LIMIT 30`,
      )
      .all<{
        id: number;
        user_id: number;
        activity_name: string;
        activity_type: string;
        result: string;
        weapon_name: string | null;
        weapon_adept: number;
        created_at: string;
        username: string;
        global_name: string | null;
        discord_id: string;
        avatar: string | null;
      }>();

  const feedPayload = {
    authenticated: true,

    events:
      (events.results ?? []).filter((event, index, all) => {
        // Ignore accidental double writes, not distinct legitimate drops.
        const parseFeedTime = (value: string) => {
          const iso = value.replace(" ", "T");
          return Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso) ? iso : iso + "Z");
        };
        const eventTime = parseFeedTime(event.created_at);
        return !all.slice(0, index).some((previous) => {
          const previousTime = parseFeedTime(previous.created_at);
          return previous.id === event.id || (previous.user_id === event.user_id &&
            previous.activity_type === event.activity_type &&
            previous.activity_name === event.activity_name &&
            previous.weapon_name === event.weapon_name &&
            previous.weapon_adept === event.weapon_adept &&
            previous.result === event.result &&
            Math.abs(previousTime - eventTime) <= 2000);
        });
      }).map(
        (event) => ({
          id: event.id,

          player:
            event.global_name ||
            event.username,

          avatarUrl:
            getDiscordAvatarUrl(
              event.discord_id,
              event.avatar,
            ),

          activity:
            event.activity_name,

          activityType:
            event.activity_type,

          result:
            event.result,

          weapon:
            event.weapon_name
              ? {
                  name:
                    event.weapon_name,

                  adept:
                    Boolean(
                      event.weapon_adept,
                    ),
                }
              : null,

          createdAt:
            event.created_at,
        }),
      ),
  };

  // A short TTL keeps drops fresh while coalescing requests from many players.
  // No Set-Cookie or player-specific data is ever stored in this cache.
  const cacheResponse = new Response(JSON.stringify(feedPayload), {
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=20" },
  });
  c.executionCtx.waitUntil(feedCache.put(feedCacheKey, cacheResponse));
  return c.json(feedPayload);
});

/* Articles: reuse the existing, expiry-checked Discord session resolver. */
registerBetaRoutes(app, async (c) => {
  const user = await getTerminalUser(c);
  return user ? { discord_id: user.discord_id } : null;
});

registerArticleRoutes(app, async (c) => {
  const user = await getTerminalUser(c);
  return user ? { id: user.user_id } : null;
});

registerAdminAssetRoutes(app, async (c) => {
  const user = await getTerminalUser(c);
  return user ? { id: user.user_id } : null;
});

registerAdminManagementRoutes(app, async (c) => {
  const user = await getTerminalUser(c);
  return user ? { id: user.user_id } : null;
});

export default {
 fetch: app.fetch,
 async scheduled(_controller: ScheduledController,env:Env,ctx:ExecutionContext){
 ctx.waitUntil(scanGlobalPgcr(env));
 }
};
