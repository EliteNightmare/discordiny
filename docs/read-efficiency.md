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
