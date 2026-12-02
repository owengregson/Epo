/**
 * The following check (step G, spec §9.1–9.3): our own following list read whole — the ordered
 * response plus one plain probe, through the walker's whole-list rule — so outside changes are known
 * exactly. Each row is written as it parses; only a verified-complete read that covers the own header
 * removes an edge: managed records the owner unfollowed become `external`, and accounts the owner
 * followed are outside follows. A "complete" read short of the header proves nothing (2026-11-13).
 */

import type { Sentinel } from '@/adapter/sentinel';
import type { Observation } from '@/adapter/surface-types';
import { coversHeader } from '@/kernel/derive-reentry';
import type { PlanDayClock } from '@/kernel/plan';
import { BOUNDS_REENTRY } from '@/kernel/reentry-policy';
import type { ListPageWalker } from '@/rim/list-page-walker';
import type { KnowledgeStore } from '@/store/knowledge-store';
import type { FollowState } from '@/store/types';
import * as logger from '@/utils/logger';

export type FollowingCheckResult =
  | { readonly ok: true; readonly complete: true; readonly count: number; readonly removed: number; readonly added: number }
  | { readonly ok: false; readonly reason: 'read-budget' | 'shape-mismatch' | 'fetch-failed' | 'incomplete'
      | `sentinel:${string}` | 'stopped'; readonly retryAt?: number;
      /** Pages Instagram answered before the check ended: a stop or a refused budget after page 1 still asked. */
      readonly pages: number };

/** The narrow store port the check reads and writes. */
export interface FollowingFacts {
  /** Who we follow by the graph before the read. */
  activeFollowing(): ReadonlySet<string>;
  /** The own profile header's following count, the evidence a whole read must cover; null when never read. */
  expectedFollowing(): number | null;
  /** One row of the list: the account and our edge to it, as it parses. */
  observeRow(obs: Observation): void;
  /** A verified absence: our edge to `pk` ended outside Epo. */
  removeFollowing(pk: string, at: number): void;
  /** Whether Epo manages a follow of `pk` (its follow is Epo's, not an outside one). */
  managed(pk: string): boolean;
  noteOutside?(pk: string): void;
  completeOutside?(seen: ReadonlySet<string>, at: number): number;
  /** A managed record the owner unfollowed outside Epo becomes `external`. */
  endManaged(pk: string, at: number): void;
}

/** The record states in which Epo follows the account. */
const FOLLOWING_STATES: ReadonlySet<FollowState> = new Set<FollowState>(['pending_followback', 'followed_back',
  'unfollow_queued', 'kept']);

/** The store as the check's port. */
export function storeFollowingFacts(store: Pick<KnowledgeStore, 'accountsWeFollow' | 'observe' | 'observeEdge'
  | 'getFollowRecord' | 'upsertFollowRecord' | 'growth' | 'getEdge'>, ownPk: string, planDay: Pick<PlanDayClock, 'window'>): FollowingFacts {
  const managedRecord = (pk: string) => {
    const rec = store.getFollowRecord(pk);
    return rec !== null && FOLLOWING_STATES.has(rec.state) ? rec : null;
  };
  return {
    activeFollowing: () => store.accountsWeFollow(),
    expectedFollowing: () => store.growth.latestOwnHeader()?.following ?? null,
    noteOutside: (pk) => store.growth.outsideFollowing.observe(pk),
    completeOutside: (seen, at) => store.growth.completeOutsideFollowing(seen, planDay.window(at).startsAt, at),
    observeRow: (obs) => {
      store.observe(obs);
      store.observeEdge(ownPk, obs.accountPk, 'follows', true, obs.observedAt);
    },
    removeFollowing: (pk, at) => store.observeEdge(ownPk, pk, 'follows', false, at),
    managed: (pk) => {
      if (managedRecord(pk) !== null) return true;
      const edge = store.getEdge(ownPk, pk, 'follows');
      return store.growth.outsideFollowing.epoFollowing(pk, edge?.status === 'removed' ? edge.lastConfirmedAt : null);
    },
    endManaged: (pk, at) => {
      const rec = managedRecord(pk);
      if (rec !== null) store.upsertFollowRecord({ ...rec, state: 'external', reconciledAt: at });
    },
  };
}

export interface FollowingCheckDeps {
  readonly walker: Pick<ListPageWalker, 'walkAll'>;
  readonly facts: FollowingFacts;
  readonly clock: { now(): number };
  readonly sentinel: Sentinel;
}

const FAILURES: ReadonlySet<string> = new Set(['read-budget', 'shape-mismatch', 'fetch-failed']);

/** Read the whole following list; verified-complete or a typed failure (facts kept either way). */
export async function checkFollowing(d: FollowingCheckDeps, a: { readonly ownPk: string; readonly signal: AbortSignal }):
  Promise<FollowingCheckResult> {
  const before = d.facts.activeFollowing();
  const seen = new Set<string>();
  let added = 0;
  const walk = await d.walker.walkAll({
    pk: a.ownPk, which: 'following', sentinel: d.sentinel, readUse: 'check',
    maxPages: BOUNDS_REENTRY.FOLLOWING_WALK_PAGES, shouldStop: () => a.signal.aborted,
    onObservation: (obs) => {
      if (!seen.has(obs.accountPk)) {
        seen.add(obs.accountPk);
        if (!before.has(obs.accountPk) && !d.facts.managed(obs.accountPk)) {
          added += 1;
          d.facts.noteOutside?.(obs.accountPk);
        }
      }
      d.facts.observeRow(obs);
    },
  });
  const retry = walk.retryAt === undefined ? {} : { retryAt: walk.retryAt };
  const pages = walk.pages;
  if (walk.reason === 'stop-requested') return { ok: false, reason: 'stopped', pages };
  if (FAILURES.has(walk.reason)) return { ok: false, reason: walk.reason as 'read-budget', ...retry, pages };
  if (walk.reason.startsWith('sentinel:')) return { ok: false, reason: walk.reason as `sentinel:${string}`, pages };
  // Only a proven whole list with every row read may turn an absence into a verdict.
  if (!walk.complete || walk.quarantined > 0) {
    logger.warn('rim.following-check: the list did not read whole, no verdicts', { reason: walk.reason,
      pages, quarantined: walk.quarantined });
    return { ok: false, reason: 'incomplete', pages };
  }
  // Completion is the walk's opinion; the header's count is the evidence (census-authority.ts). An empty or short
  // list, or no header, ends no edge and resets no outside count.
  const known = d.facts.expectedFollowing();
  if (!coversHeader(seen.size, known, walk.quarantined)) {
    logger.warn('rim.following-check: the list does not cover the own header, no verdicts', { listed: seen.size, known });
    return { ok: false, reason: 'incomplete', pages };
  }
  const at = d.clock.now();
  let removed = 0;
  for (const pk of before) {
    if (seen.has(pk)) continue;
    d.facts.removeFollowing(pk, at);
    d.facts.endManaged(pk, at);
    removed += 1;
  }
  added = d.facts.completeOutside?.(seen, at) ?? added;
  logger.info('rim.following-check: the following list read whole', { count: seen.size, added, removed });
  return { ok: true, complete: true, count: seen.size, removed, added };
}
