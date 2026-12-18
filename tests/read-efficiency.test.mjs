import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const migration = readFileSync(new URL("../migrations/011_read_efficiency.sql", import.meta.url), "utf8");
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
