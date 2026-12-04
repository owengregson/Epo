/**
 * The following sweep (step G, spec §9.1–9.3, amended 2026-12-01): our own following list read once a month in
 * the plain form, which Instagram re-ranks per request, to the server's end. Every row is a real follow, written as
 * it parses (account, our edge, a newly seen outside follow noted). A sweep proves nothing missing, so it never
 * removes an edge, ends a managed record or resets the outside count: unfollows are verified at the click (ADR 0213)
 * and the outside count stays header-based. The fixed order that once read the list whole now answers empty.
 */

import type { Sentinel } from '@/adapter/sentinel';
import type { Observation } from '@/adapter/surface-types';
import { followingSweepPages } from '@/kernel/derive-reads';
import type { ListPageWalker } from '@/rim/list-page-walker';
import type { KnowledgeStore } from '@/store/knowledge-store';
import type { FollowState } from '@/store/types';
import * as logger from '@/utils/logger';

export type FollowingCheckResult =
  | { readonly ok: true; readonly complete: false; readonly count: number; readonly removed: 0; readonly added: number }
  | { readonly ok: false; readonly reason: 'read-budget' | 'shape-mismatch' | 'fetch-failed'
      | `sentinel:${string}` | 'stopped'; readonly retryAt?: number;
      /** Pages Instagram answered before the sweep ended: a stop or a refused budget after page 1 still asked. */
      readonly pages: number };

/** The narrow store port the sweep reads and writes. */
export interface FollowingFacts {
  /** Who we follow by the graph before the sweep. */
  activeFollowing(): ReadonlySet<string>;
  /** The own profile header's following count, which sizes the sweep; null when never read. */
  expectedFollowing(): number | null;
  /** One row of the list: the account and our edge to it, as it parses. */
  observeRow(obs: Observation): void;
  /** Whether Epo manages a follow of `pk` (its follow is Epo's, not an outside one). */
  managed(pk: string): boolean;
  /** A follow the graph did not hold and Epo did not make: an outside follow, now named. */
  noteOutside(pk: string): void;
}

/** The record states in which Epo follows the account. */
const FOLLOWING_STATES: ReadonlySet<FollowState> = new Set<FollowState>(['pending_followback', 'followed_back',
  'unfollow_queued', 'kept']);

/** The store as the sweep's port. */
export function storeFollowingFacts(store: Pick<KnowledgeStore, 'accountsWeFollow' | 'observe' | 'observeEdge'
  | 'getFollowRecord' | 'growth' | 'getEdge'>, ownPk: string): FollowingFacts {
  return {
    activeFollowing: () => store.accountsWeFollow(),
    expectedFollowing: () => store.growth.latestOwnHeader()?.following ?? null,
    noteOutside: (pk) => store.growth.outsideFollowing.observe(pk),
    observeRow: (obs) => {
      store.observe(obs);
      store.observeEdge(ownPk, obs.accountPk, 'follows', true, obs.observedAt);
    },
    managed: (pk) => {
      const rec = store.getFollowRecord(pk);
      if (rec !== null && FOLLOWING_STATES.has(rec.state)) return true;
      const edge = store.getEdge(ownPk, pk, 'follows');
      return store.growth.outsideFollowing.epoFollowing(pk, edge?.status === 'removed' ? edge.lastConfirmedAt : null);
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

/** Sweep the following list: the follows it named (facts kept either way), or a typed failure. */
export async function checkFollowing(d: FollowingCheckDeps, a: { readonly ownPk: string; readonly signal: AbortSignal }):
  Promise<FollowingCheckResult> {
  const before = d.facts.activeFollowing();
  const seen = new Set<string>();
  let added = 0;
  const walk = await d.walker.walkAll({
    pk: a.ownPk, which: 'following', sentinel: d.sentinel, readUse: 'check',
    maxPages: followingSweepPages(d.facts.expectedFollowing()), shouldStop: () => a.signal.aborted,
    onObservation: (obs) => {
      if (!seen.has(obs.accountPk)) {
        seen.add(obs.accountPk);
        if (!before.has(obs.accountPk) && !d.facts.managed(obs.accountPk)) {
          added += 1;
          d.facts.noteOutside(obs.accountPk);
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
  // The server's end, a stagnant re-ranked stretch or the page bound: the sweep named what it saw, nothing more.
  logger.info('rim.following-check: the following sweep ended', { count: seen.size, added, pages, reason: walk.reason });
  return { ok: true, complete: false, count: seen.size, removed: 0, added };
}
