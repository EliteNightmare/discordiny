import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

// Fixture mirrors the manually applied D1 console SQL.
const migration = `
-- Apply once to the beta gameplay DB (not ACCESS_DB). No player inventory edits.
-- Exact run equivalence: distinct (activity_type, activity_name, result, created_at).
-- Use EXPLAIN QUERY PLAN and D1 analytics after applying to verify improvements.
CREATE INDEX IF NOT EXISTS idx_perf_weapons_source_name ON weapons(source,name);
-- player_weapons already requires UNIQUE(user_id,weapon_name) for existing upserts; avoid a duplicate index.
CREATE INDEX IF NOT EXISTS idx_perf_feed_user_type_name_id ON global_activity_feed(user_id,activity_type,activity_name,id DESC);
CREATE INDEX IF NOT EXISTS idx_perf_feed_run_key ON global_activity_feed(user_id,activity_type,activity_name,result,created_at);
CREATE INDEX IF NOT EXISTS idx_perf_feed_visible_time ON global_activity_feed(created_at DESC,id DESC)
  WHERE activity_type IN ('legendary_achievement','exotic_achievement') OR (weapon_name IS NOT NULL AND TRIM(weapon_name) <> '');

CREATE TABLE IF NOT EXISTS player_activity_daily_stats (
  user_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  runs INTEGER NOT NULL,
  activity_seconds INTEGER NOT NULL,
  PRIMARY KEY(user_id,day)
);

-- Rebuild derived data, including history already in the feed. Idempotent on re-run.
DELETE FROM player_activity_daily_stats;
INSERT INTO player_activity_daily_stats(user_id,day,runs,activity_seconds)
SELECT user_id,COALESCE(date(created_at),''),COUNT(*),
  SUM(CASE WHEN activity_type='raid' THEN 60 WHEN activity_type='dungeon' THEN 30 ELSE 0 END)
FROM (SELECT DISTINCT user_id,activity_type,activity_name,result,created_at
 FROM global_activity_feed WHERE activity_type IN ('raid','dungeon','strike','nightfall','gm','solo_ops','fireteam_ops','arena_ops','infiltration','showdown','crawl','pinnacle') AND UPPER(result) IN ('CLEAR','WIPE'))
GROUP BY user_id,COALESCE(date(created_at),'');

CREATE TRIGGER IF NOT EXISTS trg_perf_feed_daily_insert AFTER INSERT ON global_activity_feed
WHEN NEW.activity_type IN ('raid','dungeon','strike','nightfall','gm','solo_ops','fireteam_ops','arena_ops','infiltration','showdown','crawl','pinnacle') AND UPPER(NEW.result) IN ('CLEAR','WIPE') AND NOT EXISTS (
  SELECT 1 FROM global_activity_feed f WHERE f.user_id IS NEW.user_id AND f.activity_type IS NEW.activity_type AND f.activity_name IS NEW.activity_name AND f.result IS NEW.result AND f.created_at IS NEW.created_at AND f.id <> NEW.id
)
BEGIN
  INSERT INTO player_activity_daily_stats(user_id,day,runs,activity_seconds)
  VALUES (NEW.user_id,COALESCE(date(NEW.created_at),''),1,CASE WHEN NEW.activity_type='raid' THEN 60 WHEN NEW.activity_type='dungeon' THEN 30 ELSE 0 END)
  ON CONFLICT(user_id,day) DO UPDATE SET runs=runs+1,activity_seconds=activity_seconds+excluded.activity_seconds;
END;

CREATE TRIGGER IF NOT EXISTS trg_perf_feed_daily_delete AFTER DELETE ON global_activity_feed
WHEN OLD.activity_type IN ('raid','dungeon','strike','nightfall','gm','solo_ops','fireteam_ops','arena_ops','infiltration','showdown','crawl','pinnacle') AND UPPER(OLD.result) IN ('CLEAR','WIPE') AND NOT EXISTS (
  SELECT 1 FROM global_activity_feed f WHERE f.user_id IS OLD.user_id AND f.activity_type IS OLD.activity_type AND f.activity_name IS OLD.activity_name AND f.result IS OLD.result AND f.created_at IS OLD.created_at
)
BEGIN
  UPDATE player_activity_daily_stats SET runs=runs-1,activity_seconds=activity_seconds-(CASE WHEN OLD.activity_type='raid' THEN 60 WHEN OLD.activity_type='dungeon' THEN 30 ELSE 0 END)
  WHERE user_id=OLD.user_id AND day=COALESCE(date(OLD.created_at),'');
  DELETE FROM player_activity_daily_stats WHERE user_id=OLD.user_id AND day=COALESCE(date(OLD.created_at),'') AND runs=0;
END;

-- The feed is normally append-only. Preserve aggregates even if a run is corrected.
CREATE TRIGGER IF NOT EXISTS trg_perf_feed_daily_update AFTER UPDATE OF user_id,activity_type,activity_name,result,created_at ON global_activity_feed
WHEN NOT (NEW.user_id IS OLD.user_id AND NEW.activity_type IS OLD.activity_type AND NEW.activity_name IS OLD.activity_name AND NEW.result IS OLD.result AND NEW.created_at IS OLD.created_at)
BEGIN
  UPDATE player_activity_daily_stats SET runs=runs-1,activity_seconds=activity_seconds-(CASE WHEN OLD.activity_type='raid' THEN 60 WHEN OLD.activity_type='dungeon' THEN 30 ELSE 0 END)
    WHERE user_id=OLD.user_id AND day=COALESCE(date(OLD.created_at),'')
      AND OLD.activity_type IN ('raid','dungeon','strike','nightfall','gm','solo_ops','fireteam_ops','arena_ops','infiltration','showdown','crawl','pinnacle') AND UPPER(OLD.result) IN ('CLEAR','WIPE')
      AND NOT EXISTS (SELECT 1 FROM global_activity_feed f WHERE f.user_id IS OLD.user_id AND f.activity_type IS OLD.activity_type AND f.activity_name IS OLD.activity_name AND f.result IS OLD.result AND f.created_at IS OLD.created_at);
  DELETE FROM player_activity_daily_stats WHERE user_id=OLD.user_id AND day=COALESCE(date(OLD.created_at),'') AND runs=0;
  INSERT INTO player_activity_daily_stats(user_id,day,runs,activity_seconds)
    SELECT NEW.user_id,COALESCE(date(NEW.created_at),''),1,CASE WHEN NEW.activity_type='raid' THEN 60 WHEN NEW.activity_type='dungeon' THEN 30 ELSE 0 END
    WHERE NEW.activity_type IN ('raid','dungeon','strike','nightfall','gm','solo_ops','fireteam_ops','arena_ops','infiltration','showdown','crawl','pinnacle') AND UPPER(NEW.result) IN ('CLEAR','WIPE') AND NOT EXISTS (SELECT 1 FROM global_activity_feed f WHERE f.user_id IS NEW.user_id AND f.activity_type IS NEW.activity_type AND f.activity_name IS NEW.activity_name AND f.result IS NEW.result AND f.created_at IS NEW.created_at AND f.id <> NEW.id)
    ON CONFLICT(user_id,day) DO UPDATE SET runs=runs+1,activity_seconds=activity_seconds+excluded.activity_seconds;
END;
`;
const runTypes = "'raid','dungeon','strike','nightfall','gm','solo_ops','fireteam_ops','arena_ops','infiltration','showdown','crawl','pinnacle'";
test("daily statistics match original distinct run query through backfill, duplicate inserts, corrections and deletes", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE weapons(name TEXT,source TEXT);
    CREATE TABLE player_weapons(user_id INTEGER,weapon_name TEXT,UNIQUE(user_id,weapon_name));
    CREATE TABLE global_activity_feed(id INTEGER PRIMARY KEY,user_id INTEGER,activity_type TEXT,activity_name TEXT,result TEXT,created_at TEXT,weapon_name TEXT);`);
  const add = (user,kind,name,result,date,weapon=null) => Number(db.prepare("INSERT INTO global_activity_feed(user_id,activity_type,activity_name,result,created_at,weapon_name) VALUES (?,?,?,?,?,?)").run(user,kind,name,result,date,weapon).lastInsertRowid);
  const old = db.prepare(`SELECT COUNT(*) AS runs,COUNT(DISTINCT date(created_at)) AS activeDays,COALESCE(SUM(CASE WHEN activity_type='raid' THEN 60 WHEN activity_type='dungeon' THEN 30 ELSE 0 END),0) AS activitySeconds FROM (SELECT DISTINCT activity_type,activity_name,result,created_at FROM global_activity_feed WHERE user_id=? AND activity_type IN (${runTypes}) AND UPPER(result) IN ('CLEAR','WIPE'))`);
  const a = add(1,"raid","Garden","CLEAR","2026-12-01 01:00:00");
  const b = add(1,"raid","Garden","CLEAR","2026-12-01 01:00:00","weapon");
  add(1,"dungeon","Prophecy","WIPE","2026-12-02 01:00:00");
  add(1,"raid","Garden","DROP","2026-12-01 01:00:00");
  add(2,"strike","Legacy","CLEAR","2026-12-01 00:00:00");
  add(2,"solo_ops","Caldera","CLEAR","2026-12-01 00:00:00");
  db.exec(migration);
  const check = () => {
    const next = db.prepare("SELECT COALESCE(SUM(runs),0) AS runs,COUNT(CASE WHEN day <> '' AND runs > 0 THEN 1 END) AS activeDays,COALESCE(SUM(activity_seconds),0) AS activitySeconds FROM player_activity_daily_stats WHERE user_id=?");
    for (const id of [1,2,3]) assert.deepEqual(next.get(id),old.get(id));
  };
  check();
  const c = add(1,"arena_ops","Override","CLEAR","2026-12-03 02:00:00");
  add(2,"raid","Raid","clear",null);
  check();
  db.prepare("DELETE FROM global_activity_feed WHERE id=?").run(a);check();
  db.prepare("DELETE FROM global_activity_feed WHERE id=?").run(b);check();
  db.prepare("UPDATE global_activity_feed SET user_id=2,activity_type='raid',created_at='2026-12-04 01:00:00' WHERE id=?").run(c);check();
  db.exec(migration);check();
  db.close();
});
