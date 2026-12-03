import { followingSweepPages } from '@/kernel/derive-reads';
import { censusWalkMax } from '@/kernel/plan/reads';
import { censusBounds } from '@/main/services/census-bounds';
import { sessionPlanRig } from '../kit/harness-plan';

test('a census reserves the followers list inside the actual host session, with a too-large answer before any walk', () => {
  const rig = sessionPlanRig();
  try {
    const view = rig.plan.service.view(rig.clock.now());
    const bound = censusBounds(view, { followers: 500_000 }, 10);
    expect(bound.followers).toBeGreaterThan(bound.walkMax);
    expect(bound.following).toBe(0); // no room left: the sweep yields, the followers list decides too-large
    const close = view.open === null ? null : view.sessions[view.open.idx].closesAt;
    expect(bound.walkMax).toBe(censusWalkMax({ remainingMs: (close ?? view.at) - view.at, tempo: view.tempo }));
    expect(censusBounds({ ...view, open: null }, { followers: 1 }, 10).walkMax).toBe(0);
  } finally { rig.dispose(); }
});

test('the following sweep takes what the session has left after the followers list, up to its own bound', () => {
  const rig = sessionPlanRig();
  try {
    const view = rig.plan.service.view(rig.clock.now());
    const b = censusBounds(view, { followers: 200, following: 2_000 }, 50);
    expect(b.following).toBe(Math.max(0, Math.min(followingSweepPages(2_000), b.walkMax - b.followers)));
    expect(b.followers + b.following).toBeLessThanOrEqual(Math.max(b.walkMax, b.followers));
    const unknown = censusBounds(view, { followers: 200 }, 50);
    expect(unknown.following).toBe(Math.max(0, Math.min(followingSweepPages(null), unknown.walkMax - unknown.followers)));
  } finally { rig.dispose(); }
});
