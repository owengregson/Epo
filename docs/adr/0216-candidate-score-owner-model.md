# 0216 — The candidate score follows the owner's quality model

**Status:** accepted 2026-12-01 · **Area:** engine (`src/engine/scorer.ts`), kernel
(`SETTINGS_POLICY`), settings migration (`src/settings/migrate-v1.ts`)

## Context

A trace of the owner's own data (2026-12-01) showed the scorer ranking candidates on follow-back
likelihood, not on the account quality the owner had specified at the start of the project:

- follower count was only a gate (50–20,000) and earned nothing, so a 200-follower account scored the
  same as a 6,000-follower one;
- following count was not scored at all;
- the ratio plateau was 1.0–1.2× following ÷ followers, with 2× already down to 0.4;
- shared followers were the strongest signal (up to +1.5 on a [0, 1] base, saturating at 20), so with
  ADR 0215's latched floor (≈ 2.46 of 2.5) only accounts with about 20 mutuals could be followed.

## Decision

The score is the owner's model, normalised so an ideal account scores 1:

| Signal | Weight | Shape |
|---|---|---|
| Follower count | 1 | log scale: 0 at 100, 1 at 6,000, 0.5 at 20,000, 0 at 60,000 (`SIZE_CURVE`) |
| Following count | 1 | the same curve |
| Following ÷ followers | 1 | 1 from 1.0 to 2.0; 0.5 at 0.75 and 3.0; excluded at 0.5 and 4.0 (`RATIO_CURVE`, `RATIO_BAND_SCORE`) |
| Private | 0.5 | `PRIVATE_EDGE`; 0 when "prefer private" is off |
| Shared followers | up to 0.75 | 0 at 0–1; rising to 0.95 × the private edge at 5; to 0.75 at 20; flat after (`MUTUAL_CURVE`, `mutualWeight`, `mutualCap`) |

`score = Σ weighted signals ÷ the most they can add`. The hard gates are unchanged: verified, outside the
follower range, or following ÷ followers outside (0.5, 4.0) is ineligible. `bandEdgeScore` no longer shapes
the ratio curve; it is only the lowest score worth queueing (0.6), and `mutualWeight` is guarded to at most
one main signal.

**Migration.** A v1 settings file whose curve or private edge equals the v1 default (kept in
`SETTINGS_POLICY.V1_MIGRATION`) was never customised: it migrates to today's model with no override, and
the effective-equality post-condition exempts those knobs as it already exempts the historical cleanup cap.
A customised v1 value still becomes an override.

## Consequences

- On the owner's 2026-12-01 queue, 27 of 37 queued accounts clear 0.6; the ten that do not are the small
  (≈200–400 follower) and follows-half-as-many accounts the owner had flagged.
- **Decided 2026-12-01:** ADR 0215's anchored floor (0.83 under this model: 8% of the sources' profiled
  followers, nearly all through shared followers) is retired; the floor is the 0.6 setting, which 71% clear, and
  the ranking still takes the best first (ADR 0215 amendment).
- Tests that used 1,000 / 1,100 public profiles as "good" now use profiles that are good in this model;
  floors in the quality suites are derived from the scorer, not hard-coded.
