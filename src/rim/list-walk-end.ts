/**
 * The list walk's decision table (spec §10.4), pure: what the walk does after one parsed page.
 * An end is complete only on a verified probe or, in an opaque cursor space, on the server's own
 * false flags with no veto — never on a second synthesized offset. An empty whole-list page is no
 * evidence (2026-11-13): its probe would ask offset 0, the head, so it is never sent. A `sweep` (a re-ranked list:
 * following, 2026-12-01) follows the server cursor and ends at the server's word, unverified, never probed.
 * A probe page that mostly re-serves rows already seen (2026-12-12: a source's followers served as one ~50-row
 * window, the past-the-end offset answered with that window re-ranked) is the same window, not a page past a
 * false end: the walk ends unverified (`window-repeated`), never complete and never drift.
 */

import { SURFACE_BOUNDS } from '@/kernel/surface-policy';
import type { Continuation } from '@/surface/schema/projection';

/** The cursor form the walk has seen (sticky: any opaque cursor makes the space opaque), and whether this page is a probe. */
export interface WalkCursorState {
  readonly lastForm: 'none' | 'offset' | 'opaque';
  readonly probing: boolean;
}

/** Why a walk stopped short of an end (every stop is reported as `shape-mismatch` plus this detail). */
export type StopDetail = 'more-without-cursor' | 'incomplete-stream' | 'cursor-veto' | 'no-continuation-evidence'
  | 'end-claim-false' | 'rows-unreadable' | 'unverified-end' | 'window-repeated';

export type StepDecision =
  | { readonly act: 'continue'; readonly cursor: string; readonly form: 'offset' | 'opaque' }
  /** Read one page past the claimed end, at the synthesized offset; `plainForm` drops the fixed order. */
  | { readonly act: 'probe'; readonly cursor: string; readonly plainForm: boolean }
  | { readonly act: 'complete'; readonly endEvidence: 'probe' | 'server-flags' }
  | { readonly act: 'stop'; readonly reason: 'shape-mismatch' | 'no-more-pages'; readonly detail: StopDetail };

const stop = (detail: StopDetail): StepDecision => ({ act: 'stop', reason: 'shape-mismatch', detail });

/** The form after a cursor: an opaque cursor makes the space opaque for the rest of the walk. */
export function nextForm(lastForm: WalkCursorState['lastForm'], form: 'offset' | 'opaque'): WalkCursorState['lastForm'] {
  return lastForm === 'opaque' || form === 'opaque' ? 'opaque' : 'offset';
}

/** Whether a page's rows were mostly already seen: the server re-served a window instead of the asked offset. */
export function repeatsWindow(page: { readonly newRows: number; readonly pageRows: number }): boolean {
  return page.pageRows > 0 && page.pageRows - page.newRows > SURFACE_BOUNDS.listRepeatedWindowShare * page.pageRows;
}

/** Decide after a parsed page (`pageRows` read, `newRows` of them unseen); `probeCursor` builds the past-the-end offset for `rowsFetched` rows. */
export function decideStep(
  page: { readonly continuation: Continuation; readonly newRows: number; readonly pageRows: number },
  state: WalkCursorState,
  form: 'paged' | 'whole-list' | 'sweep',
  rowsFetched: number,
  probeCursor: (rows: number) => string,
): StepDecision {
  const c = page.continuation;
  if (c.kind === 'drift') return stop(c.reason);
  // A sweep's end is the server's word: proof of nothing, so never probed and never complete.
  if (form === 'sweep') {
    return c.kind === 'next' ? { act: 'continue', cursor: c.cursor, form: c.form }
      : { act: 'stop', reason: 'no-more-pages', detail: 'unverified-end' };
  }
  if (state.probing) {
    if (page.newRows === 0) return { act: 'complete', endEvidence: 'probe' };
    // New rows past a claimed end: follow the server's own cursor, or stop — never guess again.
    if (form === 'paged' && c.kind === 'next') return { act: 'continue', cursor: c.cursor, form: c.form };
    // The same window again (a capped or re-ranked list): the end is the server's word, unverified, never drift.
    if (repeatsWindow(page)) return { act: 'stop', reason: 'no-more-pages', detail: 'window-repeated' };
    return stop('end-claim-false');
  }
  if (form === 'whole-list') {
    return page.newRows === 0 ? stop('no-continuation-evidence') : { act: 'probe', cursor: probeCursor(rowsFetched), plainForm: true };
  }
  if (c.kind === 'next') return { act: 'continue', cursor: c.cursor, form: c.form };
  if (state.lastForm !== 'opaque') return { act: 'probe', cursor: probeCursor(rowsFetched), plainForm: false };
  // An offset probe cannot verify an opaque space: the server's false flags decide, unless vetoed.
  if (c.evidence === 'no-flags') return stop('no-continuation-evidence');
  return c.vetoKey === undefined ? { act: 'complete', endEvidence: 'server-flags' } : stop('cursor-veto');
}
