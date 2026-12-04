/**
 * The protection gate (spec §7.4–7.5): selection judges the stored facts, the click judges only the
 * fresh observation's own fields, and a keeping verdict stamps the record with its plan-paced re-check.
 * Under "only if they follow you back" (ADR 0214 amendment 2026-12-03) selection reads follow-back from the
 * graph, the click from the visit.
 */
import {
  freshSubject, keepRecord, keptStampFor, releaseRecord, releaseTarget, selectionVerdict, storedSubject,
} from '@/engine/protection-gate';
import { createProtectionPort } from '@/engine/protection-port';
import { FakeClock } from '@/governors/clock';
import { calendarPlanDayClock } from '@/governors/plan-day-clock';
import type { ProtectionSettings } from '@/shared/settings-model';
import { compileProtection, type ProtectionSubject, protectionVerdict } from '@/shared/unfollow-protection';
import type { KnowledgeStore } from '@/store/knowledge-store';
import type { FollowRecord, Observation } from '@/store/types';
import { MS_PER_DAY } from '@/timing/units';
import { memoryStore } from '../kit/store';

const T0 = Date.parse('2026-11-03T12:00:00');
const words = (...ws: string[]): ProtectionSettings => ({
  accounts: [], words: ws.map((text) => ({ text, addedAt: 0 })), wordMatch: 'anywhere', wordKeep: 'always', keepVerified: false,
});
const index = (p: ProtectionSettings) => compileProtection(p, 'ready', 1);

let store: KnowledgeStore;
beforeEach(() => { store = memoryStore(); });
afterEach(() => store.close());

const observe = (pk: string, fields: Observation['fields'], at = T0): Observation => {
  const obs: Observation = { accountPk: pk, observedAt: at, source: 'profile', fields };
  store.observe(obs);
  return obs;
};

test('the stored subject carries the folded row; an unseen account has no facts', () => {
  observe('1', { username: 'jane', bio: 'Café owner', isVerified: true });
  expect(storedSubject(store, '1')).toEqual({ pk: '1', username: 'jane', bio: 'Café owner', isVerified: true });
  expect(storedSubject(store, 'nobody')).toEqual({ pk: 'nobody', username: null, bio: undefined, isVerified: undefined });
});

test('a stored bio that matches protects at selection, even when stale', () => {
  observe('1', { username: 'jane', bio: 'my cafe' });
  expect(selectionVerdict(store, '1', index(words('cafe')))).toEqual({ kind: 'protected', by: 'bio-word', match: 'cafe' });
});

test('the click judges the fresh fields only: a body without biography is unknown though the store matches', () => {
  observe('1', { username: 'jane', bio: 'my cafe' }, T0 - MS_PER_DAY);
  const fresh = observe('1', { username: 'jane' });
  expect(storedSubject(store, '1').bio).toBe('my cafe');
  expect(protectionVerdict(freshSubject(fresh, 'jane', true), index(words('cafe')))).toEqual({ kind: 'unknown', missing: 'bio' });
});

test('the click sees a new bio the store has not yet folded the old one away from', () => {
  observe('1', { username: 'jane', bio: 'photographer' }, T0 - MS_PER_DAY);
  const fresh: Observation = { accountPk: '1', observedAt: T0, source: 'profile', fields: { bio: 'now a cafe' } };
  expect(selectionVerdict(store, '1', index(words('cafe')))).toEqual({ kind: 'clear' });
  expect(protectionVerdict(freshSubject(fresh, 'jane', true), index(words('cafe'))))
    .toEqual({ kind: 'protected', by: 'bio-word', match: 'cafe' });
});

test('a null bio, verified flag or follow-back flag reads as absent, never as a fact', () => {
  const obs = { accountPk: '1', observedAt: T0, source: 'profile', fields: { bio: null, isVerified: null } } as unknown as Observation;
  expect(freshSubject(obs, 'jane', null)).toStrictEqual({ pk: '1', username: 'jane', bio: undefined, isVerified: undefined,
    followsBack: undefined });
  expect(freshSubject(obs, 'jane', true).followsBack).toBe(true);
  expect(freshSubject(obs, 'jane', false).followsBack).toBe(false);
});

describe('"only if they follow you back" (wordKeep: followers, owner 2026-12-03)', () => {
  const subject = (over: Partial<ProtectionSubject> = {}): ProtectionSubject =>
    ({ pk: '1', username: 'jane', bio: 'my cafe', isVerified: false, followsBack: true, ...over });
  const bioWord = { kind: 'protected', by: 'bio-word', match: 'cafe' };
  const followersOnly = (...ws: string[]) => compileProtection({ ...words(...ws), wordKeep: 'followers' }, 'ready', 1);

  test('"always", the default, keeps a matching bio whatever the follow-back', () => {
    for (const followsBack of [true, false, undefined]) {
      expect(protectionVerdict(subject({ followsBack }), index(words('cafe')))).toEqual(bioWord);
      expect(protectionVerdict(subject({ bio: undefined, followsBack }), index(words('cafe')))).toEqual({ kind: 'unknown', missing: 'bio' });
    }
  });

  test('a matching bio keeps a follower and one whose follow-back is unread; a non-follower is clear', () => {
    expect(protectionVerdict(subject(), followersOnly('cafe'))).toEqual(bioWord);
    expect(protectionVerdict(subject({ followsBack: undefined }), followersOnly('cafe'))).toEqual(bioWord);
    expect(protectionVerdict(subject({ followsBack: false }), followersOnly('cafe'))).toEqual({ kind: 'clear' });
  });

  test('an unread bio is unknown only while it could protect: for a non-follower it is clear', () => {
    expect(protectionVerdict(subject({ bio: undefined }), followersOnly('cafe'))).toEqual({ kind: 'unknown', missing: 'bio' });
    expect(protectionVerdict(subject({ bio: undefined, followsBack: false }), followersOnly('cafe'))).toEqual({ kind: 'clear' });
    // The verified rule still waits on its own fact.
    const verified = compileProtection({ ...words('cafe'), wordKeep: 'followers', keepVerified: true }, 'ready', 1);
    expect(protectionVerdict(subject({ bio: undefined, isVerified: undefined, followsBack: false }), verified))
      .toEqual({ kind: 'unknown', missing: 'verified' });
  });

  test('people on the list and verified accounts are kept whether or not they follow back', () => {
    const rules = compileProtection({ ...words('cafe'), wordKeep: 'followers', keepVerified: true,
      accounts: [{ pk: '1', username: 'jane', linkedAt: 1, formerUsernames: [], addedAt: 0, source: 'you', valid: true }] }, 'ready', 1);
    expect(protectionVerdict(subject({ followsBack: false }), rules)).toEqual({ kind: 'protected', by: 'account', match: '1' });
    expect(protectionVerdict(subject({ pk: '2', isVerified: true, followsBack: false }), rules))
      .toEqual({ kind: 'protected', by: 'verified', match: 'verified' });
  });

  test('selection reads follow-back from the graph: unknown before the own account, then its active edge', () => {
    observe('1', { username: 'jane', bio: 'my cafe' });
    expect(storedSubject(store, '1').followsBack).toBeUndefined();
    expect(selectionVerdict(store, '1', followersOnly('cafe'))).toEqual(bioWord);
    store.setOwnPk('ME');
    expect(storedSubject(store, '1').followsBack).toBe(false);
    expect(selectionVerdict(store, '1', followersOnly('cafe'))).toEqual({ kind: 'clear' });
    expect(selectionVerdict(store, '1', index(words('cafe')))).toEqual(bioWord);
    store.observeEdge('1', 'ME', 'follows', true, T0);
    expect(selectionVerdict(store, '1', followersOnly('cafe'))).toEqual(bioWord);
    store.observeEdge('1', 'ME', 'follows', false, T0 + 1);
    expect(selectionVerdict(store, '1', followersOnly('cafe'))).toEqual({ kind: 'clear' });
  });
});

test('a rule match keeps without a re-check; an unreadable fact re-checks 1, 2, 4, 8 plan-days apart', () => {
  const clock = new FakeClock(T0);
  const port = createProtectionPort({ index: () => index(words('cafe')), clock, dayClock: calendarPlanDayClock({ now: () => clock.now() }) });
  expect(keptStampFor({ kind: 'protected', by: 'account', match: '1' }, T0, 3, port))
    .toEqual({ reason: 'account', match: '1', at: T0, recheckAt: null, checks: 0 });
  const waits: number[] = [];
  let checks = 0;
  for (let i = 0; i < 5; i++) {
    const s = keptStampFor({ kind: 'unknown', missing: 'bio' }, T0, checks, port);
    expect(s).toMatchObject({ reason: 'unreadable-bio', match: null, at: T0 });
    waits.push(Math.round(((s.recheckAt ?? 0) - T0) / MS_PER_DAY));
    checks = s.checks;
  }
  expect(waits).toEqual([1, 2, 4, 8, 8]);
});

test('keep and release move the record; release goes back to where the follow-back evidence puts it', () => {
  const base: FollowRecord = { accountPk: '1', targetPk: null, state: 'unfollow_queued', retryCount: 0, followedAt: 1 };
  store.upsertFollowRecord(base);
  keepRecord(store, base, { reason: 'verified', match: 'verified', at: T0, recheckAt: null, checks: 0 });
  expect(store.getFollowRecord('1')?.state).toBe('kept');
  releaseRecord(store, store.getFollowRecord('1') as FollowRecord);
  expect(store.getFollowRecord('1')?.state).toBe('pending_followback');
  expect(releaseTarget({ ...base, followedBackAt: 5 })).toBe('followed_back');
  expect(releaseTarget({ ...base, followbackObservedAt: 5 })).toBe('followed_back');
});
