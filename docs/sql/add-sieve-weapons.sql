-- Beta D1: add the six regular and six Adept Sieve weapons.
-- Safe to rerun: never replace an existing weapon from another source.
-- Copy activity-type metadata from a regular Showdown if available.
WITH new_weapons(name, rarity) AS (
  VALUES
    ('Agape', 'legendary'),
    ('Agape (Adept)', 'adept'),
    ('Giver''s Blessing', 'legendary'),
    ('Giver''s Blessing (Adept)', 'adept'),
    ('Last Thursday', 'legendary'),
    ('Last Thursday (Adept)', 'adept'),
    ('Precipial', 'legendary'),
    ('Precipial (Adept)', 'adept'),
    ('Sublimation', 'legendary'),
    ('Sublimation (Adept)', 'adept'),
    ('Ulterior Observation', 'legendary'),
    ('Ulterior Observation (Adept)', 'adept')
)
INSERT INTO weapons (name, rarity, source, activity_type, emoji_id)
SELECT n.name, n.rarity, 'sieve',
       COALESCE(
         (SELECT activity_type FROM weapons WHERE source = 'elivagar' AND activity_type IS NOT NULL LIMIT 1),
         (SELECT activity_type FROM weapons WHERE source = 'seraph' AND activity_type IS NOT NULL LIMIT 1),
         'pinnacle'
       ),
       NULL
FROM new_weapons n
WHERE NOT EXISTS (
  SELECT 1 FROM weapons w WHERE lower(trim(w.name)) = lower(trim(n.name))
);

-- Verify: expect exactly 12 rows, six of each rarity.
SELECT name, rarity, source, activity_type
FROM weapons WHERE source = 'sieve'
ORDER BY name;
