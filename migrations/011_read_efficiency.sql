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
