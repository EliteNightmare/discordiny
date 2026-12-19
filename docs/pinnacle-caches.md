# Daily Director caches (Beta)

Raid and Dungeon caches retain their existing objectives and rewards. The new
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
| XP | 75,000–100,000 | 75,000–100,000 |
| Unowned legendary weapon | Vanguard weapon sources | Regular Pinnacle weapon sources |

As with existing caches, if no eligible unowned legendary weapon is
available, the reward grants double the listed Lumia Leaves. Other rewards
are unaffected. The Vanguard cache draws from Solo, Fireteam and Arena Ops
sources. The Pinnacle cache draws from infiltration, regular Showdown and
crawl sources (not daily Showdowns).

The icons are read from R2 using `icons/caches/VanguardCache.png` and
`icons/caches/PinnacleCache.png`. No repository image copies are required.
