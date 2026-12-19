# Discordiny Beta Destiny 2 tracker (Phase 4A)

This is the standalone local-Python replacement for the old Beta Discord bot's
tracking role. It uses only Python 3.10+ standard-library modules; no Discord
token, pip packages, OAuth access token or D1 credentials are required.

**The local collector remains evidence-only.** The Beta Worker can independently
verify and grant rewards through a separate owner-controlled payout ledger.
Automatic Beta payouts are enabled for all eligible enrollments and all linked
activity categories except Exploration. The production website, Cybrancee
service and global PGCR cron are unchanged.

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
attempts, target and fresh-run requirement, even on historical reports.

Solo Ops, Fireteam Ops and Arena Ops are available as Discordiny activity types
in **Activity groups** and when configuring a PGCR from **Python tracker**.
Choose the relevant existing Discordiny activity or the general category
(shared weapon pool), then set each difficulty's rewards. Catalogue groups
explicitly classified as those three Ops types will preselect the corresponding
category; reports with generic modes still require the owner's selection.
The tracker already collects all modes, so no local Python update is required.

The dry-run matching order is:

1. Identify any reported tier 6–11 using the owner-confirmed PGCR tier
   mapping: 6 Standard, 7 Advanced, 8 Expert, 9 Master, 10 Grandmaster,
   11 Ultimate. This takes precedence over a Manifest difficulty name,
   including `NAME: Customize`.
2. Exact reference/director/mode/numeric-tier signature (verified assignment)
   must agree with the detected difficulty. Existing conflicting assignments
   require review rather than silently becoming eligible. If no exact
   assignment exists, automatically preview the corresponding saved
   difficulty in the same identified activity group. For Tier 6, a saved
   Normal rule is a legacy fallback if there is no Standard rule.
3. For tiers outside 6–11, use explicit Manifest difficulty or a unique
   saved tier assignment observed in the same activity group and mode.
   Never extrapolate the numeric mapping outside the confirmed range.
4. For a plain name with no named or numeric difficulty, preview the lowest
   difficulty actually saved in its identified activity group. Use the
   difficulty label order, not reward multipliers. Normal/Standard are
   equivalent base labels, followed by higher tiers; multiple equally low
   rules, ambiguous groups, or unranked custom labels require review.
5. For `NAME: Customize`, do not apply the lowest-rule default. Match actual
   explicit difficulty or numeric tier evidence. If Bungie supplies neither,
   leave the difficulty unknown.

For an unassigned mapped-tier PGCR, the preview is automatic: no manual
difficulty selection is needed. If desired, expand **Save exact Tier …
signature** and confirm the corresponding saved rule. The server verifies
the stored report's reference hash, director hash, mode and numeric tier,
records owner-reviewed evidence, and assigns the exact signature to the
selected rule. This does not assign unrelated activities.
If the matching difficulty is not saved yet, **Configure from this PGCR**
opens the activity editor with the observed signature and detected
difficulty preselected. Save the activity's reward settings. The tracker
evidence also supports future edits without waiting for global sampling.

None of the configuration-based previews alter the original PGCR tier or
authorize a payout. The stored evidence and exact known-tier rule remain
separate. If no group or signature can be identified, related identifiers and
saved names may be shown for review. A manual preview link is still available
for otherwise unmapped non-Customize tier-less reports with usable hashes.
Old manual links are ignored when the automatic difficulty policy applies.

For PGCRs without numeric tiers, an unambiguous Manifest difficulty (for
example, `Nightmare Hunt: Insanity: Advanced`) or the unique lowest saved
difficulty of a plain activity name can qualify for simulation. The separate
payout service must independently verify the Manifest and PGCR before credit.
Use **Register tierless signature** to store the actual reference/director/
mode, the name's source hash and title, the chosen rule and the matching
basis. This is also recorded automatically when a tierless reward simulation
succeeds. It does not create a numeric signature or authorize a payout.
When a tierless report has no saved matching rule, **Configure from this
PGCR** opens the editor with the detected difficulty if available; saving
creates reward settings without a fabricated tier. The server recomputes the
match from current rules on each evaluation rather than treating an old
registration as proof of difficulty.

A fresh-required rule refuses false **and unknown** start-from-beginning
evidence. The Bungie flag describes the activity's starting state; this is
not proof that an individual player participated in every encounter.

Initial recent history can appear in the Account page, but reports before
the first enrollment/re-link are labeled historical and are not prospective
simulation candidates. The separate real payout service has its own fixed date cutoff. A repeat submission is keyed by membership and PGCR ID,
even after a tracker restart. The server verifies current Beta access and
link version before accepting submissions. Missing completion, difficulty,
or fresh evidence is never guessed.

Check a genuine new completion and (where practical) a checkpoint
completion. The owner panel should show the matching difficulty, rule and
dry-run reason. No reward is granted by the simulation.

## 4. Reward simulation ledger (Beta only)

Open **Reward simulation** in the owner Activity Linking modal. New ingested
reports trigger small background evaluation batches. Click **Evaluate next
10 reports** to process the existing queue or catch up on pending reports.
Enter a PGCR ID to examine its saved outcome or evaluate/recheck that report.
A skipped report can be rechecked after correcting its configuration; a
successful simulation is immutable even if a rule is edited later.

Only completed, prospective PGCRs with current Beta enrollment and any
required fresh evidence can be simulated. Reports with numeric tiers still
require an exact verified signature and matching difficulty; automatic
group/tier previews alone do not qualify. Tierless reports can use a unique
named Manifest difficulty or the unambiguous lowest-configured-difficulty
policy. The name must belong to a real PGCR reference/director hash and the
activity group must match; related hashes or target names alone, manual
preview links, conflicting saved groups and Customize with unknown difficulty
never qualify. Tierless results explicitly record their matching basis and
remain simulation-only.

Click **Recheck tierless skips** to reevaluate the old missing-numeric-tier
skips in batches of 10. After fixing an unresolved rule, recheck its PGCR
individually. Historical and incomplete reports remain skipped. Successful
results are immutable and cannot be rerolled. No actual player balances or
inventory are credited.

Simulation policy v1 (numeric signatures) and v2 (tierless matches):
- Use Beta full-completion budgets for raids/dungeons, existing Beta Ops
  reward packages, and the normal full-clear Infiltration, Showdown and Crawl
  encounter reward packages. Showdown uses the player's current Power.
- Multiply XP and regular rewards by the saved multiplier, truncating to
  whole units. No Lumia Leaves, featured rotation multipliers, fictional
  encounter wipes, secret minigame bonuses, daily charge consumption, or
  other in-site progression bonuses. The configured weapon roll count is
  independent of the regular reward multiplier.
- A specific activity uses its weapon source; a general category uses the
  union of its existing pools. Each attempt uses the 25% weapon chance and
  10% Adept chance on a success. The simulation snapshots real ownership
  and excludes duplicate drops within that PGCR. Simulated drops from
  other reports are not added to actual or virtual inventory.
- Rewards, rule settings, evidence signature and simulated drops are
  archived separately in the ledger. The primary key is membership/PGCR;
  a second uniqueness constraint prevents two simulations for the same
  Discordiny player and PGCR across memberships. No player economy, cooldown,
  progression or activity-feed tables are changed.

The simulation is advisory, never a transaction to be paid automatically later.

## Actual Beta payouts (owner-controlled)

The one-time Beta rollout enables the master switch, all current and future
eligible account enrollments, and every supported activity category. Exploration
is never eligible. In **Beta payouts**, the owner can disable a category,
exclude an enrolled account, or stop all payouts. Later owner overrides persist
across restarts and deployments. The immutable cutoff is midnight
**December 18, 2026 in Europe/Brussels** (December 17 at 23:00 UTC).
Eligible historical PGCRs on or after the cutoff can be paid; older reports
never qualify. New enrollments (including re-links) default to enabled; each PGCR must still have the current enrollment version.

The Worker uses its existing secret `BUNGIE_API_KEY` to re-fetch the real
PGCR, check membership, character, completion, timestamp, hashes, tier and
fresh status, and confirm any name-based difficulty through Bungie's
Manifest. Only verified exact signatures or independently verified unique
tierless rules qualify; manual preview links never qualify. Real rewards
are rolled separately using current inventory and the current saved rule,
not by applying a previous simulation. XP, currencies, upgrade materials
and weapon drops plus the payout ledger entry commit in a single transaction.
One payout per Discordiny player/PGCR and per membership/PGCR is enforced.
No Lumia Leaves, daily charges, cooldowns or in-site secret/rotation bonuses
are processed. If the selected activity has no eligible base weapons in its
catalogue, regular XP, currency and upgrade rewards still pay in full; only
weapon rolls are skipped. The ledger records this separately.

Automatic processing runs in small batches on tracker syncs and the existing
Beta Worker cron, allowing already submitted reports to be paid while the collector
is offline. Use **Process
next 3 reports** or enter a specific PGCR ID for a manual check. Deferred
reports retry after 15 minutes; the owner can recheck one immediately. Previous
empty-weapon-pool skips are eligible for immediate regular-reward reprocessing.
The owner ledger distinguishes Bungie HTTP/API errors, timed-out requests,
account/rule lookups, reward preparation, and database transaction failures. The
master switch blocks future transactions but does not reverse paid rewards.

The site uses the committed payout ledger as a personal loot-notification
outbox. A signed-in Beta player sees the existing loot HUD on eligible payouts,
including rewards received while offline. A leased receipt is acknowledged after
display; a lost acknowledgement may cause the notification (not the payout) to
repeat. Actual weapon drops also enter the normal global weapon feed.

No new environment variables, manual migrations, or Python updates are
needed. The old collector's dry-run log and `payoutsEnabled:false` machine
response indicate that the local collector cannot authorize payouts. Check
the owner ledger to see real rewards.

New reports still require a continuously running evidence collector. The
existing Python collector can be hosted on the future Discord bot's server as
a separate always-on process; a Discord bot token is not needed for this
collector. Keep `tracker.env` secrets in host environment variables and
`tracker.sqlite3` on persistent storage. Stop the local instance only when the
hosted collector has been verified. Do not copy secrets into GitHub.

## 5. Cutover after verification (not enabled yet)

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
