# Following list: the fixed-order read answers empty — handoff (2026-11-13)

Status (2026-12-02): **replaced.** The ordered form still answered empty after 18 days and is treated as
retired. The following list is now a monthly sweep of plain pages that never removes, and the prune
census takes its following side from the sweep plus the graph, with no absence authority (ADR 0213,
amendment 2026-12-02). Pruning is no longer paused. Branch: `fix/following-list-ordered-form`.

This repository is public: this note carries no account names, ids or captured bodies.

## Symptom

The compatibility report of 2026-11-13 (surface 2026-08-12) showed, for "Follower and following lists":
`following-list · end-claim-false · (walk)`, pruning paused, plus novel keys
`should_limit_list_of_followings` and `hidden_following_account_count`.

## What is established (evidence, not inference)

1. **The fixed-order following request now answers a well-formed empty page.**
   `GET friendships/<own pk>/following/?count=50&order=date_followed_earliest` returned
   `200`, `status: "ok"`, `users: []`, `page_size: 0`, `has_more: false`, `big_list: false`,
   no `next_max_id`. Reproduced three times on 2026-11-13 (one production sweep, two probe runs).
   Until 2026-11-10 the same request returned the whole list (~3,520 rows) in one response.
2. **The plain form still works.** Instagram's own following dialog (passive `EPO_PROBE=dialog`)
   asks `count=12` then `max_id=12, 24, …`; each page answers 12 rows, `has_more: true`,
   `big_list: true`, an offset `next_max_id`, and a fresh `follow_ranking_token` per page.
   Epo's plain probe at `max_id=0&count=50` answered 50 rows with `next_max_id: "50"`.
3. **The new keys are not the cause.** On every page seen, `should_limit_list_of_followings`
   is `false` and `hidden_following_account_count` is `0`. The first has been present since
   2026-11-04 through seven successful walks. Both only need adding to the explained page keys
   (`src/surface/versions/2026-08-12/continuation-decl.ts`, `expected.ts`).
4. **How the walker got to `end-claim-false`.** `following` is `whole-list`
   (`CONTINUATION.composedForm`), so after page 1 `decideStep` (`src/rim/list-walk-end.ts`)
   always probes at `listEndProbeCursor(rowsFetched)` in the plain form. Page 1 had 0 rows, so the
   probe was `max_id=0`: the head of the list, 50 new rows → `stop('end-claim-false')`.
   It failed closed: `checkFollowing` (`src/rim/following-check.ts`) wrote no absence.
5. **Epo was downloading the whole following list about once a day.** Seven full reads between
   2026-11-05 and 2026-11-10 (two on 11-06), none before 11-05 in a log that starts 10-21.
   The rule is `decideStep('following')` in `src/engine/sweep-plan.ts`: session mode, not Boost,
   not already checked this plan-day, and `followingResidual !== 0`.
6. The own-profile header read is healthy and the followers list reads normally.

## What is NOT known

- **Retired sort order, or a temporary refusal?** The two look identical from one response.
  A comment in `src/probe/probe-main.ts` (`windowExperiment`) records that this same form was
  soft-walled on 2026-09-20 after repeated whole-list downloads, and finding 5 is exactly that
  pattern. Nobody has re-asked since 2026-11-13.
- Whether `order=date_followed_latest` exists on this endpoint, honours `count`, or is affected.
- Whether a failed following check is re-asked every session sweep. Reading
  `src/engine/frontier-sweep.ts` (`case 'following'`), `following.checkedAt` is persisted only on
  success, so `checkedToday` stays false after a failure. Not confirmed in a log.
- Which value the novel `activity-feed` `story_type` has (seen 20+ times since 2026-11-08): the
  drift detail records only `got: "number"`. Follow-backs matched by text are still counted.
  `old_stories[].args.rich_text` is a new unread field.

## Latent hazard to fix regardless of cause

An empty whole-list page still goes to the probe. On 2026-11-13 the probe happened to return rows.
Had it returned nothing new (or the past-the-limit 400), the walk would have ended
`complete` with zero rows, and `checkFollowing` would have removed every following edge and ended
every managed record. An empty fixed-order page while the header count is in the thousands must be
"no evidence", never an end. Verify whether any later guard catches this before assuming it does not.

## Decisions already made with the owner

- Follow `superpowers:systematic-debugging`: no fix before the cause is known.
- Account-safe probing rules apply: passive first, each composed read once, stop at the first wall.
  On 2026-11-13 the fixed-order request was asked twice by the probe (the recorder was stale the
  first time) — do not repeat that; the recorder is fixed in this branch.
- The owner wants the full read **slowed down** and asked whether the top of a sorted list could
  replace it. Proposed, not yet approved in detail:
  1. back off after a failed following check (do first);
  2. a minimum spacing of N plan-days as a named kernel policy dial (3 days suggested) —
     no inline constants, see ADR 0605 and the golden test;
  3. optionally a tolerance on `followingResidual` before a full read triggers.
- Design direction discussed: additions could come from a head read of a newest-first order **if**
  one works; removals are absences and need the whole list or per-account checks; the header count
  already says how many changed, and every unfollow reads follow state before pressing. So the
  full list is needed only to name which accounts changed, rarely.

## Next steps, in order

1. With the owner's go-ahead, and with the installed Epo app quit (the probe shares its profile),
   ask the fixed-order request **once**: `EPO_PROBE_OUT=<dir outside the repo> EPO_PROBE=following
   npm run probe`, then read `walk-following.json` (`pages[0].rows` and `pages[0].other`).
   - Rows came back → it was a temporary refusal; the fix is cadence (items 1–3 above).
   - Still empty after this long → treat the form as retired; design a replacement.
2. Only if needed, one composed read of `order=date_followed_latest` with `count=50`
   (needs a small probe phase; `windowExperiment` shows the splice pattern).
3. Fix the latent hazard with a failing test first (`tests/rim/list-walk-end.test.ts`,
   `tests/rim/list-page-walker.test.ts`).
4. Implement the back-off and spacing; add the two page keys as explained keys.
5. Make the `enum-novel` drift detail carry the novel value so the story type can be identified.
6. `npm run check` green; DOM/surface changes also need `npm run livetest`. Add a HANDOFF.md entry
   and update the ADR that owns the following read once the design is settled.

## What the new machine does not have

The runtime log, the store (`surface_drift`), and the probe outputs live in the first machine's
user-data and scratch directories and are not in git. Everything needed from them is summarised
above. Probing needs a logged-in Epo profile on the machine that runs it.

## 2026-11-30 — resumed on the new machine

### New passive evidence (the imported runtime log and store; nothing was asked)

- The failure was at 2026-11-14 07:23 UTC (the evening of 11-13 locally): page 1 had 0 rows, the plain
  probe at `max_id=0` returned 50, `end-claim-false`. The engine then ran one short session (an
  acquisition walk, one unfollow) with no further session sweep, and Epo sat idle, engine stopped,
  until 2026-11-30. The fixed-order request was not asked again until the 2026-12-01 probe (below). No
  re-ask was observed, so the re-ask question is answered from the code (below), not the log.
- The last good whole read (2026-11-10 23:04 UTC) listed ~3,520 rows, one short of its header
  (99.97%); the seven reads of 11-05…11-10 all match the store's outside-following checkpoints.

### 2026-12-01 — the fixed-order request, asked once: still empty

With the owner's go-ahead, Epo quit, and the owner logging in on the new machine, `EPO_PROBE=following`
ran once from this branch's build (output outside the repo). Health was clean (sentinel `ok`, the own
profile read normally). The walk asked **one** request and stopped `no-continuation-evidence` without the
plain probe (the walk fix working live). The answer was unchanged from 2026-11-13: `200`, `status: "ok"`,
`users: []`, `page_size: 0`, `has_more: false`, `big_list: false`, no `next_max_id`, with
`should_limit_list_of_followings: false`; `hidden_following_account_count` was absent this time.

**Verdict: after 18 days with no whole-list download, the ordered form still answers empty — treat it as
retired for this account** (handoff step 1's second branch: design a replacement). The own header showed
about 200 more follows than on 2026-11-14, while the log shows Epo's engine stopped throughout: those are
outside follows the graph does not hold yet. A newest-first head (item 4) would name them; nothing else
can until a whole-list form exists.

### 2026-12-01 — `order=date_followed_latest`, asked once: also empty

Eight minutes later, at the owner's choice (the one-hour spacing rule was explained and waived), the new
`following-head` phase (`src/probe/list-head.ts`) asked **one** request: the plain-form head with
`EPO_PROBE_PARAM=order=date_followed_latest`. Sentinel `ok`; the answer had the same shape as the
earliest order: `200`, `users: []`, `page_size: 0`, `has_more: false`, `big_list: false`, no
`next_max_id`, no `follow_ranking_token`.

**Verdict: both `date_followed` orders answer empty on this endpoint, so item 4's answer is no** — there
is no newest-first head here, and no whole-list form either. The plain form is the only working one, and
it is re-ranked per request. Nothing more was asked.
- From the code: a failed G persisted nothing, so it was re-asked at the first sweep of **every plan
  session** (2–9 a day) until one succeeded.

### Done (branch, uncommitted at the time of writing; every gate green except 20 suites that fail on Windows before and after)

1. **Latent hazard, two layers, failing tests first.** Reproduced: an empty ordered page whose plain
   probe answered empty or a JSON 400 ended the walk `complete: true, endConfirmed: true` with 0 rows.
   - Walk: an empty whole-list page stops `no-continuation-evidence` and the probe is never sent
     (`src/rim/list-walk-end.ts`).
   - Verdict: `checkFollowing` turns absence into verdicts only when the list covers the own header at
     the census share (`coversHeader` in `src/kernel/derive-reentry.ts`, now shared with
     `census-authority.ts`); it returns before the removals and before `completeOutside`, which would
     have reset the outside-follow checkpoint to the short count.
2. **Cadence.** `BOUNDS_REENTRY.FOLLOWING_SPACING_PLAN_DAYS: 3` (the value offered; the owner could not be
   asked, so confirm it) and `followingBackoffPlanDays` (3, 6, 7, 7 …). A failed G is recorded in
   `reopen_state.followingAttempt` and backs off; only a stop or refused budget before Instagram answered
   a page is not counted. A whole read (G's or a census's) holds the next for 3 plan-days and lifts the
   back-off. G also waits for a header fresher than the check spacing. ADR 0213 is amended (with its known
   limits). The residual tolerance was not added.
   - Effect while the ordered form stays empty: one request (the empty page, no probe) per back-off —
     after 3, then 6, then every 7 plan-days — instead of two at the first sweep of every plan session.
3. **Page keys.** `should_limit_list_of_followings` and `hidden_following_account_count` are explained
   (`continuation-decl.ts`, `OBSERVED_NOVEL_KEYS` in `expected.ts`). The zero hidden count had been a
   numeric `vetoKey` on every following page.
4. **Probe trap removed.** `windowExperiment`'s splice targeted `/following/?count=50'`, which the ordered
   production request no longer contains, so it silently asked the ordered form. It now builds the
   plain form, where the splice matches (a reader test pins the target). It is still the wrong tool for
   a newest-first head read (it starts at offset 1400).
5. **Review.** An independent read-only review (four lenses, each finding challenged by a skeptic) found
   nothing above low severity. Fixed from it: the "asked" rule now uses the pages answered, a census
   restarts the failure streak, G waits for a fresh header, the guard line no longer reads as a confirmed
   cause, and end-to-end tests now cover the 2026-11-13 shape through the sweep, `planDaysSince` on 23-
   and 25-hour plan-days, and the drift report. Left as documented limits: see ADR 0213's amendment.
   Suggested follow-up: report `hidden_following_account_count > 0` or `should_limit_list_of_followings:
   true` as drift; explaining the keys made their values silent (no new hazard: coverage still refuses a
   list more than 2% short).

### Item 4 — can a newest-first head read replace the full read?

**For additions only, and only if such an order exists.** Not for removals, and not for the prune census.

- The plain form is ranked and re-ranked per request (a fresh `follow_ranking_token` per page; offset
  paging repeated 405 of 3,447 rows on 2026-09-20), so its head has no stable frontier.
- The only candidate is `order=date_followed_latest`, never asked. It must (a) honour `count` with a
  continuation — `earliest` ignored both, so a `latest` that does the same is another whole-list
  download and saves nothing — and (b) prove newest-first against the store's own follow times, the
  followers head's self-check (≥ 50 pairs at 0.98).
- If both hold, a following-head step (a twin of `followers-head.ts`, its own frontier in
  `reopen_state`) can name outside follows daily for one or two small requests; G becomes the rare
  re-anchor at the spacing dial, or when the head finds fewer additions than the header's increase.
- What it cannot do: name outside **unfollows** (absences need the whole list — or the click-time read,
  which every unfollow already does), end managed records before their own visit, set the first stock
  baseline, or feed the prune census, which needs a complete following list and uses the same ordered
  form.
- Risk to plan for: if `earliest` is retired and `latest` is paged-only, no whole-list form remains. The
  census's following side would then have to come from graph edges kept current by the head and the
  click-time check, with following-side absence authority off — a separate decision.

### Next steps

1. Done 2026-12-01: the owner logged in on this machine (through the probe window). The installed app is
   the 2026-11-04 build **without** these fixes: do not press Start in it before a build of this branch
   is installed, or its next session sweep re-asks the ordered form with the old hazard and no back-off.
2. Done 2026-12-01: the fixed-order request, asked once — still empty (above).
3. Done 2026-12-01: `order=date_followed_latest` at the head, once — also empty (above).
4. Next, passive (composes nothing): `EPO_PROBE=traffic` while the owner opens their following list in
   Instagram's own web UI and, if it offers a sort ("Date followed"), picks it. That shows whether
   Instagram's own client still sorts the list and with which request, without Epo asking anything.
5. Done 2026-12-02: the replacement. G is a monthly sweep (30 plan-days; retry 3, doubling to 30) that
   names follows and never removes. The census's following side is the sweep plus the graph, never
   authoritative. A manual scan sweeps first, then the owner can prune. Step 4 (passive traffic) is no longer
   needed: the web client offers no sort on this list.
5. Not done: the `enum-novel` value in the drift detail (step 5 of the first list); a design is ready
   (digits only, below the scrubber's kept-number bound). `npm run livetest` was not run.
