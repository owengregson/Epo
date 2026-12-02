/**
 * The candidate score (owner's quality model, 2026-12-01): followers and following each peak around 6,000 on a
 * log scale; following ÷ followers scores full from 1:1 to 2:1; private accounts get an edge; shared followers are
 * a medium signal (nothing below 2, about 0.95 of the private edge at 5, rising to a flat top at 20). Normalised so
 * an ideal account scores 1.
 */
import fc from 'fast-check';
import {
  mutualBonus,
  ratioScore,
  SCORER_DEFAULTS,
  type ScorerConfig,
  scoreCandidate,
  sizeScore,
} from '@/engine/scorer';
import { SETTINGS_POLICY } from '@/kernel/settings-policy';
import type { AccountState } from '@/store/types';

const cfg: ScorerConfig = SCORER_DEFAULTS;
const { SIZE_CURVE, RATIO_BAND_SCORE, PRIVATE_EDGE, MUTUAL_CURVE } = SETTINGS_POLICY;

/** Build an AccountState from partial fields with sensible bookkeeping defaults. */
const acct = (fields: Partial<AccountState>): AccountState => ({
  pk: '1',
  enrichment: 'profiled',
  firstSeenAt: 0,
  lastSeenAt: 0,
  ...fields,
});
const score = (fields: Partial<AccountState>, c: ScorerConfig = cfg): number => scoreCandidate(acct(fields), c).score;

describe('ratioScore: following ÷ followers, full from 1:1 to 2:1', () => {
  test('the plateau spans 1.0 to 2.0', () => {
    for (const r of [1.0, 1.2, 1.5, 1.8, 2.0]) expect(ratioScore(r, cfg)).toBe(1);
  });

  test('the band points score the fixed band value; the hard edges and beyond score 0', () => {
    expect(ratioScore(cfg.bandLow, cfg)).toBeCloseTo(RATIO_BAND_SCORE);
    expect(ratioScore(cfg.bandHigh, cfg)).toBeCloseTo(RATIO_BAND_SCORE);
    for (const r of [cfg.hardLow, cfg.hardHigh, 0.4, 4.5]) expect(ratioScore(r, cfg)).toBe(0);
  });

  test('rises into the plateau, falls after it, and is continuous', () => {
    let prev = -1;
    for (let r = cfg.hardLow; r <= cfg.peakLow + 1e-9; r += 0.01) {
      expect(ratioScore(r, cfg)).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = ratioScore(r, cfg);
    }
    prev = 2;
    for (let r = cfg.peakHigh; r <= cfg.hardHigh + 1e-9; r += 0.01) {
      expect(ratioScore(r, cfg)).toBeLessThanOrEqual(prev + 1e-9);
      prev = ratioScore(r, cfg);
    }
    for (const bp of [cfg.hardLow, cfg.bandLow, cfg.peakLow, cfg.peakHigh, cfg.bandHigh, cfg.hardHigh]) {
      expect(ratioScore(bp - 1e-6, cfg)).toBeCloseTo(ratioScore(bp + 1e-6, cfg), 4);
    }
  });

  test('the band value is its own, not the queue floor', () => {
    expect(ratioScore(cfg.bandLow, { ...cfg, bandEdgeScore: 0.9 })).toBeCloseTo(RATIO_BAND_SCORE);
  });
});

describe('sizeScore: followers and following each peak around 6,000', () => {
  test('0 at or below the floor, 1 at the peak, the soft value past it, 0 at the far edge', () => {
    expect(sizeScore(0)).toBe(0);
    expect(sizeScore(SIZE_CURVE.zeroAt)).toBe(0);
    expect(sizeScore(SIZE_CURVE.peak)).toBe(1);
    expect(sizeScore(SIZE_CURVE.softAt)).toBeCloseTo(SIZE_CURVE.softScore);
    expect(sizeScore(SIZE_CURVE.zeroAbove)).toBe(0);
    expect(sizeScore(1_000_000)).toBe(0);
  });

  test('log scale: halfway between the floor and the peak (geometric mean) scores one half', () => {
    expect(sizeScore(Math.sqrt(SIZE_CURVE.zeroAt * SIZE_CURVE.peak))).toBeCloseTo(0.5, 6);
  });

  test('law: rises up to the peak, falls after it, stays in [0, 1]', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 200_000 }), fc.integer({ min: 0, max: 200_000 }), (a, b) => {
      const [lo, hi] = a <= b ? [a, b] : [b, a];
      const s = sizeScore(lo);
      if (s < 0 || s > 1) return false;
      if (hi <= SIZE_CURVE.peak) return sizeScore(hi) >= s;
      if (lo >= SIZE_CURVE.peak) return sizeScore(hi) <= s;
      return true;
    }), { numRuns: 500, seed: 20261201 });
  });
});

describe('mutualBonus: a medium signal', () => {
  const solid = MUTUAL_CURVE.solidVsPrivate * PRIVATE_EDGE;

  test('nothing below 2 shared followers; something at 2', () => {
    expect(mutualBonus(undefined, cfg)).toBe(0);
    expect(mutualBonus(0, cfg)).toBe(0);
    expect(mutualBonus(1, cfg)).toBe(0);
    expect(mutualBonus(2, cfg)).toBeGreaterThan(0);
  });

  test('about 0.95 of the private edge at 5, still rising after, flat from 20', () => {
    expect(mutualBonus(MUTUAL_CURVE.solid, cfg)).toBeCloseTo(solid, 9);
    expect(mutualBonus(10, cfg)).toBeGreaterThan(solid);
    expect(mutualBonus(19, cfg)).toBeLessThan(cfg.mutualWeight);
    expect(mutualBonus(20, cfg)).toBeCloseTo(cfg.mutualWeight, 9);
    expect(mutualBonus(500, cfg)).toBeCloseTo(cfg.mutualWeight, 9);
  });

  test('medium strength: at most more than the private edge, never a whole main signal', () => {
    expect(cfg.mutualWeight).toBeGreaterThan(PRIVATE_EDGE);
    expect(cfg.mutualWeight).toBeLessThan(SETTINGS_POLICY.SIGNAL_WEIGHTS.followers);
  });

  test('law: never decreasing, never past the weight', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 300 }), (m) =>
      mutualBonus(m + 1, cfg) >= mutualBonus(m, cfg) && mutualBonus(m, cfg) <= cfg.mutualWeight + 1e-12), { numRuns: 300 });
  });

  test('a cap of 0 turns shared followers off', () => {
    expect(mutualBonus(50, { ...cfg, mutualCap: 0 })).toBe(0);
  });
});

describe('scoreCandidate: the gates', () => {
  test('no counts → ineligible with no-counts reason', () => {
    expect(scoreCandidate(acct({}), cfg)).toEqual({ score: 0, eligible: false, reasons: ['no-counts'] });
  });

  test.each([
    ['verified', { followers: 1000, following: 1100, isVerified: true }, 'verified'],
    ['too small', { followers: 40, following: 44 }, 'too-small'],
    ['too large', { followers: 25_000, following: 27_000 }, 'too-large'],
    ['following more than 4× followers', { followers: 1000, following: 5000 }, 'ratio-excluded'],
    ['followers more than 2× following', { followers: 3000, following: 1400 }, 'ratio-excluded'],
  ] as const)('%s → ineligible', (_name, fields, reason) => {
    const r = scoreCandidate(acct(fields), cfg);
    expect(r).toMatchObject({ eligible: false, score: 0 });
    expect(r.reasons).toContain(reason);
  });

  test('explicit ratio field is used when present', () => {
    const r = scoreCandidate(acct({ ratio: 1.1, followers: 1000, following: 999_999 }), cfg);
    expect(r.eligible).toBe(true);
    expect(r.reasons).toContain('peak-ratio');
  });
});

describe('scoreCandidate: the owner\'s quality model', () => {
  test('an ideal account scores 1: about 6,000 each way, private, 20+ shared followers', () => {
    expect(score({ followers: 6000, following: 6000, isPrivate: true, mutuals: 25 })).toBeCloseTo(1, 9);
  });

  test('every score lies in [0, 1]', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 120_000 }), fc.integer({ min: 0, max: 120_000 }), fc.boolean(),
      fc.integer({ min: 0, max: 60 }), (followers, following, isPrivate, mutuals) => {
        const s = score({ followers, following, isPrivate, mutuals });
        return s >= 0 && s <= 1;
      }), { numRuns: 500, seed: 20261201 });
  });

  test('size counts: the same ratio scores higher with a few thousand followers than with a few hundred', () => {
    const small = score({ followers: 200, following: 220, isPrivate: true });
    const mid = score({ followers: 2000, following: 2200, isPrivate: true });
    const peak = score({ followers: 6000, following: 6600, isPrivate: true });
    expect(mid).toBeGreaterThan(small);
    expect(peak).toBeGreaterThan(mid);
  });

  test('following 1× to 2× the followers scores the same on the ratio; outside it scores less', () => {
    const at1 = score({ followers: 3000, following: 3000 });
    const at2 = score({ followers: 3000, following: 6000 }); // following is nearer its own peak too
    expect(at2).toBeGreaterThanOrEqual(at1);
    const fewerFollowing = score({ followers: 3000, following: 2400 }); // 0.8: below the plateau
    expect(fewerFollowing).toBeLessThan(at1);
  });

  test('private accounts outrank identical public ones by exactly the edge', () => {
    const base = { followers: 1000, following: 1300 };
    const max = 3 + cfg.privateBoost + cfg.mutualWeight;
    expect(score({ ...base, isPrivate: true }) - score({ ...base, isPrivate: false })).toBeCloseTo(cfg.privateBoost / max, 9);
  });

  test('turning "prefer private" off makes private and public score alike', () => {
    const off = { ...cfg, privateBoost: 0 };
    expect(score({ followers: 1000, following: 1300, isPrivate: true }, off))
      .toBeCloseTo(score({ followers: 1000, following: 1300, isPrivate: false }, off), 9);
  });

  test('shared followers no longer decide alone: a small account with 20 mutuals stays below a strong one with none', () => {
    const smallWithMutuals = score({ followers: 250, following: 300, isPrivate: true, mutuals: 25 });
    const strongWithout = score({ followers: 4000, following: 5000, isPrivate: true });
    expect(strongWithout).toBeGreaterThan(smallWithMutuals);
  });

  test('a 200-follower account that follows fewer falls below the default floor; a 2,000 one clears it', () => {
    expect(score({ followers: 200, following: 130, isPrivate: true, mutuals: 3 })).toBeLessThan(cfg.bandEdgeScore);
    expect(score({ followers: 2000, following: 2500, isPrivate: true, mutuals: 10 })).toBeGreaterThan(cfg.bandEdgeScore);
  });
});
