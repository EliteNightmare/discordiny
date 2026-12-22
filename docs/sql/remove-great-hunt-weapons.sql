-- Beta D1: permanent inventory and catalog removal.
-- Back up the database first. Do not delete the catalog before user ownership:
-- the weapon-summary triggers need catalog rarity while subtracting Power.
-- Known names also remove orphaned weapons if an old catalog row is missing.
-- Activity and payout history are deliberately preserved.

CREATE TABLE IF NOT EXISTS vault_weapon_favorites (
  user_id INTEGER NOT NULL,
  weapon_name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, weapon_name)
);

WITH old_bases(name) AS (
  VALUES ('Cury Mury'), ('Die In Vain'), ('Jezibaba'), ('Mesicku'),
         ('Mute Potion'), ('Night After Night'), ('Roguish Creature'),
         ('Suffocate Below'), ('Vodnik Above the Water')
), retired(name) AS (
  SELECT name FROM old_bases
  UNION SELECT name || ' (Adept)' FROM old_bases
  UNION SELECT name FROM weapons WHERE lower(trim(source)) = 'elivagar'
  UNION SELECT name || ' (Adept)' FROM weapons
    WHERE lower(trim(source)) = 'elivagar'
      AND lower(trim(name)) NOT LIKE '% (adept)'
)
DELETE FROM vault_weapon_favorites
WHERE lower(trim(weapon_name)) IN (SELECT lower(trim(name)) FROM retired)
  AND NOT EXISTS (
    SELECT 1 FROM weapons w
    WHERE lower(trim(w.name)) = lower(trim(vault_weapon_favorites.weapon_name))
      AND lower(trim(COALESCE(w.source, ''))) <> 'elivagar'
  );

WITH old_bases(name) AS (
  VALUES ('Cury Mury'), ('Die In Vain'), ('Jezibaba'), ('Mesicku'),
         ('Mute Potion'), ('Night After Night'), ('Roguish Creature'),
         ('Suffocate Below'), ('Vodnik Above the Water')
), retired(name) AS (
  SELECT name FROM old_bases
  UNION SELECT name || ' (Adept)' FROM old_bases
  UNION SELECT name FROM weapons WHERE lower(trim(source)) = 'elivagar'
  UNION SELECT name || ' (Adept)' FROM weapons
    WHERE lower(trim(source)) = 'elivagar'
      AND lower(trim(name)) NOT LIKE '% (adept)'
)
DELETE FROM player_weapons
WHERE lower(trim(weapon_name)) IN (SELECT lower(trim(name)) FROM retired)
  AND NOT EXISTS (
    SELECT 1 FROM weapons w
    WHERE lower(trim(w.name)) = lower(trim(player_weapons.weapon_name))
      AND lower(trim(COALESCE(w.source, ''))) <> 'elivagar'
  );

DELETE FROM weapons WHERE lower(trim(source)) = 'elivagar';

-- Verify: expect zero.
SELECT COUNT(*) AS remaining_great_hunt_catalog_rows
FROM weapons WHERE lower(trim(source)) = 'elivagar';
