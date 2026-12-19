# Discordiny Beta Destiny 2 tracker (Phase 4A)

This is the standalone local-Python replacement for the old Beta Discord bot's
tracking role. It uses only Python 3.10+ standard-library modules; no Discord
token, pip packages, OAuth access token or D1 credentials are required.

**This release is tracking and reward-rule preview only.** It cannot pay XP,
currencies, weapons or Armory progression. Real reward processing will be a
separate reviewed change. The production website, Cybrancee service and global
PGCR cron are unchanged.

## 1. Configure the Beta Worker

Wait for the `game-updates` deployment to finish. In a terminal, generate a
new private random token:

```powershell
py -c "import secrets; print(secrets.token_hex(32))"
```

On Cloudflare Workers & Pages, open the Worker serving **beta.discordiny.com**
(the Beta Worker, not production). Under Settings → Variables and Secrets,
add **`DESTINY_TRACKER_TOKEN`** as an encrypted secret using that generated
value. Deploy/save the change. Never put the secret in a public GitHub file or
a chat. The service endpoints refuse requests unless the key is configured
and valid; the normal Beta invitation and shutdown rules still apply.

No manual D1 migration is needed. The Beta Worker creates its new tracking
tables and a history-integration trigger automatically; it preserves the
existing tracker history. It reads the shared production account registry
only for the minimal Bungie membership references of eligible Beta users.

## 2. Run on your PC

Download `tracker.py` and `tracker.env.example` from the **game-updates**
branch and put them together in a new local folder. Copy/rename the example
to `tracker.env` and fill in:

```ini
BUNGIE_API_KEY=YOUR_BUNGIE_API_KEY
DISCORDINY_TRACKER_TOKEN=YOUR_GENERATED_TOKEN
DISCORDINY_API_URL=https://beta.discordiny.com
TRACKER_POLL_SECONDS=60
```

Environment variables override the file. The Beta URL is pinned in this
release to prevent an accidental production connection. Ensure any Bungie
account you intend to track is linked via the existing Discordiny account
flow and that the Discord account has accessed Beta.

From that folder, test once:

```powershell
py tracker.py --once
```

Then keep it running:

```powershell
py tracker.py
```

On macOS/Linux replace `py` with `python3`. Exit with Ctrl+C. The local
SQLite database (`tracker.sqlite3`, plus SQLite sidecar files) stores
checkpoints, retry queue, outbox, deduplication and a compact PGCR cache.
Keep that database between sessions. Do not copy it or the real config into
a public repo; the Git ignore file excludes them. The program locks its
database to prevent two local copies from running against the same state.

## 3. Verify in Discordiny

Open /activities → owner-only Destiny 2 Activity Linking → **Python tracker**.
Refresh to see each enrolled membership's last attempt / successful sync and
recent received PGCR evidence. The preview evaluates the actual four-part
reference/director/mode/tier signature against the current saved rules.
Recent evidence is ordered by activity time. Enter a PGCR ID to find an older
indexed report. Exact matches show the saved reward multiplier, weapon roll
attempts, target and fresh-run requirement, even on historical reports. When
the tier is missing, the preview lists possible rules sharing both hashes and
mode, or related rules sharing only one hash and mode. A known but unassigned tier is shown as a difficulty mismatch. If no signature
verifies the PGCR, saved rules with the same activity or linked target name
also appear as configuration-only previews, including drafts with zero assigned
signatures. These suggestions are not verified matches and never authorize
payouts.

When the Manifest activity name explicitly identifies a difficulty (for
example, `Grasp of Avarice: Standard` or `Dares of Eternity: Expert`), the
tracker selects only the corresponding saved difficulty rule for its preview.
Exact verified numeric signatures remain separate. If the named difficulty
is missing from the saved rules or has multiple possible rules, the tracker
asks for review rather than substituting a different difficulty. An older
manual preview association cannot override an explicit Manifest difficulty.
The numeric tier remains unknown in the stored evidence, if it was absent in
the original PGCR, and the automatic preview cannot authorize payouts.

If a report has no tier or explicit difficulty label but a usable exact pair
of hashes and mode, expand
**Link this PGCR to saved rewards (preview only)** and select an existing
saved difficulty rule. This manual test association is kept separately from
verified difficulty signatures and applies only to tier-less PGCRs without an explicit difficulty label sharing
the same exact identifiers. It never proves the selected difficulty or allows
automatic rewards. You can remove the association from any linked report.

A fresh-required rule refuses false **and unknown** start-from-beginning
evidence. The Bungie flag describes the activity's starting state; this is
not proof that an individual player participated in every encounter.

Initial recent history can appear in the Account page, but reports before
the first enrollment/re-link are labeled historical and are not prospective
reward candidates. A repeat submission is keyed by membership and PGCR ID,
even after a tracker restart. The server verifies current Beta access and
link version before accepting submissions. Missing completion, difficulty,
or fresh evidence is never guessed.

Check a genuine new completion and (where practical) a checkpoint
completion. The owner panel should show the matching difficulty, rule and
dry-run reason. No reward should be granted.

## 4. Cutover after verification (not enabled yet)

The old Account-page Bungie scan remains available by default while testing.
Once the local tracker successfully receives actual PGCRs, the Beta Worker
can be configured with `DESTINY_TRACKER_EXTERNAL=1` to make the Account
page read stored evidence and tracker sync status without polling Bungie
itself. Remove that variable (or set to 0) to revert. The separate global
activity-discovery cron remains on the Worker until a future migration is
tested.

With the external-only mode active, new activities wait until the tracker
runs; it pages through activity history after its saved checkpoint and
retains pending/retry state while offline. The overlap window is one hour
by default (`TRACKER_OVERLAP_SECONDS`), configurable for delayed history;
very late publications beyond this window or inaccessible Bungie histories
may require a rescan. If the history page limit is reached, the checkpoint
does not advance; increase `TRACKER_MAX_HISTORY_PAGES` above its default
1000. `TRACKER_MAX_REPORTS` limits per-cycle work. Individual failed PGCRs
retry with backoff; successful evidence is batched and acknowledged by the
Worker.

The compact local cache retains per-participant membership IDs and
completion/outcome fields for seven days to avoid duplicate PGCR fetches
across linked players. It stores no OAuth tokens, player names or complete
PGCRs. Keep the local files private.

## Development tests

```sh
cd tracker
python -m unittest -v test_tracker
cd ..
node --test tests/external-tracker.test.mjs
npm run build
```

Bungie's official API reference for the fields and pagination:
- https://bungie-net.github.io/multi/operation_get_Destiny2-GetActivityHistory.html
- https://bungie-net.github.io/multi/operation_get_Destiny2-GetPostGameCarnageReport.html
- https://bungie-net.github.io/multi/schema_Destiny-HistoricalStats-DestinyPostGameCarnageReportData.html
