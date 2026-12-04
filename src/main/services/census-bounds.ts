import type { PlanView } from '@/governors/plan-types';
import { censusFollowerPages, censusPagesMax, followingSweepPages } from '@/kernel/derive-reads';
import { EXPLORATION_POLICY } from '@/kernel/exploration-policy';
import { censusWalkMax } from '@/kernel/plan/reads';

/**
 * A census fits the followers list in the open session (an over-bound header refuses before either list); the
 * following sweep (2026-12-01) takes what the session has left, up to its own bound — it names follows and proves
 * nothing missing, so a short sweep costs names, never a census.
 */
export function censusBounds(view: PlanView, header: { followers: number | null; following?: number | null },
  rowsPerPage: number | null): { followers: number; following: number; walkMax: number } {
  const fallback = EXPLORATION_POLICY.rowsPerSlice / EXPLORATION_POLICY.pagesPerSlice;
  const capped = censusPagesMax(header, rowsPerPage, fallback);
  const followers = header.followers === null ? capped : Math.max(capped, censusFollowerPages(header.followers, rowsPerPage ?? fallback));
  const session = view.open === null ? undefined : view.sessions[view.open.idx];
  const walkMax = censusWalkMax({ remainingMs: (session?.closesAt ?? view.at) - view.at, tempo: view.tempo });
  const following = Math.max(0, Math.min(followingSweepPages(header.following ?? null), walkMax - followers));
  return { followers, following, walkMax };
}
