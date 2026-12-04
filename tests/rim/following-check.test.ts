/**
 * The following sweep (step G since 2026-12-01): the plain, re-ranked following list read once a month. It names
 * follows — every row is a real follow, written as it parses — and proves nothing missing: it never removes an edge,
 * never ends a managed record, never resets the outside count. Instagram answers the fixed order empty and the web
 * has no sort, so no whole read exists to prove an absence with.
 */
import type { Sentinel } from '@/adapter/sentinel';
import { calendarPlanDayClock } from '@/governors/plan-day-clock';
import { followingSweepPages } from '@/kernel/derive-reads';
import { checkFollowing, storeFollowingFacts } from '@/rim/following-check';
import type { WalkArgs, WalkResult } from '@/rim/list-walk-types';
import type { KnowledgeStore } from '@/store/knowledge-store';
import { setLevel } from '@/utils/logger';
import { rec } from '../kit/engine-harness';
import { FakeSentinel } from '../kit/fakes';
import { openTestStore } from '../kit/store';

beforeAll(() => setLevel('error'));

const NOW = 5_000_000;

/** A walker that lists `pks` and ends as a sweep does (the server's end, unverified), or as told. */
function listWalker(pks: readonly string[], end: Partial<WalkResult> = {}) {
  const calls: WalkArgs[] = [];
  return {
    calls,
    walkAll: async (a: WalkArgs): Promise<WalkResult> => {
      calls.push(a);
      for (const pk of pks) a.onObservation({ accountPk: pk, observedAt: NOW, source: 'following-list', fields: { username: `u${pk}` } }, null);
      return { pks: [...pks], pages: 2, complete: false, endConfirmed: false, quarantined: 0,
        reason: 'no-more-pages', stopDetail: 'unverified-end', cursor: null, ...end };
    },
  };
}

/** Epo follows a (managed); the owner followed b and c outside Epo earlier; m is Epo's queued-then-followed record. */
function setup(): KnowledgeStore {
  const store = openTestStore(':memory:');
  store.setOwnPk('ME');
  for (const pk of ['a', 'b', 'c']) store.observeEdge('ME', pk, 'follows', true, NOW - 100);
  store.upsertFollowRecord(rec({ accountPk: 'a', state: 'pending_followback', followedAt: NOW - 100 }));
  store.upsertFollowRecord(rec({ accountPk: 'm', state: 'pending_followback', followedAt: NOW - 50 }));
  store.growth.completeOutsideFollowing(new Set(['a', 'b', 'c']), calendarPlanDayClock().window(NOW).startsAt, NOW - 100);
  return store;
}

const header = (store: KnowledgeStore, following: number): void =>
  store.growth.noteOwnHeader({ at: NOW - 1, followers: 10, following });

const run = (store: KnowledgeStore, walker: ReturnType<typeof listWalker>, signal = new AbortController().signal) =>
  checkFollowing({ walker, facts: storeFollowingFacts(store, 'ME'), clock: { now: () => NOW },
    sentinel: new FakeSentinel() as unknown as Sentinel }, { ownPk: 'ME', signal });

test('a sweep writes every row as it parses and names outside follows; it ends nothing it did not see', async () => {
  const store = setup();
  header(store, 4);
  // The sweep missed a and c (re-ranked pages) and found d, an outside follow; m is Epo's own follow.
  const walker = listWalker(['b', 'd', 'm']);
  expect(await run(store, walker)).toEqual({ ok: true, complete: false, count: 3, removed: 0, added: 1 });
  for (const pk of ['a', 'b', 'c', 'd', 'm']) expect(store.getEdge('ME', pk, 'follows')?.status).toBe('active');
  expect(store.getFollowRecord('a')?.state).toBe('pending_followback');
  expect(store.getFollowRecord('m')?.state).toBe('pending_followback');
  expect(walker.calls[0]).toMatchObject({ which: 'following', readUse: 'check' });
});

test('an empty or short sweep (the 2026-11-13 shape) ends nothing and leaves the outside count alone', async () => {
  const store = setup();
  header(store, 2_000);
  const day = calendarPlanDayClock().window(NOW).startsAt;
  const outsideBefore = store.growth.outsideSince(day);
  for (const pks of [[], ['b']]) {
    expect(await run(store, listWalker(pks))).toMatchObject({ ok: true, removed: 0 });
    for (const pk of ['a', 'b', 'c']) expect(store.getEdge('ME', pk, 'follows')?.status).toBe('active');
    expect(store.getFollowRecord('a')?.state).toBe('pending_followback');
    expect(store.growth.outsideSince(day)).toBe(outsideBefore);
  }
});

test('the sweep is sized from the own header\'s following count, or the walker\'s bound without one', async () => {
  const store = setup();
  const unknown = listWalker([]);
  await run(store, unknown);
  expect(unknown.calls[0].maxPages).toBe(followingSweepPages(null));
  header(store, 2_345);
  const sized = listWalker([]);
  await run(store, sized);
  expect(sized.calls[0].maxPages).toBe(followingSweepPages(2_345));
});

test('a stagnant or page-capped sweep still names what it saw', async () => {
  const store = setup();
  for (const reason of ['stagnant', 'max-pages'] as const) {
    expect(await run(store, listWalker(['b', 'e'], { reason, stopDetail: undefined }))).toMatchObject({ ok: true, count: 2 });
  }
  expect(store.getEdge('ME', 'e', 'follows')?.status).toBe('active');
});

test('failures are typed and carry the pages Instagram answered', async () => {
  const store = setup();
  expect(await run(store, listWalker([], { reason: 'read-budget', retryAt: 9 })))
    .toEqual({ ok: false, reason: 'read-budget', retryAt: 9, pages: 2 });
  expect(await run(store, listWalker([], { reason: 'stop-requested', pages: 0 }))).toEqual({ ok: false, reason: 'stopped', pages: 0 });
  expect(await run(store, listWalker([], { reason: 'fetch-failed' }))).toEqual({ ok: false, reason: 'fetch-failed', pages: 2 });
  expect(await run(store, listWalker([], { reason: 'sentinel:walled' }))).toEqual({ ok: false, reason: 'sentinel:walled', pages: 2 });
  expect(await run(store, listWalker([], { reason: 'shape-mismatch', stopDetail: 'rows-unreadable' })))
    .toEqual({ ok: false, reason: 'shape-mismatch', pages: 2 });
});

test('landed manual and engine follows without managed records are never charged as outside follows', async () => {
  const store = setup();
  store.recordAction('manual', 'follow', 'ok', NOW - 1);
  store.observe({ accountPk: 'private', observedAt: NOW - 200, source: 'profile', fields: { isPrivate: true } });
  store.recordAction('private', 'follow', 'ok', NOW - 200); // an earlier request accepted after the baseline
  const i = store.beginEffectIntent({ accountPk: 'intent', username: 'intent', action: 'follow', channel: 'manual', at: NOW - 2 });
  store.markEffectDispatched(i.id, NOW - 2);
  store.settleEffectIntent(i.id, { result: 'ok', at: NOW - 1, ledger: 'none' });
  expect(await run(store, listWalker(['a', 'b', 'c', 'manual', 'private', 'intent', 'outside']))).toMatchObject({ added: 1 });
});

test('a verified removal ends the exemption of an older Epo follow before an outside refollow', async () => {
  const store = setup();
  store.recordAction('old', 'follow', 'ok', NOW - 200);
  store.observeEdge('ME', 'old', 'follows', false, NOW - 100);
  expect(await run(store, listWalker(['a', 'b', 'c', 'old']))).toMatchObject({ added: 1 });
  expect(store.getEdge('ME', 'old', 'follows')?.status).toBe('active');
});
