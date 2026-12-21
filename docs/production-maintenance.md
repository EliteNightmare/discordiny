# Temporary production maintenance

The main branch uses the maintenance Worker with `assets.run_worker_first: true`.
All game pages, gameplay APIs, admin APIs and static SPA assets still receive
HTTP 503 with no-store headers. The maintenance page links to `/account`, a
standalone account interface that does not load the incomplete game build.

The exact account allowlist permits Discord sign-in/sign-out and identity,
Bungie connection management, and Beta invitation status/redemption. Discord
OAuth is protected by a short-lived state cookie. The existing production
session resolver validates identity; invitations are redeemed atomically in
the same production D1 registry used by the Beta Worker. No invitation table
migration is introduced here. POST account operations require a same-origin
JSON request. No Beta admin or game route is exposed.

The Beta branch and its game bindings are unchanged by this maintenance gate.
Production account authentication and Bungie linking use the existing
production OAuth configuration. Check these flows after deploying.

## Restore production

When approving the production release, update the production Wrangler config:
- `main: "./src/worker/index.ts"`
- `assets.run_worker_first: ["/api/*"]`

Deploy the intended complete production build, including the current Beta
invitation routes and Account UI. Verify the public homepage, deep links,
authentication and the APIs. Do not copy the temporary maintenance entrypoint
into the Beta Wrangler config.
