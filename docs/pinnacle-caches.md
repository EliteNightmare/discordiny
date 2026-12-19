# Daily Director caches (Beta)

Raid and Dungeon caches retain their existing objectives; Dungeon now includes 80,000–120,000 XP. The new
Vanguard and Pinnacle caches use the two existing reserved slots. Weekly
caches remain disabled pending implementation.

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
