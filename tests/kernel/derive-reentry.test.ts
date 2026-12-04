/**
 * The reopen derivations (D10, spec §9.5, §9.13): the weekly cycle is derived, not a new number, and
 * equals today's seven-day windows; the head walk, its allowance, the page size and the order check.
 */
import fc from 'fast-check';
import { CENSUS_POLICY } from '@/kernel/census-policy';
import { driftConfirmThreshold } from '@/kernel/derive';
import { censusFollowerPages, followingSweepPages } from '@/kernel/derive-reads';
import {
  coversHeader, followingBackoffPlanDays, frontierRun, headPageAllowance, headWalkPages, measuredRowsPerPage, minOrderPairs,
  orderAgreementRequired, orderVerdict, WEEKLY_CYCLE,
} from '@/kernel/derive-reentry';
import { EMPIRICAL } from '@/kernel/fundamentals';
import { BOUNDS, POLICY } from '@/kernel/policy';
import { BOUNDS_REENTRY } from '@/kernel/reentry-policy';

test('WEEKLY_CYCLE is the period of the weekly activity shape', () => {
  expect(WEEKLY_CYCLE).toBe(EMPIRICAL.HUMAN_CIRCADIAN.dayOfWeek.length);
  expect(WEEKLY_CYCLE).toBe(7);
});

test('the reentry bounds are the spec values', () => {
  // FOLLOWING_WALK_PAGES: the following pages the plan books each day (the sweep draws the rest from the shared total).
  // FOLLOWING_SPACING_PLAN_DAYS: the owner's monthly sweep; FOLLOWING_RETRY_PLAN_DAYS: the first wait after a failed one.
  expect(BOUNDS_REENTRY).toEqual({ MIN_ROWS_PER_PAGE: 10, FRONTIER_PAGES_MAX: 5, FOLLOWING_WALK_PAGES: 2,
    FOLLOWING_SPACING_PLAN_DAYS: 30, FOLLOWING_RETRY_PLAN_DAYS: 3 });
});

describe('followingBackoffPlanDays: the wait after failed following sweeps', () => {
  const R = BOUNDS_REENTRY.FOLLOWING_RETRY_PLAN_DAYS;
  const N = BOUNDS_REENTRY.FOLLOWING_SPACING_PLAN_DAYS;

  test('the retry wait, doubling per failure, never past the monthly spacing: 3, 6, 12, 24, 30', () => {
    expect([1, 2, 3, 4, 5, 9, 1_000].map(followingBackoffPlanDays)).toEqual([3, 6, 12, 24, 30, 30, 30]);
  });

  test('a count of zero or below, or a fraction, reads as the first failure', () => {
    expect(followingBackoffPlanDays(0)).toBe(R);
    expect(followingBackoffPlanDays(-3)).toBe(R);
    expect(followingBackoffPlanDays(Number.NaN)).toBe(R);
    expect(followingBackoffPlanDays(1.7)).toBe(R);
  });

  test('law: a whole number of plan-days, never below the retry wait, never past the spacing, never shrinking', () => {
    fc.assert(fc.property(fc.integer({ min: -5, max: 200 }), (k) => {
      const d = followingBackoffPlanDays(k);
      return Number.isInteger(d) && d >= R && d <= N && followingBackoffPlanDays(k + 1) >= d;
    }), { numRuns: 300, seed: 20261130 });
  });
});

describe('followingSweepPages: the page bound of the monthly sweep', () => {
  test('sized from the following count like a census list, with the census fallback and cap', () => {
    expect(followingSweepPages(2_000)).toBe(censusFollowerPages(2_000, 50));
    expect(followingSweepPages(2_000)).toBeGreaterThanOrEqual(Math.ceil(2_000 / 50));
    expect(followingSweepPages(null)).toBe(BOUNDS.RIM.LIST_WALK_MAX_PAGES);
    expect(followingSweepPages(10_000_000)).toBe(CENSUS_POLICY.maxWalkPages);
  });
});

describe('coversHeader: when absence in a list is a verdict', () => {
  test('the 2026-11-13 shapes prove nothing: an empty or short list against a large header, or no header', () => {
    expect(coversHeader(0, 3_500, 0)).toBe(false);
    expect(coversHeader(50, 3_500, 0)).toBe(false);
    expect(coversHeader(3_499, null, 0)).toBe(false);
    expect(coversHeader(3_499, undefined, 0)).toBe(false);
  });

  test('a whole read one short of a large header is a verdict; unreadable rows never are', () => {
    expect(coversHeader(3_499, 3_500, 0)).toBe(true);
    expect(coversHeader(3_499, 3_500, 1)).toBe(false);
  });

  test('law: a verdict exactly when the list meets the census share of a known header and every row read', () => {
    fc.assert(fc.property(fc.nat({ max: 5_000 }), fc.option(fc.nat({ max: 5_000 })), fc.nat({ max: 3 }), (listed, known, q) =>
      coversHeader(listed, known, q) === (q === 0 && known !== null && listed >= known * POLICY.CENSUS_ABSENCE_COVERAGE)),
    { numRuns: 500, seed: 20261130 });
  });
});

describe('the head walk and the frontier (spec §9.5)', () => {
  const MAX = BOUNDS_REENTRY.FRONTIER_PAGES_MAX;
  const MIN = BOUNDS_REENTRY.MIN_ROWS_PER_PAGE;
  const need = fc.record({
    identifiedSinceFrontier: fc.integer({ min: 0, max: 400 }),
    unexplainedGains: fc.integer({ min: 0, max: 400 }),
    rowsPerPage: fc.option(fc.double({ min: 1, max: 60, noNaN: true })),
    pagesAvailable: fc.integer({ min: 0, max: 50 }),
  });

  test('a frontier run is the drift-confirmation count; the order check needs 50 pairs at 0.98', () => {
    expect(frontierRun()).toBe(driftConfirmThreshold());
    expect(frontierRun()).toBe(2);
    expect(orderAgreementRequired()).toBe(POLICY.CENSUS_ABSENCE_COVERAGE);
    expect(minOrderPairs()).toBe(50);
  });

  test('head-walk pages: the gains over the page size plus the run, never past the bounds', () => {
    expect(headWalkPages({ identifiedSinceFrontier: 0, unexplainedGains: 0, rowsPerPage: 25, pagesAvailable: 9 })).toBe(2);
    expect(headWalkPages({ identifiedSinceFrontier: 30, unexplainedGains: 20, rowsPerPage: 25, pagesAvailable: 9 })).toBe(4);
    expect(headWalkPages({ identifiedSinceFrontier: 900, unexplainedGains: 0, rowsPerPage: 25, pagesAvailable: 9 })).toBe(MAX);
    expect(headWalkPages({ identifiedSinceFrontier: 10, unexplainedGains: 0, rowsPerPage: 25, pagesAvailable: 1 })).toBe(1);
    // A page size below the fault floor sizes like the floor.
    expect(headWalkPages({ identifiedSinceFrontier: 12, unexplainedGains: 0, rowsPerPage: 3, pagesAvailable: 9 })).toBe(4);
  });

  test('head-walk pages are monotone in both gain terms and bounded (law L1: only the delta)', () => {
    fc.assert(fc.property(need, fc.integer({ min: 0, max: 50 }), (n, more) => {
      const pages = headWalkPages(n);
      expect(pages).toBeGreaterThanOrEqual(0);
      expect(pages).toBeLessThanOrEqual(Math.min(MAX, n.pagesAvailable));
      expect(headWalkPages({ ...n, identifiedSinceFrontier: n.identifiedSinceFrontier + more })).toBeGreaterThanOrEqual(pages);
      expect(headWalkPages({ ...n, unexplainedGains: n.unexplainedGains + more })).toBeGreaterThanOrEqual(pages);
    }));
  });

  test('the per-walk allowance sizes a hint the same way, bounded by the frontier term', () => {
    expect(headPageAllowance({ gainsHint: 0, rowsPerPage: null })).toBe(2);
    expect(headPageAllowance({ gainsHint: 15, rowsPerPage: null })).toBe(4);
    expect(headPageAllowance({ gainsHint: 1_000, rowsPerPage: 25 })).toBe(MAX);
    fc.assert(fc.property(fc.integer({ min: 0, max: 500 }), fc.integer({ min: 0, max: 50 }), (g, more) => {
      expect(headPageAllowance({ gainsHint: g + more, rowsPerPage: 20 })).toBeGreaterThanOrEqual(
        headPageAllowance({ gainsHint: g, rowsPerPage: 20 }));
    }));
  });

  test('a measured page size below the fault floor never replaces the prior', () => {
    expect(measuredRowsPerPage({ rows: 100, fullPages: 4 }, null)).toBe(25);
    expect(measuredRowsPerPage({ rows: 18, fullPages: 3 }, 22)).toBe(22);
    expect(measuredRowsPerPage({ rows: 7, fullPages: 0 }, 22)).toBe(22);
    expect(measuredRowsPerPage({ rows: MIN * 2, fullPages: 2 }, null)).toBe(MIN);
  });

  test('the order verdict needs enough pairs; then agreement decides', () => {
    expect(orderVerdict(49, 49, 'unverified')).toBe('unverified');
    expect(orderVerdict(49, 0, 'newest-first')).toBe('newest-first');
    expect(orderVerdict(50, 49, 'unverified')).toBe('newest-first');
    expect(orderVerdict(50, 48, 'newest-first')).toBe('unverified');
  });
});
