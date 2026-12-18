import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

// Manual D1 console SQL; fixture intentionally uses the legacy exact-name join.
const sql = `CREATE INDEX IF NOT EXISTS idx_perf_weapon_name ON weapons(name);
CREATE INDEX IF NOT EXISTS idx_perf_owned_weapon_name ON player_weapons(weapon_name);

CREATE TABLE IF NOT EXISTS player_weapon_summary (
  user_id INTEGER PRIMARY KEY,
  owned INTEGER NOT NULL,
  power INTEGER NOT NULL,
  masterworked INTEGER NOT NULL
);

CREATE VIEW IF NOT EXISTS player_weapon_contributions AS
SELECT p.user_id,p.weapon_name,COUNT(*) AS owned,
  SUM(CASE WHEN LOWER(TRIM(COALESCE(w.rarity,'normal')))='adept' THEN 200 ELSE 100 END
      + MAX(0,COALESCE(p.masterwork,0))*20) AS power,
  SUM(CASE WHEN p.masterwork>=77 THEN 1 ELSE 0 END) AS masterworked
FROM player_weapons p
LEFT JOIN weapons w ON w.name=p.weapon_name
GROUP BY p.user_id,p.weapon_name;

DELETE FROM player_weapon_summary;
INSERT INTO player_weapon_summary(user_id,owned,power,masterworked)
SELECT user_id,SUM(owned),SUM(power),SUM(masterworked)
FROM player_weapon_contributions GROUP BY user_id;

CREATE TRIGGER IF NOT EXISTS trg_weapon_summary_insert AFTER INSERT ON player_weapons
BEGIN
  INSERT INTO player_weapon_summary(user_id,owned,power,masterworked)
  SELECT user_id,owned,power,masterworked FROM player_weapon_contributions
  WHERE user_id=NEW.user_id AND weapon_name=NEW.weapon_name
  ON CONFLICT(user_id) DO UPDATE SET
    owned=owned+excluded.owned, power=power+excluded.power,
    masterworked=masterworked+excluded.masterworked;
END;

CREATE TRIGGER IF NOT EXISTS trg_weapon_summary_delete BEFORE DELETE ON player_weapons
BEGIN
  UPDATE player_weapon_summary SET (owned,power,masterworked) = (
    SELECT player_weapon_summary.owned-c.owned, player_weapon_summary.power-c.power,
      player_weapon_summary.masterworked-c.masterworked
    FROM player_weapon_contributions c
    WHERE c.user_id=OLD.user_id AND c.weapon_name=OLD.weapon_name
  ) WHERE user_id=OLD.user_id;
END;

CREATE TRIGGER IF NOT EXISTS trg_weapon_summary_before_update BEFORE UPDATE OF user_id,weapon_name,masterwork ON player_weapons
WHEN NOT (NEW.user_id IS OLD.user_id AND NEW.weapon_name IS OLD.weapon_name AND NEW.masterwork IS OLD.masterwork)
BEGIN
  UPDATE player_weapon_summary SET (owned,power,masterworked) = (
    SELECT player_weapon_summary.owned-c.owned, player_weapon_summary.power-c.power,
      player_weapon_summary.masterworked-c.masterworked
    FROM player_weapon_contributions c
    WHERE c.user_id=OLD.user_id AND c.weapon_name=OLD.weapon_name
  ) WHERE user_id=OLD.user_id;
END;

CREATE TRIGGER IF NOT EXISTS trg_weapon_summary_after_update AFTER UPDATE OF user_id,weapon_name,masterwork ON player_weapons
WHEN NOT (NEW.user_id IS OLD.user_id AND NEW.weapon_name IS OLD.weapon_name AND NEW.masterwork IS OLD.masterwork)
BEGIN
  INSERT INTO player_weapon_summary(user_id,owned,power,masterworked)
  SELECT user_id,owned,power,masterworked FROM player_weapon_contributions
  WHERE user_id=NEW.user_id AND weapon_name=NEW.weapon_name
  ON CONFLICT(user_id) DO UPDATE SET
    owned=owned+excluded.owned, power=power+excluded.power,
    masterworked=masterworked+excluded.masterworked;
END;

CREATE TRIGGER IF NOT EXISTS trg_weapon_catalog_insert AFTER INSERT ON weapons
BEGIN
  INSERT INTO player_weapon_summary(user_id,owned,power,masterworked)
  SELECT user_id,SUM(owned),SUM(power),SUM(masterworked) FROM player_weapon_contributions
  WHERE user_id IN (SELECT user_id FROM player_weapons WHERE weapon_name IN (NEW.name))
  GROUP BY user_id
  ON CONFLICT(user_id) DO UPDATE SET
    owned=excluded.owned,power=excluded.power,masterworked=excluded.masterworked;
END;

CREATE TRIGGER IF NOT EXISTS trg_weapon_catalog_delete AFTER DELETE ON weapons
BEGIN
  INSERT INTO player_weapon_summary(user_id,owned,power,masterworked)
  SELECT user_id,SUM(owned),SUM(power),SUM(masterworked) FROM player_weapon_contributions
  WHERE user_id IN (SELECT user_id FROM player_weapons WHERE weapon_name IN (OLD.name))
  GROUP BY user_id
  ON CONFLICT(user_id) DO UPDATE SET
    owned=excluded.owned,power=excluded.power,masterworked=excluded.masterworked;
END;

CREATE TRIGGER IF NOT EXISTS trg_weapon_catalog_update AFTER UPDATE OF name,rarity ON weapons
WHEN NOT (NEW.name IS OLD.name AND NEW.rarity IS OLD.rarity)
BEGIN
  INSERT INTO player_weapon_summary(user_id,owned,power,masterworked)
  SELECT user_id,SUM(owned),SUM(power),SUM(masterworked) FROM player_weapon_contributions
  WHERE user_id IN (SELECT user_id FROM player_weapons WHERE weapon_name IN (OLD.name,NEW.name))
  GROUP BY user_id
  ON CONFLICT(user_id) DO UPDATE SET
    owned=excluded.owned,power=excluded.power,masterworked=excluded.masterworked;
END;`;
test("weapon summary tracks inserts, duplicates, masterwork changes, deletes and catalogue edits",()=>{
  const db=new DatabaseSync(":memory:");
  db.exec("CREATE TABLE weapons(name TEXT,rarity TEXT);CREATE TABLE player_weapons(user_id INTEGER,weapon_name TEXT,masterwork INTEGER,UNIQUE(user_id,weapon_name));");
  const add=db.prepare("INSERT OR IGNORE INTO player_weapons VALUES (?,?,?)");
  const catalog=db.prepare("INSERT INTO weapons VALUES (?,?)");
  catalog.run("A","legendary");catalog.run("A (Adept)"," Adept ");catalog.run("B",null);
  add.run(1,"A",0);add.run(1,"A (Adept)",77);add.run(1,"Missing",4);add.run(2,"A",3);
  db.exec(sql);
  const old=db.prepare("SELECT COUNT(*) AS owned,COALESCE(SUM(CASE WHEN LOWER(TRIM(COALESCE(w.rarity,'normal')))='adept' THEN 200 ELSE 100 END+MAX(0,COALESCE(p.masterwork,0))*20),0) AS power,COALESCE(SUM(CASE WHEN p.masterwork>=77 THEN 1 ELSE 0 END),0) AS masterworked FROM player_weapons p LEFT JOIN weapons w ON w.name=p.weapon_name WHERE p.user_id=?");
  const current=db.prepare("SELECT owned,power,masterworked FROM player_weapon_summary WHERE user_id=?");
  const check=()=>{for(const id of [1,2,3])assert.deepEqual({...current.get(id)??{owned:0,power:0,masterworked:0}},{...old.get(id)});};
  check();add.run(1,"B",1);add.run(1,"B",99);add.run(3,"B",0);check();
  db.exec("UPDATE player_weapons SET masterwork=77 WHERE user_id=1 AND weapon_name='A';UPDATE player_weapons SET masterwork=0 WHERE user_id=1 AND weapon_name='A (Adept)';");check();
  db.exec("INSERT INTO player_weapons VALUES (2,'A',77) ON CONFLICT(user_id,weapon_name) DO UPDATE SET masterwork=excluded.masterwork;");check();
  db.exec("UPDATE player_weapons SET user_id=2,weapon_name='C' WHERE user_id=1 AND weapon_name='Missing';DELETE FROM player_weapons WHERE user_id=3;");check();
  catalog.run("C","adept");catalog.run("A","adept");check();
  db.exec("UPDATE weapons SET rarity='adept' WHERE name='B';DELETE FROM weapons WHERE name='C';UPDATE weapons SET name='Z' WHERE name='A';");check();
  db.exec(sql);check();db.close();
});
