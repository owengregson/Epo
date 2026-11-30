# Following list: the fixed-order read answers empty — handoff (2026-11-13)

Status: **diagnosed, not fixed.** No production code changed; only the probe recorder
(`src/probe/probe-main.ts`). Branch: `fix/following-list-ordered-form`.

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
