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

Weapon icons use `https://assets.discordiny.com/icons/weapons/` with the exact repository folder and filename casing. Elivagar is deliberately local-only because the R2 upload excludes that source. Other icons retain their bundled asset as a one-time error fallback. Do not remove the local assets until the upload has been verified across the Vault, recent/favourite tiles, masterwork preview, feed and loot overlay.

Regression tests: `node --test tests/weapon-ownership.test.mjs tests/weapon-icons.test.mjs`.
