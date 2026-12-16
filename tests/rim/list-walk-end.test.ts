/**
 * The list walk's decision table (spec §10.4) and L-WALK: an end is complete only on a verified
 * probe or, in an opaque cursor space, on the server's own false flags with no veto.
 */
import fc from 'fast-check';
import { decideStep, type StepDecision, type WalkCursorState } from '@/rim/list-walk-end';
import type { Continuation } from '@/surface/schema/projection';

const probe = (rows: number): string => `probe:${rows}`;
const next = (cursor: string, form: 'offset' | 'opaque' = 'offset'): Continuation => ({ kind: 'next', cursor, form });
const FLAGS_FALSE: Continuation = { kind: 'end', evidence: 'flags-false' };
const NO_FLAGS: Continuation = { kind: 'end', evidence: 'no-flags' };
const VETOED: Continuation = { kind: 'end', evidence: 'flags-false', vetoKey: 'next_cursor' };
const at = (lastForm: WalkCursorState['lastForm'], probing = false): WalkCursorState => ({ lastForm, probing });

interface Row {
  name: string;
  continuation: Continuation;
  newRows: number;
  /** Rows the page read (default: all of them new). */
  pageRows?: number;
  state: WalkCursorState;
  form: 'paged' | 'whole-list' | 'sweep';
  want: StepDecision;
}

const ROWS: Row[] = [
  { name: 'a drifted page stops the walk (rows already streamed)', continuation: { kind: 'drift', reason: 'more-without-cursor', key: 'has_more' },
    newRows: 3, state: at('offset'), form: 'paged', want: { act: 'stop', reason: 'shape-mismatch', detail: 'more-without-cursor' } },
  { name: 'an incomplete stream stops the walk', continuation: { kind: 'drift', reason: 'incomplete-stream' },
    newRows: 0, state: at('none', true), form: 'paged', want: { act: 'stop', reason: 'shape-mismatch', detail: 'incomplete-stream' } },
  { name: 'a whole-list page probes once in the plain form, whatever it claims', continuation: next('50'),
    newRows: 40, state: at('none'), form: 'whole-list', want: { act: 'probe', cursor: 'probe:120', plainForm: true } },
  { name: 'a paged next continues with the server cursor', continuation: next('QVFE', 'opaque'),
    newRows: 12, state: at('offset'), form: 'paged', want: { act: 'continue', cursor: 'QVFE', form: 'opaque' } },
  { name: 'a paged end in an offset space is probed', continuation: FLAGS_FALSE,
    newRows: 7, state: at('offset'), form: 'paged', want: { act: 'probe', cursor: 'probe:120', plainForm: false } },
  { name: 'a paged end on the first page is probed', continuation: NO_FLAGS,
    newRows: 7, state: at('none'), form: 'paged', want: { act: 'probe', cursor: 'probe:120', plainForm: false } },
  { name: 'an opaque end on false flags, unvetoed, is complete on the server flags', continuation: FLAGS_FALSE,
    newRows: 7, state: at('opaque'), form: 'paged', want: { act: 'complete', endEvidence: 'server-flags' } },
  { name: 'an opaque end with a veto key stops', continuation: VETOED,
    newRows: 7, state: at('opaque'), form: 'paged', want: { act: 'stop', reason: 'shape-mismatch', detail: 'cursor-veto' } },
  { name: 'an opaque end without flags stops: no continuation evidence', continuation: NO_FLAGS,
    newRows: 7, state: at('opaque'), form: 'paged', want: { act: 'stop', reason: 'shape-mismatch', detail: 'no-continuation-evidence' } },
  { name: 'a probe page with nothing new completes', continuation: next('170'),
    newRows: 0, state: at('offset', true), form: 'paged', want: { act: 'complete', endEvidence: 'probe' } },
  { name: 'a probe page with new rows and a next continues from the server cursor', continuation: next('170'),
    newRows: 5, state: at('offset', true), form: 'paged', want: { act: 'continue', cursor: '170', form: 'offset' } },
  { name: 'a probe page with new rows and an end stops: never a second synthesized offset', continuation: FLAGS_FALSE,
    newRows: 5, state: at('offset', true), form: 'paged', want: { act: 'stop', reason: 'shape-mismatch', detail: 'end-claim-false' } },
  { name: 'a whole-list probe page with new rows stops', continuation: next('50'),
    newRows: 5, state: at('none', true), form: 'whole-list', want: { act: 'stop', reason: 'shape-mismatch', detail: 'end-claim-false' } },
  // 2026-12-12 (issue 29): a source's followers came as one ~50-row window; the probe past it re-served that window
  // re-ranked (a few rows new). That is the same window, not a page past a false end: unverified, never drift.
  { name: 'a probe page that mostly repeats seen rows ends unverified: the window was re-served', continuation: FLAGS_FALSE,
    newRows: 4, pageRows: 48, state: at('none', true), form: 'paged', want: { act: 'stop', reason: 'no-more-pages', detail: 'window-repeated' } },
  { name: 'a re-served whole-list probe page ends the same way', continuation: next('50'),
    newRows: 2, pageRows: 50, state: at('none', true), form: 'whole-list', want: { act: 'stop', reason: 'no-more-pages', detail: 'window-repeated' } },
  { name: 'a probe page with mostly new rows and an end is still a false end claim', continuation: FLAGS_FALSE,
    newRows: 30, pageRows: 48, state: at('offset', true), form: 'paged', want: { act: 'stop', reason: 'shape-mismatch', detail: 'end-claim-false' } },
  { name: 'a re-served probe page with a server cursor still follows it', continuation: next('96'),
    newRows: 4, pageRows: 48, state: at('offset', true), form: 'paged', want: { act: 'continue', cursor: '96', form: 'offset' } },
  { name: 'a page that repeats outside a probe decides as before', continuation: FLAGS_FALSE,
    newRows: 4, pageRows: 48, state: at('offset'), form: 'paged', want: { act: 'probe', cursor: 'probe:120', plainForm: false } },
  // 2026-11-13: the fixed-order following request answered a well-formed EMPTY page. Probing the plain form at
  // offset 0 asks the head of the list, so an empty or refused probe there would have "confirmed" an empty list.
  { name: 'an EMPTY whole-list page is no evidence: it stops and is never probed', continuation: FLAGS_FALSE,
    newRows: 0, state: at('none'), form: 'whole-list', want: { act: 'stop', reason: 'shape-mismatch', detail: 'no-continuation-evidence' } },
  { name: 'an empty whole-list page that still names a cursor stops all the same', continuation: next('50'),
    newRows: 0, state: at('none'), form: 'whole-list', want: { act: 'stop', reason: 'shape-mismatch', detail: 'no-continuation-evidence' } },
  { name: 'an empty whole-list page beside a veto key stops all the same', continuation: VETOED,
    newRows: 0, state: at('none'), form: 'whole-list', want: { act: 'stop', reason: 'shape-mismatch', detail: 'no-continuation-evidence' } },
  // 2026-12-01: the following list is a SWEEP — re-ranked per request, so its end can never be verified.
  { name: 'a sweep follows the server cursor', continuation: next('50'),
    newRows: 50, state: at('offset'), form: 'sweep', want: { act: 'continue', cursor: '50', form: 'offset' } },
  { name: 'a sweep ends at the server end, unverified and never probed', continuation: FLAGS_FALSE,
    newRows: 12, state: at('offset'), form: 'sweep', want: { act: 'stop', reason: 'no-more-pages', detail: 'unverified-end' } },
  { name: 'an empty first sweep page ends the same way', continuation: FLAGS_FALSE,
    newRows: 0, state: at('none'), form: 'sweep', want: { act: 'stop', reason: 'no-more-pages', detail: 'unverified-end' } },
  { name: 'a drifted sweep page stops as drift', continuation: { kind: 'drift', reason: 'incomplete-stream' },
    newRows: 3, state: at('offset'), form: 'sweep', want: { act: 'stop', reason: 'shape-mismatch', detail: 'incomplete-stream' } },
];

describe('decideStep: the decision table', () => {
  test.each(ROWS.map((r) => [r.name, r] as const))('%s', (_name, r) => {
    const page = { continuation: r.continuation, newRows: r.newRows, pageRows: r.pageRows ?? r.newRows };
    expect(decideStep(page, r.state, r.form, 120, probe)).toEqual(r.want);
  });
});

const continuationArb: fc.Arbitrary<Continuation> = fc.oneof(
  fc.record({ kind: fc.constant('next' as const), cursor: fc.string({ minLength: 1 }), form: fc.constantFrom('offset' as const, 'opaque' as const) }),
  fc.record({ kind: fc.constant('end' as const), evidence: fc.constantFrom('flags-false' as const, 'no-flags' as const) },
    { requiredKeys: ['kind', 'evidence'] }),
  fc.record({ kind: fc.constant('end' as const), evidence: fc.constant('flags-false' as const), vetoKey: fc.string({ minLength: 1 }) }),
  fc.record({ kind: fc.constant('drift' as const), reason: fc.constantFrom('more-without-cursor' as const, 'incomplete-stream' as const) }),
);
const caseArb = fc.record({
  continuation: continuationArb,
  newRows: fc.nat({ max: 60 }),
  repeated: fc.nat({ max: 60 }),
  state: fc.record({ lastForm: fc.constantFrom('none' as const, 'offset' as const, 'opaque' as const), probing: fc.boolean() }),
  form: fc.constantFrom('paged' as const, 'whole-list' as const, 'sweep' as const),
  rows: fc.nat({ max: 10_000 }),
});
interface Case {
  continuation: Continuation;
  newRows: number;
  repeated: number;
  state: WalkCursorState;
  form: 'paged' | 'whole-list' | 'sweep';
  rows: number;
}
const decide = (c: Case): StepDecision =>
  decideStep({ continuation: c.continuation, newRows: c.newRows, pageRows: c.newRows + c.repeated }, c.state, c.form, c.rows, probe);

describe('L-WALK', () => {
  const RUNS = { numRuns: 500, seed: 20261102 };

  test('a drifted page always stops', () => {
    fc.assert(fc.property(caseArb, (c) => c.continuation.kind !== 'drift' || decide(c).act === 'stop'), RUNS);
  });

  test('complete only on a verified probe, or on false flags, unvetoed, in an opaque paged space', () => {
    fc.assert(fc.property(caseArb, (c) => {
      const d = decide(c);
      if (d.act !== 'complete') return true;
      if (d.endEvidence === 'probe') return c.state.probing && c.newRows === 0;
      const end = c.continuation;
      return !c.state.probing && c.form === 'paged' && c.state.lastForm === 'opaque'
        && end.kind === 'end' && end.evidence === 'flags-false' && end.vetoKey === undefined;
    }), RUNS);
  });

  test('never a second synthesized offset, and never one in an opaque space', () => {
    fc.assert(fc.property(caseArb, (c) => {
      const d = decide(c);
      if (d.act !== 'probe') return true;
      return !c.state.probing && (c.form === 'whole-list' || c.state.lastForm !== 'opaque') && d.cursor === probe(c.rows);
    }), RUNS);
  });

  test('an empty whole-list page outside a probe never probes and never completes: it stops', () => {
    fc.assert(fc.property(caseArb, (c) => c.form !== 'whole-list' || c.state.probing || c.newRows > 0
      || decide(c).act === 'stop'), RUNS);
  });

  test('a whole-list walk completes only on a probe that followed a page with rows', () => {
    // A whole-list probe is asked only after a page with rows, so its `rowsFetched` offset is past real rows.
    fc.assert(fc.property(caseArb, (c) => {
      const d = decide(c);
      return c.form !== 'whole-list' || c.state.probing || d.act !== 'probe' || c.newRows > 0;
    }), RUNS);
  });

  test('a sweep never probes and never completes: its end is the server word, nothing more', () => {
    fc.assert(fc.property(caseArb, (c) => {
      const d = decide(c);
      return c.form !== 'sweep' || (d.act !== 'probe' && d.act !== 'complete');
    }), RUNS);
  });

  test('a re-served window never completes and is never reported as drift', () => {
    fc.assert(fc.property(caseArb, (c) => {
      const d = decide(c);
      if (d.act === 'stop' && d.detail === 'window-repeated') return c.state.probing && c.repeated > c.newRows;
      return !(c.state.probing && c.newRows > 0 && c.repeated > c.newRows && c.continuation.kind === 'end'
        && d.act === 'stop' && d.detail === 'end-claim-false');
    }), RUNS);
  });

  test('a continue always follows the server cursor, and never on a whole-list page outside a probe', () => {
    fc.assert(fc.property(caseArb, (c) => {
      const d = decide(c);
      if (d.act !== 'continue') return true;
      return c.continuation.kind === 'next' && d.cursor === c.continuation.cursor && c.form !== 'whole-list';
    }), RUNS);
  });
});
