# D1 read efficiency rollout (Beta)

The Worker supports explicit profile views (`full`, `overview`, `level`, `materials`). Old clients get the full response. Only the full response reads activity statistics, and the static catalogue count is cached for five minutes per Cloudflare data center. No private player data goes into shared caches.

## Apply the migration
Inspect current indexes first:
```sh
npx wrangler d1 execute beta-discordiny --remote --config=wrangler.beta.json --command="PRAGMA index_list('global_activity_feed'); PRAGMA index_list('weapons');"
```
Apply on the beta gameplay DB, not the production access database. Schedule for a quiet window: index creation and a one-time history backfill consume reads and writes.
Paste the supplied manual SQL into the Beta D1 console. The standalone migration file has been removed at the project owner’s request. Execute each complete trigger definition as a single statement if the console requires individual statements.
The migration only creates indexes and derived daily counters; it doesn't modify player inventory or source activity feed history. Re-running rebuilds the derived counters. Before the migration, the Worker falls back to recalculating activity statistics only on full profile requests.

Verify that the full profile statistics agree with the historical calculation and inspect D1 analytics after a representative play session. Use EXPLAIN QUERY PLAN for the feed, weapon source and achievement queries. Avoid applying duplicate indexes if equivalent indexes already exist under other names.

Test the migration with `node --test tests/read-efficiency.test.mjs`.

## Phase 3: targeted weapon ownership and R2 icons

Reward routes and individual Vault source views now read only ownership records matching the relevant catalogue, including synthesized variants. Full collection/achievement views still read the entire inventory when needed. The queries remain correct without a new index, but to avoid scanning all weapons owned by the player, apply this index in the **beta-discordiny** D1 console (not the beta access/production DB):

```sql
CREATE INDEX IF NOT EXISTS idx_perf_owned_weapon_pool
ON player_weapons(user_id, lower(trim(weapon_name, char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279))));
```

This is an index only; it does not change player data, summary triggers, or weapon drop rates. Use the same expression in any query-plan checks; `EXPLAIN QUERY PLAN` should report `idx_perf_owned_weapon_pool` with both the user ID and the name expression. Compare D1 row reads before/after representative runs. Queries are chunked below the D1 bind-parameter limit.

Weapon icons use `https://assets.discordiny.com/icons/weapons/` with the exact case-sensitive folder and filename keys stored in `src/react-app/lib/weapon-icon-manifest.ts` (570 migrated PNG/JPG paths). This manifest is independent of local files. The migrated repository images can be removed after checking the R2 URLs in the deployed Beta Vault, recent/favourite tiles, masterwork preview, feed and loot overlay. Remaining local copies serve as optional one-time error fallbacks; on deletion that fallback is gone. The retired `elivagar/` artwork is local-only for historical announcements; new The Sieve weapon icons use the manifested `sieve/` keys. Keep the manifest. Append the exact relative R2 key (case and extension included) when uploading new weapon icons.

Destination banners are served from `https://assets.discordiny.com/banners/destinations/<name>.png`, using the same ten filenames as `public/destinations/`. Home (including its guest backgrounds), Profile travel, and Activities no longer reference that local folder. After verifying the deployed R2 banners, the local folder can also be removed. Other icon and banner folders are not part of this migration.

Regression tests: `node --test tests/weapon-ownership.test.mjs tests/weapon-icons.test.mjs`.

## Live client refresh
Global announcements on the Director and Profile refresh once a minute while visible and on tab return. The shared request cache coalesces duplicate reads; the Worker retains its existing 20-second public feed cache. Confirmed tracker loot invalidates the client's feed/profile snapshots and wakes the announcement refresh. The personal Beta loot inbox checks every 15 seconds while visible, and immediately after successful manual payout processing on the current page; no rewards are granted by the notification endpoint.

## Endgame banners
The 12 raid and 11 dungeon banner filenames are mapped by `src/react-app/lib/endgameBanners.ts` to `https://assets.discordiny.com/banners/raids/<source>.png` and `https://assets.discordiny.com/banners/dungeons/<source>.png`. The Director (including featured activities, directory and run views) and Vault category/collection views all use this mapping. Once the deployed R2 files have been verified, `src/react-app/assets/activitybanners/` can be removed entirely. Leave unrelated banners in `src/react-app/assets/general/` intact.

## Crawl banners and secret assets
The three main crawl banners and nine secret images use `https://assets.discordiny.com/banners/crawls/<original filename>.png` through `src/react-app/lib/crawlBanners.ts`. This includes the Director, Vault activity/collection views, and the timed secret artwork used by The Coil, Contest and Nether. Opening a crawl preloads only that crawl's secret art. After verifying the R2 objects in deployed Beta (including the secrets), remove `src/react-app/assets/general/crawls/` and the three files `src/react-app/assets/general/coil.png`, `contest.png`, and `nether.png`. The remaining general images and all weapon icons are separate.

## Remaining general pinnacle banners
The 13 migrated root-level general image files are served from `https://assets.discordiny.com/banners/pinnacle/<filename>.png` by `src/react-app/lib/pinnacleBanners.ts`. The old `lucentfireteam.png` is mapped to the renamed R2 key `savathunspire.png`. Home fishing, Director activity tiles/run artwork and Vanguard icons, and Vault collections use this shared mapping. After verifying the deployed R2 files, remove the 13 original PNGs from `src/react-app/assets/general/` (including the old `lucentfireteam.png`, not a renamed local file). The separate `strikes/`, `nightfalls/`, and `gms/` subfolders are not part of this migration.

## UI icons
The 16 migrated currency, upgrade-material, progression and general icons are served from `https://assets.discordiny.com/icons/<folder>/<filename>.png` by `src/react-app/lib/uiIcons.ts`. After checking the deployed images, the local `src/react-app/assets/icons/currencies/`, `progression/`, `upgrade-materials/` and `general/` directories can be removed. Other icon directories (including destination, dungeon and raid materials) remain separate. The R2 object for Trustee (Adept) is `icons/weapons/dsc/Trustee (Adept).png`, not the original repository JPG.

## Vault recent drops, weekly-cache schema probes, and payout queue

- Recent drops use a newest-event lookup per distinct currently-owned weapon, using partial expression index `idx_vault_feed_latest_v1` on committed feed awards and `idx_vault_legacy_latest_v1` on the optional legacy history table. Each index is created automatically only if the indexed query reports that it is missing. Index creation is a one-time cost; routine Vault requests do not rebuild or probe the schema. Existing feed history, rewards, and collection data are untouched.
- Weekly progress reads the current player's bounded payout interval directly and distinguishes a missing payout table from other database errors. The weekly tooltip projection is cached by the indexed catalogue identity/revision; it does not read signatures or scan `sqlite_master`.
- Scheduled payout processing reads a limited batch from the existing covering `d2_tracker_pending_due` index before opening evidence, account, rule, or ledger rows. Due ordering is by availability then stable queue keys, rather than a global sort over joined historical rows. Disabled/inactive entries are rescheduled for the normal 15-minute retry; the explicit PGCR retry still bypasses the clock. Payment verification, cutoff, account/category switches, revision and exactly-once transaction guards remain unchanged.

Validate D1 rows read after deploying and after the first Vault index creation. Local SQLite query-plan and regression tests confirm indexed seeks and bounded candidate selection; they do not measure Cloudflare billing.
