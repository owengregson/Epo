import { SETTINGS_POLICY } from '../kernel/settings-policy';
import { type AccountState, ratioOf } from '../store/types';

/**
 * Tunable knobs for candidate scoring (the owner's quality model, 2026-12-01). All values are exposed in
 * Settings; this module never reads them from storage — pass a `ScorerConfig`. The size curve, the band value
 * and the signal weights are kernel dials (`SETTINGS_POLICY`), not settings.
 */
export interface ScorerConfig {
  /** Lower band point of the ratio curve (score = `RATIO_BAND_SCORE` here). */
  bandLow: number;
  /** Upper band point of the ratio curve (score = `RATIO_BAND_SCORE` here). */
  bandHigh: number;
  /** Lower edge of the full-score plateau (following ÷ followers). */
  peakLow: number;
  /** Upper edge of the full-score plateau. */
  peakHigh: number;
  /** Ratio at or below this is hard-excluded (score 0). */
  hardLow: number;
  /** Ratio at or above this is hard-excluded (score 0). */
  hardHigh: number;
  /** Minimum follower count to qualify (skip dead or throwaway accounts). */
  minFollowers: number;
  /** Maximum follower count to qualify (skip celebrities). */
  maxFollowers: number;
  /** What a private account adds, in main signals (a preference, not a gate); 0 turns it off. */
  privateBoost: number;
  /** The lowest score worth queueing, on the normalised [0, 1] scale (the quality floor's default). */
  bandEdgeScore: number;
  /** Shared followers counted at most: the mutual bonus is flat from here on. */
  mutualCap: number;
  /** What `mutualCap` or more shared followers add, in main signals: a medium signal. */
  mutualWeight: number;
}

/** The one declaration of the scorer's defaults: the settings policy's recommendations (spec §17.8). */
export const SCORER_DEFAULTS: ScorerConfig = {
  ...SETTINGS_POLICY.RATIO_CURVE,
  minFollowers: SETTINGS_POLICY.AUDIENCE_SIZE.everyday.min,
  maxFollowers: SETTINGS_POLICY.AUDIENCE_SIZE.everyday.max,
  privateBoost: SETTINGS_POLICY.PRIVATE_EDGE,
  bandEdgeScore: SETTINGS_POLICY.RECOMMENDED.bandEdgeScore,
  mutualCap: SETTINGS_POLICY.RECOMMENDED.mutualCap,
  mutualWeight: SETTINGS_POLICY.RECOMMENDED.mutualWeight,
};

/**
 * Plateau-peaked ratio score in [0, 1] for `r = following ÷ followers`. Piecewise-linear and continuous:
 * 0 at or past `hardLow`/`hardHigh`, `RATIO_BAND_SCORE` at `bandLow`/`bandHigh`, 1 across `[peakLow, peakHigh]`.
 */
export function ratioScore(r: number, cfg: ScorerConfig = SCORER_DEFAULTS): number {
  const { bandLow, bandHigh, peakLow, peakHigh, hardLow, hardHigh } = cfg;
  const band = SETTINGS_POLICY.RATIO_BAND_SCORE;
  if (r <= hardLow || r >= hardHigh) return 0;
  if (r < bandLow) return band * ((r - hardLow) / (bandLow - hardLow));
  if (r < peakLow) return band + (1 - band) * ((r - bandLow) / (peakLow - bandLow));
  if (r <= peakHigh) return 1;
  if (r <= bandHigh) return 1 - (1 - band) * ((r - peakHigh) / (bandHigh - peakHigh));
  return band * (1 - (r - bandHigh) / (hardHigh - bandHigh));
}

/**
 * A follower or following count's score in [0, 1], on a log scale: 0 up to `zeroAt`, rising to 1 at `peak`,
 * easing to `softScore` at `softAt` and to 0 at `zeroAbove`.
 */
export function sizeScore(n: number): number {
  const { zeroAt, peak, softAt, softScore, zeroAbove } = SETTINGS_POLICY.SIZE_CURVE;
  if (!(n > zeroAt) || n >= zeroAbove) return 0;
  const at = (lo: number, hi: number): number => (Math.log(n) - Math.log(lo)) / (Math.log(hi) - Math.log(lo));
  if (n <= peak) return at(zeroAt, peak);
  if (n <= softAt) return 1 - (1 - softScore) * at(peak, softAt);
  return softScore * (1 - at(softAt, zeroAbove));
}

/**
 * What shared followers add, in main signals: nothing up to `MUTUAL_CURVE.none`, rising to
 * `solidVsPrivate × PRIVATE_EDGE` at `solid`, then on to `mutualWeight` at `mutualCap`, flat after.
 */
export function mutualBonus(mutuals: number | undefined, cfg: ScorerConfig = SCORER_DEFAULTS): number {
  const weight = cfg.mutualWeight;
  if (mutuals === undefined || cfg.mutualCap <= 0 || weight <= 0) return 0;
  const { none, solidVsPrivate } = SETTINGS_POLICY.MUTUAL_CURVE;
  if (mutuals <= none) return 0;
  const solid = Math.min(SETTINGS_POLICY.MUTUAL_CURVE.solid, cfg.mutualCap);
  const solidValue = Math.min(weight, solidVsPrivate * SETTINGS_POLICY.PRIVATE_EDGE);
  if (mutuals < solid) return solidValue * ((mutuals - none) / (solid - none));
  if (mutuals < cfg.mutualCap) return solidValue + (weight - solidValue) * ((mutuals - solid) / (cfg.mutualCap - solid));
  return weight;
}

/** Result of scoring one candidate account. */
export interface CandidateScore {
  /** Composite score in [0, 1]; 0 when ineligible. 1 is an ideal account under the live settings. */
  score: number;
  /** Whether the account qualifies for the churn pipeline. */
  eligible: boolean;
  /** Readable justifications (drivers for eligible, cause for rejection). */
  reasons: string[];
}

export type CandidateProfile = Pick<AccountState, 'followers' | 'following' | 'ratio' | 'mutuals' | 'isPrivate' | 'isVerified'>;

/**
 * The candidate score (owner's quality model, 2026-12-01). Pure and deterministic. Hard-ineligible (score 0)
 * when the counts are unknown, the account is verified, its follower count is outside `[minFollowers,
 * maxFollowers]`, or following ÷ followers is outside the curve. Otherwise eligible with
 * `score = (followers + following + ratio + private? + mutuals) / (the most those can add)`, each main signal
 * weighted by `SIGNAL_WEIGHTS`, so an ideal account scores 1.
 */
export function scoreCandidate(a: CandidateProfile, cfg: ScorerConfig = SCORER_DEFAULTS): CandidateScore {
  // Counts-known FIRST: 'no-counts' means "await enrichment" to the Scanner (the record is left in the pool),
  // so it must only fire when counts are genuinely missing; an enriched 0-follower account is caught below.
  if (a.followers === undefined || a.following === undefined || !Number.isSafeInteger(a.followers)
    || !Number.isSafeInteger(a.following) || a.followers < 0 || a.following < 0
    || (a.mutuals !== undefined && (!Number.isSafeInteger(a.mutuals) || a.mutuals < 0))) {
    return { score: 0, eligible: false, reasons: ['no-counts'] };
  }
  if (a.isVerified === true) return { score: 0, eligible: false, reasons: ['verified'] };

  const followers = a.followers;
  if (followers < cfg.minFollowers) return { score: 0, eligible: false, reasons: ['too-small'] };
  if (followers > cfg.maxFollowers) return { score: 0, eligible: false, reasons: ['too-large'] };

  const r = Number.isFinite(a.ratio) ? a.ratio : ratioOf(a.followers, a.following);
  // Counts are known, so an undefined ratio means followers === 0, which a 0-minimum config still excludes here.
  if (r === undefined) return { score: 0, eligible: false, reasons: ['ratio-excluded'] };
  const rs = ratioScore(r, cfg);
  if (rs === 0) return { score: 0, eligible: false, reasons: ['ratio-excluded'] };

  const reasons: string[] = [];
  if (r >= cfg.peakLow && r <= cfg.peakHigh) reasons.push('peak-ratio');
  else if (r >= cfg.bandLow && r <= cfg.bandHigh) reasons.push('in-band');
  else reasons.push('soft-edge-penalty');

  const w = SETTINGS_POLICY.SIGNAL_WEIGHTS;
  let raw = w.followers * sizeScore(followers) + w.following * sizeScore(a.following) + w.ratio * rs;
  if (a.isPrivate === true && cfg.privateBoost > 0) {
    raw += cfg.privateBoost;
    reasons.push('private-boost');
  }
  const shared = mutualBonus(a.mutuals, cfg);
  if (shared > 0) {
    raw += shared;
    reasons.push('mutuals');
  }
  const most = w.followers + w.following + w.ratio + Math.max(0, cfg.privateBoost) + Math.max(0, cfg.mutualWeight);
  return { score: raw / most, eligible: true, reasons };
}
