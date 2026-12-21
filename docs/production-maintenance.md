# Temporary production maintenance

The `main` branch uses a dedicated maintenance Worker entrypoint while Beta
testing continues. `assets.run_worker_first: true` is intentional: it prevents
direct static assets and SPA deep links from bypassing the gate.

All production requests receive HTTP 503 with no-store headers. Browser
navigation gets a self-contained maintenance page; API requests get a
maintenance JSON error. No gameplay or account handlers are imported, and no
D1 data or R2 objects are altered.

The separate `game-updates` branch and Beta Worker are unchanged. Existing
Beta sessions, the shared invitation registry, the collector and payout flows
continue to use the Beta Worker and its D1 bindings. Production-only features,
including new Bungie account linking on the main domain, are temporarily
unavailable.

## Restore production

After approving the production release, revert the maintenance commit (or
restore just the following two settings in the production Wrangler config):

- `main: "./src/worker/index.ts"`
- `assets.run_worker_first: ["/api/*"]`

Then deploy the intended complete production build. Do not copy the temporary
maintenance entrypoint into the Beta Wrangler config. Verify the public
homepage, a deep link, authentication and the API after deployment.
