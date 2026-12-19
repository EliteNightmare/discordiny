# Daily Director caches (Beta)

Raid and Dungeon caches retain their existing objectives; Dungeon now includes 80,000–120,000 XP. The new
Vanguard and Pinnacle caches use the two existing reserved slots. The Weekly Caches button opens the separate weekly panel (see below).

| Cache | Required distinct website activity clears |
| --- | --- |
| Vanguard | 3 Solo Ops, 7 Fireteam Ops, 3 Arena Ops |
| Pinnacle | 2 infiltrations, 1 successful regular Pinnacle Showdown, 1 crawl with a successfully completed secret |

All objectives reset at 00:00 UTC. Progress is recorded at successful
website activity completion, in the same D1 write batch as its rewards.
Repeated IDs do not increment the same day's objective. Daily Showdowns,
unsuccessful Showdowns, pending/failed/expired Crawl secrets, and external
Destiny 2 tracker payouts do not count. New cache objectives count runs
completed after deployment; historical progress is not backfilled.

A completed but unclaimed cache remains available after its reset date.
Each cache kind can be claimed once per reset day; the claim insert checks
every required objective inside the guarded reward batch. Existing cache
tables are reused; no manual migration is required.

## New reward tables

| Reward | Vanguard | Pinnacle |
| --- | ---: | ---: |
| Lumia Leaves | 500 | 350 |
| Glimmer | 80,000–120,000 | 60,000–90,000 |
| Enhancement Core | 150–225 | — |
| Enhancement Prism | 100–150 | — |
| Ascendant Shard | 30–45 | — |
| Ascendant Alloy | 50–75 | — |
| Pinnacle Cipher | — | 50–80 |
| Armor Plating | — | 6,000–9,000 |
| Synthweave | — | 8,000–12,000 |
| XP | 75,000–100,000 | 75,000–100,000 |
| Unowned legendary weapons | 2 from Vanguard weapon sources | 2 from regular Pinnacle weapon sources |

Each cache selects distinct unowned legendary weapons inside its guarded claim transaction. If no eligible weapon is available, the cache grants double the listed Lumia Leaves; if only one of two slots is filled, it grants a 50% Leaves bonus. Other rewards are unaffected. The claim ledger is created automatically and old claims cannot be reopened. The Vanguard cache draws from Solo, Fireteam and Arena Ops
sources. The Pinnacle cache draws from infiltration, regular Showdown and
crawl sources (not daily Showdowns).

The icons are read from R2 using `icons/caches/VanguardCache.png` and
`icons/caches/PinnacleCache.png`. No repository image copies are required.

## Weekly caches (Beta)

Weekly reset is **Tuesday at 17:00 UTC**, independently of daily reset.
Progress is server-side; weekly website completions are recorded alongside
successful activity payouts after deployment. Existing daily rows have no
exact completion timestamp, so they are not retroactively included. Verified
Destiny 2 payouts already in the current weekly period count; dry-run,
unlinked, failed, unpaid or duplicate PGCRs do not.

| Weekly cache | Discordiny website | Verified Destiny 2 |
| --- | --- | --- |
| Raid | 5 different raids | 3 raid clears |
| Dungeon | 5 different dungeons | 3 dungeon clears |
| Vanguard | 7 different Solo, 14 different Fireteam, 7 different Arena Ops | 7 Ops clears across those playlists |
| Pinnacle | 5 Infiltrations (one per activity per UTC day), 3 different regular successful Showdowns, 3 different Crawls with completed secrets | 5 Infiltration, regular Showdown or Crawl clears |

In-game progress comes from the independently Bungie-verified paid tracker
ledger, using the PGCR period and associated website user. Website progress
does not require the Python tracker. Pinnacle excludes daily Showdowns in
both its activity objectives and its category weapon pool.

An opened weekly cache grants 5 times every base daily resource and XP
reward, plus up to 3 distinct unowned legendary weapons from the whole
category pool, without featured-activity weighting. Each random roll has
a 25% Adept chance, falling back to the other variant if that tier has
no eligible weapons. If fewer than three remain, no duplicates are granted;
base resources still pay in full, without an additional missing-roll bonus.
Special raid variants use the catalogue's Timelost/Harrowed labels.

After opening, a guaranteed choice remains pending until redeemed, even
across a reset. Choose one unowned Adept/special weapon first; if all are
owned choose any unowned regular weapon of that category. If both are
complete (including an empty Vanguard catalogue), choose one of:

- Armory Bundle: 30,000 Armor Plating, 40,000 Synthweave, 50,000 Spoils of Conquest.
- Weapon Bundle: 500 Enhancement Cores, 300 Enhancement Prisms, 100 Ascendant Shards, 150 Ascendant Alloys.
- Currency Bundle: 250,000 Glimmer, 1,000 Lumia Leaves, 150 Pinnacle Ciphers.
- One random unowned legendary weapon across all sourced activity catalogues,
  including other categories; unavailable if the entire catalogue is complete.

Unopened weekly objectives reset with the week. Both opening and choice
redemption are independently atomic one-time claims, and weapon ownership
is checked again in the payout transaction. The new tables are created
automatically, with no manual migration or changes to tracker settings.
Bundle icons come from R2 under `icons/caches/{Raid,Dungeon,Vanguard,Pinnacle}CacheBundle.png`.
