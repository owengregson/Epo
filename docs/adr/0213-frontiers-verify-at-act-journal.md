# 0213 — Frontiers, verify-at-act, and a per-account journal

Status: accepted (plan-derived overhaul, reopen stream with the unfollow-decisions stream); numbers and
cross-links checked at integration. Supersedes ADR 0212's "Knowledge on return".

## Context

A return to Epo re-read the world before deciding anything. A return supervisor kept a phase in
`lifecycle_state` (reconcile → probation → ready); a reconcile pass re-read managed relationships in
batches and halted after repeated failures; a timezone or DST change, or history from before the
journal, forced a full census and a fresh probation. Live, an overnight session park counted as an
absence, so every resume re-ran the return check; a census per return spent the day's profile
allowance before the first follow; one unreadable managed record wedged reconciliation; the
pending-requests drawer re-opened every few seconds. Nothing in that model knew what had changed since
Epo last looked, so it re-read everything.

## Decision

**Read only what changed, from persisted frontiers.** `meta.reopen_state` holds one frontier per
source, written by one writer, the `FrontierSweep`, each frontier persisted only after its step's facts
commit (a crash re-reads at most one step's span):

- **H** the own header (`own_counts`): the landing's observation at launch, else one own-profile visit.
- **N** the notifications drawer since a server-time watermark (`atMs`, the keys at it, `readAt`): every
  body is classified as it parses and every fresh event is written at once (facts stream); the drawer
  scrolls only while the watermark is unreached, and an unreached one records a gap. A failure ends N
  only: the watermark stays, `readAt` is stamped, and the next planned check retries — never a loop.
- **R** incoming requests: the drawer's sibling rows open `requests` edges; only a complete panel ends
  one; the panel opens only to accept within the plan's allowance or for one verification read per
  plan-day, never at launch.
- **L** the followers head down to the frontier run (`frontierRun()` = 2 pre-frontier rows), at most
  `FRONTIER_PAGES_MAX` pages; one page initializes the frontier on the upgrade launch; rows above the
  frontier are narrowed by list position only when the order self-check says newest-first. A head walk
  never removes an edge, and a walk that read no page sets no frontier.
- **G** the following sweep (amended 2026-11-30 and 2026-12-02, below): the plain following list read by
  offset to the server's end, in session mode only, at most once per `FOLLOWING_SPACING_PLAN_DAYS` (30)
  plan-days, when the following residual is non-zero. It names follows (new rows are outside follows) and
  proves nothing missing: it never ends an edge or a managed record. An outside unfollow is found at the
  click-time read. Until G runs, the People lanes mark outside changes as named at the monthly check.
- **J** the journal (`effect_intents`) and **T** the managed timers, store-only: `advanceTimers` runs at
  graph build and on every tick.

**One sweep, three modes.** Steps run in a fixed order (profile → notifications → followers head →
following → consistency), each decided by a pure `decideStep` from the facts the earlier ones wrote.
`stale(t)` (unset, in the future past the clock tolerance, or older than the check spacing) is the one
threshold. **Launch** (startup step 3, after the reveal, under the startup lease, passive): the header,
one drawer pass with no panel, the head walk; never step G. **Session**: the first sweep of an open plan
session. **Check**: later sweeps at the plan's check spacing, anchored on the last sweep's end.
**Light** (Boost on): the head walk and G are deferred. The launch catch-up admits on identity,
connectivity, the sentinel, the recovery ladder and the persisted block; an operational block
(`chain-exhausted`, `seed-unresolved`) does not stop it (reads are not account activity, ADR 0210).

**Verify at the act.** Every unfollow decision is verified once, by the click-time visit; there are
no pre-reads, batches or reconcile phase, and absence verdicts wait for a complete census (PRINCIPLES
§1). **A per-account journal** replaces the global block: a write to an account with an unsettled intent
is refused with the typed reason `journal`; unrelated accounts proceed. Unreachable or unreadable
records park on plan-derived schedules and end in honest terminals.

**Probation derives from the plan** (`probationOwed` over the ledger and plan-day windows), so the return
supervisor, its presence holds, `REENTRY_POLICY` and the timezone comparison are deleted. The legacy
`lifecycle_state` is read once, at the first build without a reopen state, to seed the last sweep's end
(with the v1 sweep stamp the settings migration carried), then cleared.

## Consequences

- A launch costs the landing, one drawer pass and zero to a few head pages (exactly one on the upgrade
  launch); a DST or timezone change costs zero reads; Epo's own holds are never an absence.
- The status carries the catch-up (`catchUp`), the own counts with the outside-change marker, today's
  placed tallies, the journal and the requests; each sweep's `AwaySummary` is persisted and the launch's
  is the feed's caught-up row.
- A drawer, head or following failure ends that step only; nothing absence-related gates growth.

## Alternatives rejected

- Freshness pre-reads of managed records before deciding: they spend the profile allowance on records
  the click verifies anyway.
- A census per return: the cost that stalled growth; absence waits for the plan's census slot.
- Treating a session park as absence and keeping presence holds: time the engine chose to wait is not
  time away; with no return phase there is nothing to hold.
- A stored anchor list for the followers head: a re-follower at the top would fake the frontier; the run
  of known followers needs no list.


## Read allowances and entry spacing

The draw's head allowance uses identified gains plus the positive follower-header residual since
its last head frontier (or complete census). Missing evidence contributes zero, reserving the two
pages a frontier run can straddle; the hard frontier maximum still bounds large hints. The measured
head page size takes precedence over the last complete census's page-size measurement, then the
kernel fallback. Census admission fits both lists in the current session before either walk begins.

The drawer shares the Reader's observed-response memo with every other consumer. Sweep header
visits retain their `catch-up` or `check` debit use. The dialog fallback shares the graph's activity
clock, and boot landing/identity confirmation record their ends there so the first catch-up read
waits from the completed landing. No additional pre-reveal navigation is introduced.

## Amendment 2026-11-30 — the following check is spaced, backs off, and must cover the header

On 2026-11-13 the ordered following request began answering a well-formed empty page. Step G had been
downloading the whole list about once a plan-day (the residual is almost never zero); daily downloads also
came before the ordered form's soft wall of 2026-09-20. Whether they caused either wall is unconfirmed.
The changes below make G rarer and safer; none changes what a successful G proves:

- **Spacing.** A whole read — G's own or a complete census's — holds the next G for
  `BOUNDS_REENTRY.FOLLOWING_SPACING_PLAN_DAYS` (3) plan-days, today included, counted through the plan's
  day clock (`sincePlanDays` → `planDaysSince`). The census no longer only suppresses G on its own plan-day.
- **Back-off.** A failed G records `followingAttempt {failedAt, failures, reason}` in `reopen_state`; the
  next G waits `followingBackoffPlanDays(failures)` plan-days (3, 6, then the weekly cycle, 7). Before
  this, a failure persisted nothing and G was re-asked at the first sweep of every plan session. Only a
  refused read budget or the owner's stop **before Instagram answered a page** (`pages === 0`) records
  nothing; the same ends after page 1 — the whole list already downloaded — count as failures. A whole read
  newer than the failure lifts the hold; G's own success clears the record, and a census restarts the
  streak. `following.checkedAt` stays the last success, so the residual anchor and the "not yet verified"
  marker are unchanged.
- **Evidence.** An empty whole-list page is no evidence: the walk stops `no-continuation-evidence`
  without the plain probe (which would ask offset 0, the head of the list). G, like the census, turns
  absence into verdicts only when the list covers the own header's following count at the census absence
  share (`coversHeader`, `POLICY.CENSUS_ABSENCE_COVERAGE`); an unknown header refuses, and G waits for a
  header fresher than the check spacing (`no-header`) so the comparison is never against a stale count.
  Before this, an empty ordered page whose probe answered empty (or a JSON 400) would have ended the walk
  "complete" with zero rows and ended every following edge and managed record.

Not changed: the residual's definition (a tolerance was proposed and deferred; spacing bounds the cost),
the census's own cadence, and the prune census's whole-list form, which shares the ordered request.

Known limits: an account whose following list is really empty can no longer complete a following walk
(an empty ordered page is indistinguishable from the refusal); a list persistently more than 2% short
of its header (ghosts, hidden accounts) makes G refuse every time, one whole-list read (two requests) per back-off; and on the
plan-day the quiet minute changes, `planDayStartBefore` can count one plan-day short, shortening one hold.

## Amendment 2026-12-02 — the following list is a monthly sweep; the census's following side is never proof

The fixed order still answered an empty page on 2026-12-01, and `order=date_followed_latest` did too.
The web client offers no sort on this list, so no whole-list form is left to restore. The list is now
read as a **sweep**: the plain form (`CONTINUATION.composedForm.following = 'sweep'`), which Instagram
re-ranks per request, paged by offset until the server says it has no more. The walker stops
`no-more-pages` / `unverified-end` and never asks the end probe. A sweep end is not a walk-drift
verdict, and the health view pauses nothing on a following-list continuation signature, including the
retired form's `end-claim-false`. Following-list rows no longer count toward the exploration pause.
`whole-list` stays a declared form, so the ordered request can come back as a one-line change.

- **Step G** reads at most `followingSweepPages(header.following)` pages (the census page bound at 50
  rows a page), drawn from the shared list-page daily total. `FOLLOWING_WALK_PAGES` (2) is only what the
  plan books each day. G runs at most every `FOLLOWING_SPACING_PLAN_DAYS` (**30**) plan-days. After a
  failed sweep it waits `followingBackoffPlanDays(n)`: `FOLLOWING_RETRY_PLAN_DAYS` (3) doubled per
  failure up to 30 (3, 6, 12, 24, 30). Every row is written as it parses: the account, our edge, and an
  outside follow if Epo does not manage it. A sweep **never removes**. It ends no edge and no managed
  record, does not reset the outside count, and persists `complete: false`. A re-ranked list that ends
  early only costs names, never a wrong verdict. The 2026-11-30 coverage rule (`coversHeader`) no longer
  applies to G, because G writes no absence.
- **The prune census** builds its following set as sweep rows ∪ the graph's `accountsWeFollow()`. It
  stops only on a sentinel wall, and its following side is never authoritative
  (`authoritative.following = false`), so no following absence becomes a verdict. The followers side is
  unchanged: it must cover the header to be authoritative. `censusBounds` fits the followers list first;
  the sweep takes what the session has left, up to its own bound. A manual scan therefore refreshes the
  following list before a manual prune. This lifts the "pruning stays paused" state from 2026-11-13.
- **Unfollows** were always verified by the click-time profile read (above). An account the owner
  unfollowed outside Epo is found there, or by the followers-side census.

Known limits: a sweep that runs short of the true list (re-ranking repeats rows) leaves some outside
follows unnamed until the next sweep or a click-time read. The outside count still comes from the
header. Not run: `npm run livetest`.
